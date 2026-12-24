-- Automations. The database writes down what happened when an active automation waits for it, the server does the rest.
SET LOCAL lock_timeout = '10s';

CREATE TABLE IF NOT EXISTS public.workflows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 3 AND 120),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 1000),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'ACTIVE', 'PAUSED')),
  trigger TEXT NOT NULL,
  trigger_config JSONB NOT NULL DEFAULT '{}',
  conditions JSONB NOT NULL DEFAULT '{"match": "ALL", "groups": []}',
  actions JSONB NOT NULL CHECK (jsonb_typeof(actions) = 'array' AND jsonb_array_length(actions) BETWEEN 1 AND 10),
  settings JSONB NOT NULL,
  -- It runs with the rights this person has at that moment.
  owner_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  version INTEGER NOT NULL DEFAULT 1,
  activated_at TIMESTAMPTZ,
  paused_reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_workflows_active ON public.workflows(trigger) WHERE status = 'ACTIVE';
CREATE INDEX IF NOT EXISTS idx_workflows_owner ON public.workflows(owner_id) WHERE owner_id IS NOT NULL;

-- What happened. Kept for 30 days, see private.forget_old_workflow_events().
CREATE TABLE IF NOT EXISTS public.workflow_events (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event TEXT NOT NULL,
  entity_id UUID,
  data JSONB NOT NULL DEFAULT '{}',
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  -- Set for things only one automation waits for, like a time.
  workflow_id UUID REFERENCES public.workflows(id) ON DELETE CASCADE,
  -- The automations that led to this event, so none of them starts itself again.
  chain UUID[] NOT NULL DEFAULT '{}' CHECK (cardinality(chain) <= 3),
  -- The same moment is written down once, also when two servers look at the same time.
  dedupe_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_workflow_events_new ON public.workflow_events(id) WHERE processed_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_workflow_events_created ON public.workflow_events(created_at);
CREATE INDEX IF NOT EXISTS idx_workflow_events_workflow ON public.workflow_events(workflow_id) WHERE workflow_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.workflow_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id UUID NOT NULL REFERENCES public.workflows(id) ON DELETE CASCADE,
  event_id BIGINT REFERENCES public.workflow_events(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED', 'RUNNING', 'WAITING', 'SUCCEEDED', 'SKIPPED', 'FAILED', 'CANCELLED')),
  -- The automation as it was at the start. A later change does not alter a run.
  definition JSONB NOT NULL,
  event TEXT NOT NULL,
  entity_id UUID,
  data JSONB NOT NULL DEFAULT '{}',
  chain UUID[] NOT NULL DEFAULT '{}',
  subject TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  next_action SMALLINT NOT NULL DEFAULT 0,
  attempts SMALLINT NOT NULL DEFAULT 0,
  try_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- While a server works on it. After that time another one may continue.
  locked_until TIMESTAMPTZ,
  request_id UUID REFERENCES public.requests(id) ON DELETE SET NULL,
  is_approved BOOLEAN NOT NULL DEFAULT false,
  error TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  UNIQUE (workflow_id, event_id)
);
CREATE INDEX IF NOT EXISTS idx_workflow_runs_workflow ON public.workflow_runs(workflow_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_workflow_runs_open ON public.workflow_runs(try_at) WHERE status IN ('QUEUED', 'RUNNING');
CREATE INDEX IF NOT EXISTS idx_workflow_runs_created ON public.workflow_runs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_workflow_runs_event ON public.workflow_runs(event_id) WHERE event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_workflow_runs_request ON public.workflow_runs(request_id) WHERE request_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.workflow_run_steps (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id UUID NOT NULL REFERENCES public.workflow_runs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('TRIGGER', 'CONDITIONS', 'APPROVAL', 'ACTION', 'END')),
  position SMALLINT,
  status TEXT NOT NULL CHECK (status IN ('DONE', 'WAITING', 'STOPPED', 'FAILED', 'RETRY')),
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  link TEXT NOT NULL DEFAULT '',
  duration_ms INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS idx_workflow_run_steps_run ON public.workflow_run_steps(run_id, id);
-- An action of a run counts once, whatever happens to the server in between.
CREATE UNIQUE INDEX IF NOT EXISTS uq_workflow_action_done ON public.workflow_run_steps(run_id, position) WHERE kind = 'ACTION' AND status = 'DONE';

CREATE TABLE IF NOT EXISTS public.workflow_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID REFERENCES public.workflow_runs(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  recipient_ids UUID[] NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_workflow_reports_recipients ON public.workflow_reports USING gin(recipient_ids);
CREATE INDEX IF NOT EXISTS idx_workflow_reports_run ON public.workflow_reports(run_id) WHERE run_id IS NOT NULL;

SELECT private.open_for_reading('workflows', '(SELECT public.is_admin_or_founder())');
SELECT private.open_for_reading('workflow_events', 'false', false);
SELECT private.open_for_reading('workflow_runs', '(SELECT public.is_admin_or_founder())');
SELECT private.open_for_reading('workflow_run_steps', '(SELECT public.is_admin_or_founder())', false);
SELECT private.open_for_reading('workflow_reports', 'recipient_ids @> ARRAY[(SELECT public.current_profile_id())] OR (SELECT public.is_admin_or_founder())', false);

-- -----------------------------------------------------------------------------
-- Events
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.wake_automations()
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  -- Once in a transaction is enough.
  IF to_regnamespace('net') IS NULL OR current_setting('teamsinc.woken', true) = 'yes' THEN RETURN; END IF;
  PERFORM set_config('teamsinc.woken', 'yes', true);
  PERFORM net.http_post(url := r.url, body := '{"only": "automations"}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'X-Job-Secret', r.secret), timeout_milliseconds := 55000)
  FROM private.background_runner r;
EXCEPTION WHEN OTHERS THEN
  -- The work of a person must not fail because of this. The regular background work finds the event within five minutes.
  RAISE WARNING 'Automations could not be woken: %', SQLERRM;
END;
$$;
REVOKE ALL ON FUNCTION private.wake_automations() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.tell_automations(p_event TEXT, p_entity_id UUID, p_data JSONB DEFAULT '{}')
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_chain UUID[] := COALESCE(string_to_array(NULLIF(current_setting('teamsinc.workflow_chain', true), ''), ',')::uuid[], '{}');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.workflows WHERE status = 'ACTIVE' AND trigger = p_event) THEN RETURN; END IF;
  -- An automation may start another one, but not without end.
  IF cardinality(v_chain) >= 3 THEN RETURN; END IF;
  INSERT INTO public.workflow_events (event, entity_id, data, actor_id, chain) VALUES (p_event, p_entity_id, jsonb_strip_nulls(p_data), public.current_profile_id(), v_chain);
  PERFORM private.wake_automations();
END;
$$;
REVOKE ALL ON FUNCTION private.tell_automations(TEXT, UUID, JSONB) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.tell_automations_about_task()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM private.tell_automations('TASK_CREATED', NEW.id);
    IF NEW.assigned_to IS NOT NULL THEN PERFORM private.tell_automations('TASK_ASSIGNED', NEW.id); END IF;
    RETURN NULL;
  END IF;
  IF (to_jsonb(NEW) - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at') THEN PERFORM private.tell_automations('TASK_UPDATED', NEW.id, jsonb_build_object('previousStatus', OLD.status)); END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    PERFORM private.tell_automations('TASK_STATUS_CHANGED', NEW.id, jsonb_build_object('previousStatus', OLD.status));
    IF NEW.status = 'COMPLETED' THEN PERFORM private.tell_automations('TASK_COMPLETED', NEW.id, jsonb_build_object('previousStatus', OLD.status)); END IF;
  END IF;
  IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to THEN
    IF OLD.assigned_to IS NOT NULL THEN PERFORM private.tell_automations('TASK_UNASSIGNED', NEW.id, jsonb_build_object('previousPerson', OLD.assigned_to)); END IF;
    IF NEW.assigned_to IS NOT NULL THEN PERFORM private.tell_automations('TASK_ASSIGNED', NEW.id, jsonb_build_object('previousPerson', OLD.assigned_to)); END IF;
  END IF;
  RETURN NULL;
END;
$$;

-- One function for everything that needs no more than the names of the columns.
CREATE OR REPLACE FUNCTION public.tell_automations_about_record()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  n JSONB := to_jsonb(NEW);
  o JSONB := CASE WHEN TG_OP = 'UPDATE' THEN to_jsonb(OLD) ELSE '{}' END;
  v_id UUID := CASE WHEN TG_TABLE_NAME <> 'key_result_updates' THEN (n->>'id')::uuid END; -- these have a number
  v_status TEXT := CASE WHEN n->>'status' IS DISTINCT FROM o->>'status' THEN n->>'status' END;
  is_new BOOLEAN := TG_OP = 'INSERT';
BEGIN
  CASE TG_TABLE_NAME
    WHEN 'projects' THEN
      IF is_new THEN PERFORM private.tell_automations('PROJECT_CREATED', v_id);
      ELSIF v_status IS NOT NULL THEN PERFORM private.tell_automations('PROJECT_STATUS_CHANGED', v_id, jsonb_build_object('previousStatus', o->'status')); END IF;
    WHEN 'project_milestones' THEN
      IF v_status = 'COMPLETED' THEN PERFORM private.tell_automations('MILESTONE_COMPLETED', (n->>'project_id')::uuid, jsonb_build_object('milestone', n->'title')); END IF;
    WHEN 'project_members' THEN
      PERFORM private.tell_automations('PROJECT_MEMBER_ADDED', (n->>'project_id')::uuid, jsonb_build_object('person', n->'user_id'));
      PERFORM private.tell_automations('PERSON_PROJECT', (n->>'user_id')::uuid, jsonb_build_object('project', n->'project_id'));
    WHEN 'profiles' THEN
      IF (n->>'is_active')::boolean IS DISTINCT FROM (o->>'is_active')::boolean THEN
        IF (n->>'is_active')::boolean THEN PERFORM private.tell_automations('PERSON_JOINED', v_id);
        ELSIF NOT is_new THEN PERFORM private.tell_automations('PERSON_INACTIVE', v_id); END IF;
      END IF;
    WHEN 'department_members' THEN PERFORM private.tell_automations('PERSON_DEPARTMENT', (n->>'user_id')::uuid, jsonb_build_object('department', n->'department_id'));
    WHEN 'meetings' THEN
      IF is_new THEN PERFORM private.tell_automations('MEETING_SCHEDULED', v_id);
      ELSIF v_status = 'CANCELLED' THEN PERFORM private.tell_automations('MEETING_CANCELLED', v_id); END IF;
    WHEN 'meeting_attendance_sessions' THEN IF v_status = 'CLOSED' THEN PERFORM private.tell_automations('ATTENDANCE_CLOSED', (n->>'meeting_id')::uuid); END IF;
    WHEN 'requests' THEN
      -- The approval of an automation must not start the next one.
      IF EXISTS (SELECT 1 FROM public.request_categories WHERE id = (n->>'category_id')::uuid AND kind = 'WORKFLOW') THEN RETURN NULL; END IF;
      IF is_new THEN PERFORM private.tell_automations('REQUEST_SUBMITTED', v_id);
      ELSIF v_status IN ('APPROVED', 'REJECTED') THEN PERFORM private.tell_automations('REQUEST_' || v_status, v_id); END IF;
    WHEN 'bug_reports' THEN PERFORM private.tell_automations('BUG_CREATED', v_id);
    WHEN 'incidents' THEN PERFORM private.tell_automations('INCIDENT_CREATED', v_id);
    WHEN 'kb_articles' THEN IF n->>'published_at' IS NOT NULL AND n->>'version' IS DISTINCT FROM o->>'version' THEN PERFORM private.tell_automations('ARTICLE_PUBLISHED', v_id); END IF;
    WHEN 'leaves' THEN PERFORM private.tell_automations('LEAVE_SUBMITTED', v_id);
    WHEN 'timesheets' THEN IF v_status = 'SUBMITTED' THEN PERFORM private.tell_automations('TIMESHEET_SUBMITTED', v_id); END IF;
    WHEN 'key_result_updates' THEN
      -- A private goal is nobody else's business.
      IF EXISTS (SELECT 1 FROM public.goals WHERE id = (n->>'goal_id')::uuid AND visibility <> 'PRIVATE') THEN PERFORM private.tell_automations('GOAL_PROGRESS', (n->>'goal_id')::uuid); END IF;
  END CASE;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.tell_automations_about_task(), public.tell_automations_about_record() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_tell_automations ON public.tasks;
CREATE TRIGGER trg_tell_automations AFTER INSERT OR UPDATE ON public.tasks FOR EACH ROW EXECUTE FUNCTION public.tell_automations_about_task();
DO $$
DECLARE
  v_table TEXT;
BEGIN
  FOREACH v_table IN ARRAY ARRAY['projects', 'project_milestones', 'meetings', 'meeting_attendance_sessions', 'requests', 'kb_articles', 'timesheets'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_tell_automations ON public.%I', v_table);
    EXECUTE format('CREATE TRIGGER trg_tell_automations AFTER INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.tell_automations_about_record()', v_table);
  END LOOP;
  -- Accounts are also updated whenever somebody is seen online. Only this column matters here.
  DROP TRIGGER IF EXISTS trg_tell_automations ON public.profiles;
  CREATE TRIGGER trg_tell_automations AFTER INSERT OR UPDATE OF is_active ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.tell_automations_about_record();
  FOREACH v_table IN ARRAY ARRAY['project_members', 'department_members', 'bug_reports', 'incidents', 'leaves', 'key_result_updates'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_tell_automations ON public.%I', v_table);
    EXECUTE format('CREATE TRIGGER trg_tell_automations AFTER INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.tell_automations_about_record()', v_table);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION private.forget_old_workflow_events()
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp
AS $$ DELETE FROM public.workflow_events WHERE created_at < now() - interval '30 days' AND processed_at IS NOT NULL $$;
REVOKE ALL ON FUNCTION private.forget_old_workflow_events() FROM PUBLIC, anon, authenticated;
