-- Workflow studio: branches, waiting, approvals in the middle, published versions, and automations of members.
SET LOCAL lock_timeout = '10s';

-- -----------------------------------------------------------------------------
-- Automations
-- -----------------------------------------------------------------------------
-- PERSONAL belongs to one person, DEPARTMENT to the manager of a department, WORKSPACE to the Founder and Admins.
ALTER TABLE public.workflows
  ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'WORKSPACE' CHECK (scope IN ('PERSONAL', 'DEPARTMENT', 'WORKSPACE')),
  ADD COLUMN IF NOT EXISTS department_id UUID REFERENCES public.departments(id) ON DELETE CASCADE,
  -- What people edit, and what runs. A change counts only after it was published.
  ADD COLUMN IF NOT EXISTS draft JSONB,
  ADD COLUMN IF NOT EXISTS live JSONB,
  -- Counts the saved drafts. "version" counts the published ones.
  ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 1;

-- What was a list stays a list here. The app reads a list as steps that follow each other.
UPDATE public.workflows w SET draft = l.definition, live = CASE WHEN w.status <> 'DRAFT' THEN l.definition END
FROM (SELECT id, jsonb_build_object('name', name, 'description', description, 'trigger', trigger, 'triggerConfig', trigger_config, 'conditions', conditions, 'actions', actions, 'settings', settings) AS definition FROM public.workflows) l
WHERE l.id = w.id AND w.draft IS NULL;

ALTER TABLE public.workflows ALTER COLUMN draft SET NOT NULL, ALTER COLUMN trigger DROP NOT NULL, ALTER COLUMN version SET DEFAULT 0,
  DROP COLUMN IF EXISTS conditions, DROP COLUMN IF EXISTS actions, DROP COLUMN IF EXISTS settings,
  DROP CONSTRAINT IF EXISTS workflows_scope_fits, DROP CONSTRAINT IF EXISTS workflows_live_fits;
UPDATE public.workflows SET trigger = NULL, version = 0 WHERE live IS NULL;
ALTER TABLE public.workflows
  ADD CONSTRAINT workflows_scope_fits CHECK ((scope = 'DEPARTMENT') = (department_id IS NOT NULL)),
  -- trigger and trigger_config are copied from the live version, to find the automations of an event.
  ADD CONSTRAINT workflows_live_fits CHECK (status = 'DRAFT' OR (live IS NOT NULL AND trigger IS NOT NULL));
CREATE INDEX IF NOT EXISTS idx_workflows_department ON public.workflows(department_id) WHERE department_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.workflow_versions (
  workflow_id UUID NOT NULL REFERENCES public.workflows(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  definition JSONB NOT NULL,
  published_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workflow_id, version)
);
CREATE INDEX IF NOT EXISTS idx_workflow_versions_publisher ON public.workflow_versions(published_by) WHERE published_by IS NOT NULL;
INSERT INTO public.workflow_versions (workflow_id, version, definition, published_by)
SELECT id, version, live, owner_id FROM public.workflows WHERE live IS NOT NULL ON CONFLICT DO NOTHING;

