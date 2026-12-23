-- 1. Accepting a task transfer always failed: the API reassigns the task over its own database
--    connection, which carries no user session, so the trigger below refused the change.
-- 2. Records the meeting type and visibility values the live project already allows. They were
--    changed there by hand, so databases built from this repository rejected what the app offers.
-- Safe to run more than once. Changes no rows.
BEGIN;

CREATE OR REPLACE FUNCTION public.enforce_task_update_permissions()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  -- The API's own connection: it checks permissions before writing. Browser requests always arrive
  -- through PostgREST, whose session user is "authenticator", so they can never take this path.
  IF session_user = 'postgres' AND auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF NOT public.is_admin_or_founder() THEN
    IF NEW.project_id IS DISTINCT FROM OLD.project_id THEN
      RAISE EXCEPTION 'Only Administrators and Founders can change a task project.';
    END IF;
    IF NEW.title IS DISTINCT FROM OLD.title OR
       NEW.description IS DISTINCT FROM OLD.description OR
       NEW.priority IS DISTINCT FROM OLD.priority OR
       NEW.deadline IS DISTINCT FROM OLD.deadline OR
       NEW.assigned_to IS DISTINCT FROM OLD.assigned_to OR
       NEW.assigned_by IS DISTINCT FROM OLD.assigned_by OR
       NEW.department_id IS DISTINCT FROM OLD.department_id THEN
      RAISE EXCEPTION 'Only Administrators and Founders can modify task details or assignments.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  target TEXT;
BEGIN
  FOREACH target IN ARRAY ARRAY['meetings', 'meeting_series'] LOOP
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I', target, target || '_meeting_type_check');
    EXECUTE format($c$ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (meeting_type IN (
      'GENERAL', 'STANDUP', 'SYNC', 'REVIEW', 'STRATEGY', '1ON1', 'ALL_HANDS', 'FOUNDER_ALL_HANDS', 'SPRINT_PLANNING',
      'CODE_REVIEW', 'ONE_ON_ONE', 'LEADERSHIP_ALIGNMENT', 'DEPARTMENT_SYNC'))$c$, target, target || '_meeting_type_check');
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I', target, target || '_visibility_check');
    EXECUTE format($c$ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (visibility IN (
      'ALL', 'LEADERSHIP', 'LEADERSHIP_ONLY', 'DEPARTMENT', 'DEPARTMENT_ONLY', 'INVITED', 'INVITED_ONLY'))$c$, target, target || '_visibility_check');
  END LOOP;
END $$;

COMMIT;
