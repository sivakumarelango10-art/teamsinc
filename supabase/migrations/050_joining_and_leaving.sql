-- Joining and leaving: who starts, who leaves, what has to happen until then, and the equipment people carry.
-- An account stays a row in profiles and a decision stays a request (038). Nothing of a person is deleted here.
SET LOCAL lock_timeout = '10s';

ALTER TABLE public.request_categories DROP CONSTRAINT IF EXISTS request_categories_kind_check;
ALTER TABLE public.request_categories ADD CONSTRAINT request_categories_kind_check
  CHECK (kind IN ('GENERAL', 'PROJECT_ACCESS', 'DEPARTMENT_TRANSFER', 'LEAVE', 'TIMESHEET', 'DOCUMENT', 'WORKFLOW', 'ONBOARDING', 'OFFBOARDING'));
INSERT INTO public.request_categories (key, name, description, kind, stages, due_days) VALUES
  ('onboarding', 'New member', 'An account for somebody who joins', 'ONBOARDING', '[{"approver": "ADMIN"}]', 3),
  ('offboarding', 'Leaving', 'Somebody leaves the workspace', 'OFFBOARDING', '[{"approver": "MANAGER"}, {"approver": "ADMIN"}]', 5)
ON CONFLICT (key) DO NOTHING;

-- -----------------------------------------------------------------------------
-- Templates: the checklist of a department, or of everybody without an own one
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.journey_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('ONBOARDING', 'OFFBOARDING')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  department_id UUID REFERENCES public.departments(id) ON DELETE CASCADE,
  welcome TEXT NOT NULL DEFAULT '' CHECK (length(welcome) <= 4000),
  -- [{ kind, title, detail, doer, days, articleId }]. Days count from the first day, or back from the last day.
  items JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(items) = 'array' AND jsonb_array_length(items) <= 60),
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_journey_templates_one_per_department
  ON public.journey_templates(kind, COALESCE(department_id, '00000000-0000-0000-0000-000000000000'));
CREATE INDEX IF NOT EXISTS idx_journey_templates_department ON public.journey_templates(department_id) WHERE department_id IS NOT NULL;

INSERT INTO public.journey_templates (kind, name, welcome, items) VALUES
  ('ONBOARDING', 'Everybody', 'Welcome to the team, {name}! This list shows what to do in your first days. Ask your mentor whenever something is unclear.', '[
    {"kind": "PROFILE", "title": "Complete your profile", "detail": "A picture, a phone number and a few words about you.", "doer": "PERSON", "days": 1},
    {"kind": "STEP", "title": "Meet your mentor", "detail": "Talk about your role, the team and the first week.", "doer": "MENTOR", "days": 2},
    {"kind": "STEP", "title": "Add them to their projects and chats", "detail": "", "doer": "MANAGER", "days": 2},
    {"kind": "STEP", "title": "Hand over the equipment they need", "detail": "Write it down under Equipment.", "doer": "ADMIN", "days": 1},
    {"kind": "STEP", "title": "Look back at the first two weeks together", "detail": "What went well, and what is still missing?", "doer": "MANAGER", "days": 14}]'),
  ('OFFBOARDING', 'Everybody', '', '[
    {"kind": "STEP", "title": "Write down what only you know", "detail": "Open work, contacts, where things are. An article in the Knowledge base stays findable.", "doer": "PERSON", "days": 7},
    {"kind": "STEP", "title": "Tell the team and the clients who takes over", "detail": "", "doer": "MANAGER", "days": 5},
    {"kind": "STEP", "title": "Check the access to services outside TeamSinc", "detail": "Email, cloud storage, code, hosting and shared passwords.", "doer": "ADMIN", "days": 0},
    {"kind": "STEP", "title": "Have a closing conversation", "detail": "", "doer": "MANAGER", "days": 1}]')
ON CONFLICT DO NOTHING;

