-- 1. Who may read the tasks of a project stays exactly as it was. The rule asked can_access_project() once for every
--    task, which took a second with 2,000 tasks. Now the projects of the person are looked up once for the whole question.
SET LOCAL lock_timeout = '10s';

CREATE OR REPLACE FUNCTION private.my_project_ids()
RETURNS SETOF UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT x.id FROM public.projects x, (SELECT public.current_profile_id() AS id, public.is_leadership() AS leads) me
  WHERE me.leads OR x.owner_id = me.id OR EXISTS (SELECT 1 FROM public.project_members m WHERE m.project_id = x.id AND m.user_id = me.id);
$$;
REVOKE ALL ON FUNCTION private.my_project_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.my_project_ids() TO authenticated;

ALTER POLICY tasks_project_members_select ON public.tasks USING (project_id IN (SELECT private.my_project_ids()));

-- 2. These tables send live changes in production because they were switched on by hand. A new copy of the database needs it too.
DO $$
DECLARE
  name TEXT;
BEGIN
  FOREACH name IN ARRAY ARRAY['messages', 'tasks', 'departments', 'department_members', 'daily_plans', 'daily_assignments', 'bug_reports', 'call_history'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = name) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', name);
    END IF;
  END LOOP;
END $$;

-- 3. Nearly every rule asks these functions who the person is and what they may see. Postgres plans a function written in
--    SQL again in every statement, but keeps the plan of one written in PL/pgSQL as long as the connection lives. The
--    questions themselves are taken over word for word, and rights and owners stay.
DO $$
DECLARE
  f RECORD;
BEGIN
  FOR f IN
    SELECT p.oid, p.oid::regprocedure AS signature, p.proretset, regexp_replace(p.prosrc, ';\s*$', '') AS question, pg_get_functiondef(p.oid) AS definition
    FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
    WHERE l.lanname = 'sql' AND p.provolatile = 's' AND p.prosecdef AND p.oid = ANY (ARRAY[
      'public.current_profile_id()', 'public.current_user_role()', 'public.is_founder()', 'public.is_admin_or_founder()', 'public.is_founding_advisor()', 'public.is_leadership()',
      'private.my_project_ids()', 'private.can_access_project(uuid)', 'private.can_view_meeting(uuid)', 'private.chat_group_role(uuid)', 'private.is_chat_group_member(uuid)',
      'private.people_i_manage()', 'private.requests_i_decide()', 'private.my_spaces()', 'public.get_my_spaces()', 'private.drafts_i_review()', 'private.my_goals()', 'private.is_asked(uuid,uuid)'
    ]::regprocedure[])
  LOOP
    EXECUTE replace(replace(split_part(f.definition, 'AS $function$', 1), 'LANGUAGE sql', 'LANGUAGE plpgsql'), E'\r', '')
      || E'AS $function$\n#variable_conflict use_column\nBEGIN\n  RETURN ' || CASE WHEN f.proretset THEN 'QUERY ' || f.question ELSE E'(\n' || f.question || E'\n)' END || E';\nEND\n$function$';
  END LOOP;
END $$;
