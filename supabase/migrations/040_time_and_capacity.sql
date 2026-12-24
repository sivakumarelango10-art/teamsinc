-- Recorded hours, weekly timesheets, estimates and allocations for planning. Approval runs through 038.
SET LOCAL lock_timeout = '10s';

ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS estimated_hours NUMERIC(6, 1) CHECK (estimated_hours > 0 AND estimated_hours <= 2000);

-- As in 017, plus the estimate: it belongs to the task details that only the Founder and Admins change.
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
       NEW.estimated_hours IS DISTINCT FROM OLD.estimated_hours OR
       NEW.assigned_to IS DISTINCT FROM OLD.assigned_to OR
       NEW.assigned_by IS DISTINCT FROM OLD.assigned_by OR
       NEW.department_id IS DISTINCT FROM OLD.department_id THEN
      RAISE EXCEPTION 'Only Administrators and Founders can modify task details or assignments.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TABLE IF NOT EXISTS public.project_allocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  hours_per_week NUMERIC(5, 1) NOT NULL CHECK (hours_per_week > 0 AND hours_per_week <= 168),
  starts_on DATE NOT NULL,
  ends_on DATE NOT NULL,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_on >= starts_on)
);
CREATE INDEX IF NOT EXISTS idx_project_allocations_project ON public.project_allocations(project_id);
CREATE INDEX IF NOT EXISTS idx_project_allocations_profile ON public.project_allocations(profile_id, ends_on);

-- An entry is a finished number of seconds, or the one open timer of a person. Nothing is recorded by itself.
CREATE TABLE IF NOT EXISTS public.time_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  task_id UUID REFERENCES public.tasks(id) ON DELETE SET NULL,
  project_id UUID REFERENCES public.projects(id) ON DELETE SET NULL,
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  work_date DATE NOT NULL,
  seconds INTEGER NOT NULL DEFAULT 0 CHECK (seconds BETWEEN 0 AND 86400),
  is_billable BOOLEAN NOT NULL DEFAULT false,
  timer TEXT CHECK (timer IN ('RUNNING', 'PAUSED')),
  running_since TIMESTAMPTZ,
  reminded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((timer IS NOT DISTINCT FROM 'RUNNING') = (running_since IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_time_entries_one_timer ON public.time_entries(profile_id) WHERE timer IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_time_entries_person_day ON public.time_entries(profile_id, work_date);
CREATE INDEX IF NOT EXISTS idx_time_entries_task ON public.time_entries(task_id) WHERE task_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_time_entries_project ON public.time_entries(project_id, work_date) WHERE project_id IS NOT NULL;

-- A week (from Monday) that somebody sent for approval.
CREATE TABLE IF NOT EXISTS public.timesheets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  week_start DATE NOT NULL CHECK (extract(isodow FROM week_start) = 1),
  status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED', 'APPROVED', 'REJECTED', 'CORRECTION', 'WITHDRAWN')),
  seconds INTEGER NOT NULL,
  request_id UUID REFERENCES public.requests(id) ON DELETE SET NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at TIMESTAMPTZ,
  UNIQUE (profile_id, week_start)
);
CREATE INDEX IF NOT EXISTS idx_timesheets_request ON public.timesheets(request_id) WHERE request_id IS NOT NULL;

-- Every change to a week that was sent before stays visible.
CREATE TABLE IF NOT EXISTS public.time_entry_changes (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  timesheet_id UUID NOT NULL REFERENCES public.timesheets(id) ON DELETE CASCADE,
  entry_id UUID NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('INSERT', 'UPDATE', 'DELETE')),
  before JSONB,
  after JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_time_entry_changes_sheet ON public.time_entry_changes(timesheet_id, id);

-- Sent and approved weeks are closed, whoever writes. A week that was reopened is open, and its changes are kept.
CREATE OR REPLACE FUNCTION public.guard_time_entry()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  entry public.time_entries := COALESCE(NEW, OLD);
  sheet public.timesheets;
  week DATE;
BEGIN
  -- Deleting a task or project only takes the link away, and deleting a person deletes everything.
  IF TG_OP = 'UPDATE' AND (NEW.work_date, NEW.seconds, NEW.description, NEW.is_billable, NEW.timer) IS NOT DISTINCT FROM (OLD.work_date, OLD.seconds, OLD.description, OLD.is_billable, OLD.timer)
    AND (NEW.task_id IS NOT DISTINCT FROM OLD.task_id OR NEW.task_id IS NULL) AND (NEW.project_id IS NOT DISTINCT FROM OLD.project_id OR NEW.project_id IS NULL) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = OLD.profile_id) THEN RETURN OLD; END IF;

  FOR week IN SELECT DISTINCT date_trunc('week', d)::date FROM unnest(ARRAY[CASE WHEN TG_OP <> 'INSERT' THEN OLD.work_date END, CASE WHEN TG_OP <> 'DELETE' THEN NEW.work_date END]) d WHERE d IS NOT NULL LOOP
    SELECT * INTO sheet FROM public.timesheets WHERE profile_id = entry.profile_id AND week_start = week;
    IF NOT FOUND THEN CONTINUE; END IF;
    IF sheet.status IN ('SUBMITTED', 'APPROVED') THEN
      RAISE EXCEPTION 'This week was already sent. Ask for a correction before you change it.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO public.time_entry_changes (timesheet_id, entry_id, action, before, after)
    VALUES (sheet.id, entry.id, TG_OP,
      CASE WHEN TG_OP <> 'INSERT' THEN jsonb_build_object('day', OLD.work_date, 'seconds', OLD.seconds, 'task', OLD.task_id, 'project', OLD.project_id, 'description', OLD.description) END,
      CASE WHEN TG_OP <> 'DELETE' THEN jsonb_build_object('day', NEW.work_date, 'seconds', NEW.seconds, 'task', NEW.task_id, 'project', NEW.project_id, 'description', NEW.description) END);
  END LOOP;
  RETURN COALESCE(NEW, OLD);
END;
$$;
REVOKE ALL ON FUNCTION public.guard_time_entry() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_guard_time_entry ON public.time_entries;
CREATE TRIGGER trg_guard_time_entry BEFORE INSERT OR UPDATE OR DELETE ON public.time_entries FOR EACH ROW EXECUTE FUNCTION public.guard_time_entry();

SELECT private.open_for_reading('project_allocations', 'profile_id = (SELECT public.current_profile_id()) OR (SELECT public.is_leadership()) OR profile_id IN (SELECT private.people_i_manage()) OR private.can_access_project(project_id)');
SELECT private.open_for_reading('time_entries', 'profile_id = (SELECT public.current_profile_id()) OR (SELECT public.is_admin_or_founder()) OR profile_id IN (SELECT private.people_i_manage())');
SELECT private.open_for_reading('timesheets', 'profile_id = (SELECT public.current_profile_id()) OR (SELECT public.is_admin_or_founder()) OR profile_id IN (SELECT private.people_i_manage()) OR request_id IN (SELECT private.requests_i_decide())');
SELECT private.open_for_reading('time_entry_changes', 'timesheet_id IN (SELECT s.id FROM public.timesheets s)', false);
