-- Closes gaps found in the audit of December 2026 and removes duplicates. No row is changed or deleted.
SET LOCAL lock_timeout = '10s';

-- 1. Visitors who are not signed in need no table at all. Row security already returned nothing for most of
--    them, but "departments" was readable. Signed-in people only need to read and write rows.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
REVOKE TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public FROM authenticated;

-- 2. Policies that say the same as another one, and indexes another one covers. Each is dropped only when
--    the one that replaces it exists.
DO $$
DECLARE
  item RECORD;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('departments', 'Anyone view departments', 'All authenticated view departments'),
    ('messages', 'Founder can delete any message', 'Founder or author can delete messages'),
    ('tasks', 'Task Insert Policy', 'Founder and Admin manage tasks'),
    ('tasks', 'Task Delete Policy', 'Founder and Admin manage tasks'),
    ('tasks', 'Task Update Policy', 'Members update assigned task status'),
    ('push_subscriptions', 'Users can view their own push subscriptions', 'Users manage own push subscriptions'),
    ('push_subscriptions', 'Users can insert their own push subscriptions', 'Users manage own push subscriptions'),
    ('push_subscriptions', 'Users can update their own push subscriptions', 'Users manage own push subscriptions'),
    ('push_subscriptions', 'Users can delete their own push subscriptions', 'Users manage own push subscriptions')
  ) AS duplicates(tbl, extra, kept)
  LOOP
    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = item.tbl AND policyname = item.kept) THEN
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', item.extra, item.tbl);
    END IF;
  END LOOP;

  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.push_subscriptions'::regclass
      AND conname IN ('unique_user_device', 'push_subscriptions_user_device_unique')) = 2 THEN
    ALTER TABLE public.push_subscriptions DROP CONSTRAINT unique_user_device;
  END IF;

  FOR item IN SELECT * FROM (VALUES
    ('idx_profiles_email', 'profiles_email_key'),
    ('idx_profiles_auth_user_id', 'profiles_auth_user_id_key'),
    ('idx_tasks_assigned_to', 'idx_tasks_assigned_status'),
    ('idx_tasks_department_id', 'idx_tasks_department'),
    ('idx_daily_plans_plan_date', 'daily_plans_plan_date_key'),
    ('idx_daily_plans_date', 'daily_plans_plan_date_key'),
    ('idx_daily_assignments_plan_id', 'unique_user_dept_per_plan'),
    ('idx_daily_assignments_plan', 'unique_user_dept_per_plan'),
    ('idx_daily_assignments_user_id', 'idx_daily_assignments_user'),
    ('idx_project_members_project', 'project_members_project_user_unique'),
    ('idx_meetings_status', 'idx_meetings_composite_lookup'),
    ('idx_meeting_participants_lookup', 'unique_meeting_participant'),
    ('idx_call_history_room_id', 'idx_call_history_room_status'),
    ('idx_messages_created_at_desc', 'idx_messages_created_at'),
    ('idx_messages_channel', 'idx_messages_channel_created_at'),
    ('idx_push_subscriptions_user_id', 'push_subscriptions_user_device_unique'),
    ('idx_direct_conv_p1', 'uq_direct_participants'),
    ('idx_dept_members_dept', 'unique_dept_user'),
    ('idx_tickets_ticket_number', 'tickets_ticket_number_key'),
    ('idx_tickets_source_ext_ref', 'unique_source_external_ref'),
    ('idx_poll_votes_poll', 'unique_poll_voter_option'),
    ('idx_meeting_attendance_meeting', 'unique_meeting_attendance_per_user')
  ) AS covered(extra, kept)
  LOOP
    IF to_regclass('public.' || item.kept) IS NOT NULL THEN
      EXECUTE format('DROP INDEX IF EXISTS public.%I', item.extra);
    END IF;
  END LOOP;
END $$;

-- 3. Who is asking is the same for every row. Inside (SELECT ...) Postgres works it out once per query, not
--    once per row. The rules themselves stay as they are.
DO $$
DECLARE
  rule RECORD;
  per_row CONSTANT TEXT := '(?<!SELECT )(?<![\w.])((?:auth\.(?:uid|jwt))|(?:(?:public\.)?(?:current_profile_id|current_user_role|is_founder|is_admin_or_founder|is_founding_advisor|is_leadership)))\(\)';
BEGIN
  FOR rule IN SELECT tablename, policyname, qual, with_check FROM pg_policies
    WHERE schemaname = 'public' AND (qual ~ per_row OR with_check ~ per_row)
  LOOP
    EXECUTE format('ALTER POLICY %I ON public.%I', rule.policyname, rule.tablename)
      || COALESCE(' USING (' || regexp_replace(rule.qual, per_row, '(SELECT \1())', 'g') || ')', '')
      || COALESCE(' WITH CHECK (' || regexp_replace(rule.with_check, per_row, '(SELECT \1())', 'g') || ')', '');
  END LOOP;
END $$;

-- 4. A deactivated account keeps a valid session until it expires, and many policies only asked who it is.
--    current_profile_id() is NULL for such an account, so this closes every table at once. It is added to
--    the existing rules and never gives access by itself. New tables need the same policy.
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOR tbl IN SELECT DISTINCT tablename FROM pg_policies WHERE schemaname = 'public' AND tablename <> 'profiles'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS "Active accounts only" ON public.%I', tbl);
    EXECUTE format('CREATE POLICY "Active accounts only" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated
      USING ((SELECT public.current_profile_id()) IS NOT NULL) WITH CHECK ((SELECT public.current_profile_id()) IS NOT NULL)', tbl);
  END LOOP;
END $$;

-- The own profile stays readable: the app needs it to say that the account was deactivated.
DROP POLICY IF EXISTS "Active accounts or own profile" ON public.profiles;
CREATE POLICY "Active accounts or own profile" ON public.profiles AS RESTRICTIVE FOR SELECT TO authenticated
  USING (auth_user_id = (SELECT auth.uid()) OR (SELECT public.current_profile_id()) IS NOT NULL);
DROP POLICY IF EXISTS "Active accounts add profiles" ON public.profiles;
CREATE POLICY "Active accounts add profiles" ON public.profiles AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_profile_id()) IS NOT NULL);
DROP POLICY IF EXISTS "Active accounts change profiles" ON public.profiles;
CREATE POLICY "Active accounts change profiles" ON public.profiles AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.current_profile_id()) IS NOT NULL);
DROP POLICY IF EXISTS "Active accounts delete profiles" ON public.profiles;
CREATE POLICY "Active accounts delete profiles" ON public.profiles AS RESTRICTIVE FOR DELETE TO authenticated
  USING ((SELECT public.current_profile_id()) IS NOT NULL);