-- -----------------------------------------------------------------------------
-- One person who joins or leaves
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.journeys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('ONBOARDING', 'OFFBOARDING')),
  status TEXT NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED', 'ACTIVE', 'DONE', 'DECLINED', 'CANCELLED')),
  profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  -- Kept here too: a new member has no account before the approval, and the record outlives an account.
  full_name TEXT NOT NULL CHECK (length(full_name) BETWEEN 2 AND 120),
  email TEXT NOT NULL CHECK (length(email) <= 254),
  role TEXT NOT NULL CHECK (role IN ('FOUNDER', 'ADMIN', 'FOUNDING_ADVISOR', 'MEMBER')),
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  day DATE NOT NULL, -- the first or the last day
  mentor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  template_id UUID REFERENCES public.journey_templates(id) ON DELETE SET NULL,
  welcome TEXT NOT NULL DEFAULT '' CHECK (length(welcome) <= 4000),
  requested_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  request_id UUID REFERENCES public.requests(id) ON DELETE SET NULL, -- the reason stays there, for those who decide
  access_ended_at TIMESTAMPTZ,
  reminded_at TIMESTAMPTZ,
  completed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  completed_at TIMESTAMPTZ,
  report JSONB, -- what was true when it was completed
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (mentor_id IS DISTINCT FROM profile_id OR mentor_id IS NULL),
  CHECK ((status = 'DONE') = (completed_at IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_journeys_one_open ON public.journeys(kind, lower(email)) WHERE status IN ('REQUESTED', 'ACTIVE');
CREATE INDEX IF NOT EXISTS idx_journeys_profile ON public.journeys(profile_id) WHERE profile_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_journeys_department ON public.journeys(department_id) WHERE department_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_journeys_mentor ON public.journeys(mentor_id) WHERE mentor_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_journeys_requested_by ON public.journeys(requested_by) WHERE requested_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_journeys_request ON public.journeys(request_id) WHERE request_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.journey_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  journey_id UUID NOT NULL REFERENCES public.journeys(id) ON DELETE CASCADE,
  position SMALLINT NOT NULL,
  -- TASK is a real task of the person, ARTICLE is done when they opened it, PROFILE when it is filled in.
  kind TEXT NOT NULL CHECK (kind IN ('STEP', 'TASK', 'PROFILE', 'DOCUMENT', 'ARTICLE')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 200),
  detail TEXT NOT NULL DEFAULT '' CHECK (length(detail) <= 2000),
  doer TEXT NOT NULL CHECK (doer IN ('PERSON', 'MENTOR', 'MANAGER', 'ADMIN')),
  due_on DATE NOT NULL,
  task_id UUID REFERENCES public.tasks(id) ON DELETE SET NULL,
  article_id UUID REFERENCES public.kb_articles(id) ON DELETE SET NULL,
  state TEXT NOT NULL DEFAULT 'OPEN' CHECK (state IN ('OPEN', 'DONE', 'SKIPPED')),
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  done_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  done_at TIMESTAMPTZ,
  reminded_at TIMESTAMPTZ,
  CHECK (state <> 'SKIPPED' OR note <> '')
);
CREATE INDEX IF NOT EXISTS idx_journey_items_journey ON public.journey_items(journey_id, position);
CREATE INDEX IF NOT EXISTS idx_journey_items_task ON public.journey_items(task_id) WHERE task_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_journey_items_article ON public.journey_items(article_id) WHERE article_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_journey_items_due ON public.journey_items(due_on) WHERE state = 'OPEN' AND reminded_at IS NULL;

-- Somebody else may ask for a person to leave. The person sees it when it is decided, not before.
CREATE OR REPLACE FUNCTION private.my_journeys()
RETURNS SETOF UUID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_me UUID := public.current_profile_id();
BEGIN
  IF v_me IS NULL THEN RETURN; END IF;
  RETURN QUERY SELECT j.id FROM public.journeys j
    WHERE j.requested_by = v_me OR j.mentor_id = v_me
      OR (j.profile_id = v_me AND j.status IN ('ACTIVE', 'DONE'))
      OR (j.profile_id IS DISTINCT FROM v_me AND j.department_id IN (SELECT d.id FROM public.departments d WHERE d.manager_id = v_me));
END;
$$;
REVOKE ALL ON FUNCTION private.my_journeys() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.my_journeys() TO authenticated;

SELECT private.open_for_reading('journey_templates', '(SELECT public.is_admin_or_founder())', false);
SELECT private.open_for_reading('journeys', '(SELECT public.is_admin_or_founder()) OR id IN (SELECT private.my_journeys())');
SELECT private.open_for_reading('journey_items', 'journey_id IN (SELECT j.id FROM public.journeys j)');

-- -----------------------------------------------------------------------------
-- Equipment
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  kind TEXT NOT NULL CHECK (kind IN ('LAPTOP', 'PHONE', 'ACCESSORY', 'KEY', 'LICENCE', 'OTHER')),
  tag TEXT NOT NULL DEFAULT '' CHECK (length(tag) <= 120), -- a serial number or the label on it
  state TEXT NOT NULL DEFAULT 'IN_ORDER' CHECK (state IN ('IN_ORDER', 'BROKEN', 'LOST', 'RETIRED')),
  holder_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  held_since DATE,
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (state <> 'RETIRED' OR holder_id IS NULL)
);
CREATE INDEX IF NOT EXISTS idx_assets_holder ON public.assets(holder_id) WHERE holder_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_assets_tag ON public.assets(lower(tag)) WHERE tag <> '';
SELECT private.open_for_reading('assets', '(SELECT public.is_admin_or_founder()) OR holder_id = (SELECT public.current_profile_id()) OR holder_id IN (SELECT private.people_i_manage())');

-- -----------------------------------------------------------------------------
-- Documents of a person: only for that person, the Founder and Admins. Mentors and managers see that they are there.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.can_see_record(p_type TEXT, p_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_type = 'request' THEN RETURN EXISTS (SELECT 1 FROM public.requests WHERE id = p_id);
  ELSIF p_type = 'article' THEN RETURN EXISTS (SELECT 1 FROM public.kb_articles WHERE id = p_id);
  ELSIF p_type = 'meeting' THEN RETURN EXISTS (SELECT 1 FROM public.meeting_workspaces WHERE meeting_id = p_id);
  ELSIF p_type = 'incident' THEN RETURN EXISTS (SELECT 1 FROM public.incidents WHERE id = p_id);
  ELSIF p_type = 'journey_item' THEN RETURN EXISTS (
    SELECT 1 FROM public.journey_items i JOIN public.journeys j ON j.id = i.journey_id
    WHERE i.id = p_id AND (public.is_admin_or_founder() OR j.profile_id = public.current_profile_id()));
  END IF;
  RETURN false;
END;
$$;
DROP TRIGGER IF EXISTS trg_delete_journey_item_files ON public.journey_items;
CREATE TRIGGER trg_delete_journey_item_files AFTER DELETE ON public.journey_items FOR EACH ROW EXECUTE FUNCTION public.delete_files_of_record('journey_item');