-- The secret address of an automation that other services start. Only its hash is kept.
CREATE TABLE IF NOT EXISTS private.workflow_hooks (
  workflow_id UUID PRIMARY KEY REFERENCES public.workflows(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at TIMESTAMPTZ
);

-- Since when a project is in trouble, to notice the moment it starts.
CREATE TABLE IF NOT EXISTS private.project_states (
  project_id UUID PRIMARY KEY REFERENCES public.projects(id) ON DELETE CASCADE,
  state TEXT NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
REVOKE ALL ON private.workflow_hooks, private.project_states FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Runs
-- -----------------------------------------------------------------------------
-- A run that is not over has a form the new engine does not know. It is closed, not lost: it can be started again.
UPDATE public.workflow_runs SET status = 'CANCELLED', error = 'It was still open when automations got branches.', finished_at = now(), locked_until = NULL WHERE status IN ('QUEUED', 'RUNNING', 'WAITING');
DROP INDEX IF EXISTS public.idx_workflow_runs_request, public.idx_workflow_runs_open;
ALTER TABLE public.workflow_runs DROP COLUMN IF EXISTS next_action, DROP COLUMN IF EXISTS request_id, DROP COLUMN IF EXISTS is_approved,
  -- What became of each step so far: { "s1": { "state": "DONE", "way": "then", "text": "..." } }
  ADD COLUMN IF NOT EXISTS steps JSONB NOT NULL DEFAULT '{}',
  -- "attempts" counts how often a server took the run, so an older server can no longer change it. This counts the servers that broke off.
  ADD COLUMN IF NOT EXISTS crashes SMALLINT NOT NULL DEFAULT 0,
  -- Set when it is known that the record concerns this automation. Only these count for its limit.
  ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
  ALTER COLUMN attempts TYPE INTEGER;
-- A run that waits only for a decision has try_at 'infinity'.
CREATE INDEX IF NOT EXISTS idx_workflow_runs_open ON public.workflow_runs(try_at) WHERE status IN ('QUEUED', 'RUNNING', 'WAITING');

DROP INDEX IF EXISTS public.uq_workflow_action_done;
ALTER TABLE public.workflow_run_steps DROP COLUMN IF EXISTS position, ADD COLUMN IF NOT EXISTS step TEXT,
  -- Of a failure: INPUT, NOT_ALLOWED, RECORD, SERVICE or OTHER.
  ADD COLUMN IF NOT EXISTS category TEXT,
  DROP CONSTRAINT IF EXISTS workflow_run_steps_kind_check;
ALTER TABLE public.workflow_run_steps ADD CONSTRAINT workflow_run_steps_kind_check CHECK (kind IN ('TRIGGER', 'CONDITIONS', 'BRANCH', 'DELAY', 'APPROVAL', 'ACTION', 'END'));
-- An action of a run counts once, whatever happens to the server in between.
CREATE UNIQUE INDEX IF NOT EXISTS uq_workflow_action_done ON public.workflow_run_steps(run_id, step) WHERE kind = 'ACTION' AND status = 'DONE';

-- -----------------------------------------------------------------------------
-- Who sees what. A personal automation is nobody else's business, not even the Founder's: it can only do what its owner can do anyway.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.my_workflows()
RETURNS SETOF UUID
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  me UUID := public.current_profile_id();
  leads BOOLEAN := public.is_admin_or_founder();
BEGIN
  RETURN QUERY SELECT w.id FROM public.workflows w WHERE me IS NOT NULL AND (
    (w.scope = 'PERSONAL' AND w.owner_id = me) OR (w.scope <> 'PERSONAL' AND leads)
    OR (w.scope = 'DEPARTMENT' AND w.department_id IN (SELECT d.id FROM public.departments d WHERE d.manager_id = me)));
END;
$$;
REVOKE ALL ON FUNCTION private.my_workflows() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.my_workflows() TO authenticated;

SELECT private.open_for_reading('workflows', 'id IN (SELECT private.my_workflows())');
SELECT private.open_for_reading('workflow_versions', 'workflow_id IN (SELECT private.my_workflows())', false);
SELECT private.open_for_reading('workflow_runs', 'workflow_id IN (SELECT private.my_workflows())');
SELECT private.open_for_reading('workflow_run_steps', 'run_id IN (SELECT r.id FROM public.workflow_runs r WHERE r.workflow_id IN (SELECT private.my_workflows()))', false);
SELECT private.open_for_reading('workflow_reports', 'recipient_ids @> ARRAY[(SELECT public.current_profile_id())] OR run_id IN (SELECT r.id FROM public.workflow_runs r WHERE r.workflow_id IN (SELECT private.my_workflows()))', false);

-- Events after 30 days. Texts that steps handed on, and what other services sent, after 7 days.
CREATE OR REPLACE FUNCTION private.forget_old_workflow_events()
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  DELETE FROM public.workflow_events WHERE created_at < now() - interval '30 days' AND processed_at IS NOT NULL;
  UPDATE public.workflow_runs SET data = '{}', steps = '{}' WHERE status = 'FAILED' AND finished_at < now() - interval '7 days' AND steps <> '{}';
$$;
