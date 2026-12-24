-- Preparation, shared notes and results of a meeting, and incidents. Who may see a meeting stays decided in 023.
SET LOCAL lock_timeout = '10s';

-- -----------------------------------------------------------------------------
-- Meetings
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.meeting_workspaces (
  meeting_id UUID PRIMARY KEY REFERENCES public.meetings(id) ON DELETE CASCADE,
  objectives TEXT NOT NULL DEFAULT '' CHECK (length(objectives) <= 4000),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 100000),
  notes_version INTEGER NOT NULL DEFAULT 0,
  notes_updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  notes_updated_at TIMESTAMPTZ,
  summary TEXT NOT NULL DEFAULT '' CHECK (length(summary) <= 10000),
  summary_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  summary_at TIMESTAMPTZ,
  project_id UUID REFERENCES public.projects(id) ON DELETE SET NULL,
  previous_meeting_id UUID REFERENCES public.meetings(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (previous_meeting_id IS DISTINCT FROM meeting_id)
);
CREATE INDEX IF NOT EXISTS idx_meeting_workspaces_project ON public.meeting_workspaces(project_id) WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_meeting_workspaces_previous ON public.meeting_workspaces(previous_meeting_id) WHERE previous_meeting_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.meeting_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  meeting_id UUID NOT NULL REFERENCES public.meetings(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('AGENDA', 'PREPARATION', 'DISCUSSION', 'DECISION', 'ACTION', 'QUESTION')),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 1000),
  owner_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  due_on DATE,
  is_done BOOLEAN NOT NULL DEFAULT false,
  -- The task that came out of an action item.
  task_id UUID REFERENCES public.tasks(id) ON DELETE SET NULL,
  -- AI: proposed by the AI and accepted by a person.
  origin TEXT NOT NULL DEFAULT 'PERSON' CHECK (origin IN ('PERSON', 'AI')),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS idx_meeting_items_meeting ON public.meeting_items(meeting_id, created_at);
CREATE INDEX IF NOT EXISTS idx_meeting_items_owner ON public.meeting_items(owner_id) WHERE owner_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_meeting_items_task ON public.meeting_items(task_id) WHERE task_id IS NOT NULL;

SELECT private.open_for_reading('meeting_workspaces', 'private.can_view_meeting(meeting_id)');
SELECT private.open_for_reading('meeting_items', 'private.can_view_meeting(meeting_id)');
DROP TRIGGER IF EXISTS trg_delete_meeting_files ON public.meetings;
CREATE TRIGGER trg_delete_meeting_files AFTER DELETE ON public.meetings FOR EACH ROW EXECUTE FUNCTION public.delete_files_of_record('meeting');

-- -----------------------------------------------------------------------------
-- Incidents
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number INTEGER GENERATED ALWAYS AS IDENTITY UNIQUE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 3 AND 200),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 8000),
  type TEXT NOT NULL CHECK (type IN ('DEPLOYMENT', 'AVAILABILITY', 'SECURITY', 'INTEGRATION', 'PERFORMANCE', 'OTHER')),
  severity TEXT NOT NULL CHECK (severity IN ('P0', 'P1', 'P2', 'P3')),
  status TEXT NOT NULL DEFAULT 'DETECTED' CHECK (status IN ('DETECTED', 'INVESTIGATING', 'IDENTIFIED', 'MITIGATING', 'MONITORING', 'RESOLVED', 'CLOSED')),
  service TEXT NOT NULL DEFAULT '' CHECK (length(service) <= 120),
  impact TEXT NOT NULL DEFAULT '' CHECK (length(impact) <= 4000),
  owner_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reporter_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  source TEXT NOT NULL DEFAULT 'PERSON' CHECK (source IN ('PERSON', 'SYSTEM')),
  issue_id UUID REFERENCES public.system_issues(id) ON DELETE SET NULL,
  bug_id UUID REFERENCES public.bug_reports(id) ON DELETE SET NULL,
  deployment TEXT NOT NULL DEFAULT '' CHECK (length(deployment) <= 300),
  root_cause TEXT NOT NULL DEFAULT '' CHECK (length(root_cause) <= 8000),
  resolution TEXT NOT NULL DEFAULT '' CHECK (length(resolution) <= 8000),
  postmortem TEXT NOT NULL DEFAULT '' CHECK (length(postmortem) <= 40000),
  detected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ,
  reminded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status NOT IN ('RESOLVED', 'CLOSED') OR resolution <> '')
);
CREATE INDEX IF NOT EXISTS idx_incidents_open ON public.incidents(severity, detected_at DESC) WHERE status NOT IN ('RESOLVED', 'CLOSED');
CREATE INDEX IF NOT EXISTS idx_incidents_detected ON public.incidents(detected_at DESC);
CREATE INDEX IF NOT EXISTS idx_incidents_owner ON public.incidents(owner_id) WHERE owner_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_incidents_bug ON public.incidents(bug_id) WHERE bug_id IS NOT NULL;
-- Two servers that see the same problem open one incident.
CREATE UNIQUE INDEX IF NOT EXISTS idx_incidents_one_open_per_issue ON public.incidents(issue_id) WHERE issue_id IS NOT NULL AND status NOT IN ('RESOLVED', 'CLOSED');

-- The timeline. VERIFIED is a finding somebody checked, HYPOTHESIS a guess that still has to be checked.
CREATE TABLE IF NOT EXISTS public.incident_updates (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  incident_id UUID NOT NULL REFERENCES public.incidents(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('STATUS', 'NOTE', 'VERIFIED', 'HYPOTHESIS', 'DISPROVED')),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  status TEXT,
  origin TEXT NOT NULL DEFAULT 'PERSON' CHECK (origin IN ('PERSON', 'AI', 'SYSTEM')),
  author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_incident_updates_incident ON public.incident_updates(incident_id, id);

-- A security incident can describe an open hole, so only the leadership, the reporter and the owner see it.
SELECT private.open_for_reading('incidents', $$type <> 'SECURITY' OR reporter_id = (SELECT public.current_profile_id()) OR owner_id = (SELECT public.current_profile_id())
  OR (SELECT public.is_admin_or_founder()) OR (SELECT public.is_founding_advisor())$$);
SELECT private.open_for_reading('incident_updates', 'incident_id IN (SELECT i.id FROM public.incidents i)');
DROP TRIGGER IF EXISTS trg_delete_incident_files ON public.incidents;
CREATE TRIGGER trg_delete_incident_files AFTER DELETE ON public.incidents FOR EACH ROW EXECUTE FUNCTION public.delete_files_of_record('incident');
