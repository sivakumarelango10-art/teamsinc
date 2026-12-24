-- Skills with levels, certificates, what departments and projects need, and learning paths.
SET LOCAL lock_timeout = '10s';

CREATE TABLE IF NOT EXISTS public.skills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  kind TEXT NOT NULL CHECK (kind IN ('TECHNICAL', 'TOOL', 'SOFT')),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_skills_name ON public.skills (lower(name));

-- What a person says about a skill, and what their manager confirmed. Levels: 1 basics, 2 works alone, 3 advanced, 4 expert.
CREATE TABLE IF NOT EXISTS public.person_skills (
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  skill_id UUID NOT NULL REFERENCES public.skills(id) ON DELETE CASCADE,
  self_level SMALLINT CHECK (self_level BETWEEN 1 AND 4),
  self_at TIMESTAMPTZ,
  evidence TEXT NOT NULL DEFAULT '' CHECK (length(evidence) <= 1000),
  manager_level SMALLINT CHECK (manager_level BETWEEN 1 AND 4),
  manager_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  manager_note TEXT NOT NULL DEFAULT '' CHECK (length(manager_note) <= 1000),
  verified_at TIMESTAMPTZ,
  PRIMARY KEY (profile_id, skill_id),
  CHECK (self_level IS NOT NULL OR manager_level IS NOT NULL),
  CHECK ((manager_level IS NULL) = (verified_at IS NULL)),
  CHECK (manager_id IS NULL OR manager_id <> profile_id)
);
CREATE INDEX IF NOT EXISTS idx_person_skills_skill ON public.person_skills(skill_id);
CREATE INDEX IF NOT EXISTS idx_person_skills_manager ON public.person_skills(manager_id) WHERE manager_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.certificates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  skill_id UUID REFERENCES public.skills(id) ON DELETE SET NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 200),
  issuer TEXT NOT NULL DEFAULT '' CHECK (length(issuer) <= 120),
  issued_on DATE,
  expires_on DATE,
  url TEXT CHECK (url ~ '^https://' AND length(url) <= 1000),
  reminded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (expires_on >= issued_on)
);
CREATE INDEX IF NOT EXISTS idx_certificates_profile ON public.certificates(profile_id);
CREATE INDEX IF NOT EXISTS idx_certificates_skill ON public.certificates(skill_id) WHERE skill_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_certificates_expiry ON public.certificates(expires_on) WHERE expires_on IS NOT NULL AND reminded_at IS NULL;

-- "This project needs two people who are advanced in React."
CREATE TABLE IF NOT EXISTS public.skill_needs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  skill_id UUID NOT NULL REFERENCES public.skills(id) ON DELETE CASCADE,
  department_id UUID REFERENCES public.departments(id) ON DELETE CASCADE,
  project_id UUID REFERENCES public.projects(id) ON DELETE CASCADE,
  level SMALLINT NOT NULL CHECK (level BETWEEN 1 AND 4),
  people SMALLINT NOT NULL DEFAULT 1 CHECK (people BETWEEN 1 AND 100),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  CHECK ((department_id IS NULL) <> (project_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_skill_needs_department ON public.skill_needs(department_id, skill_id) WHERE department_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_skill_needs_project ON public.skill_needs(project_id, skill_id) WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_skill_needs_skill ON public.skill_needs(skill_id);

CREATE TABLE IF NOT EXISTS public.learning_paths (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 150),
  objective TEXT NOT NULL DEFAULT '' CHECK (length(objective) <= 2000),
  skill_id UUID REFERENCES public.skills(id) ON DELETE SET NULL,
  level SMALLINT CHECK (level BETWEEN 1 AND 4),
  owner_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  is_shared BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_learning_paths_owner ON public.learning_paths(owner_id);
CREATE INDEX IF NOT EXISTS idx_learning_paths_skill ON public.learning_paths(skill_id) WHERE skill_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.learning_steps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  path_id UUID NOT NULL REFERENCES public.learning_paths(id) ON DELETE CASCADE,
  position SMALLINT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('COURSE', 'ARTICLE', 'TRAINING', 'LINK', 'PRACTICE')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 200),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
  article_id UUID REFERENCES public.kb_articles(id) ON DELETE SET NULL,
  url TEXT CHECK (url ~ '^https://' AND length(url) <= 1000),
  hours NUMERIC(5,1) CHECK (hours > 0),
  is_optional BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS idx_learning_steps_path ON public.learning_steps(path_id, position);
CREATE INDEX IF NOT EXISTS idx_learning_steps_article ON public.learning_steps(article_id) WHERE article_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.learning_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  path_id UUID NOT NULL REFERENCES public.learning_paths(id) ON DELETE CASCADE,
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  assigned_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  due_on DATE,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  reminded_at TIMESTAMPTZ,
  UNIQUE (path_id, profile_id)
);
CREATE INDEX IF NOT EXISTS idx_learning_assignments_profile ON public.learning_assignments(profile_id);
CREATE INDEX IF NOT EXISTS idx_learning_assignments_due ON public.learning_assignments(due_on) WHERE completed_at IS NULL AND reminded_at IS NULL;

CREATE TABLE IF NOT EXISTS public.learning_records (
  assignment_id UUID NOT NULL REFERENCES public.learning_assignments(id) ON DELETE CASCADE,
  step_id UUID NOT NULL REFERENCES public.learning_steps(id) ON DELETE CASCADE,
  done_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (assignment_id, step_id)
);
CREATE INDEX IF NOT EXISTS idx_learning_records_step ON public.learning_records(step_id);

-- -----------------------------------------------------------------------------
-- Who may read what
-- -----------------------------------------------------------------------------
SELECT private.open_for_reading('skills', 'true');
-- Evidence and the words of a manager are for the person, their department managers and the Founder and Admins.
SELECT private.open_for_reading('person_skills', 'profile_id = (SELECT public.current_profile_id()) OR (SELECT public.is_admin_or_founder()) OR profile_id IN (SELECT private.people_i_manage())');
SELECT private.open_for_reading('certificates', 'profile_id = (SELECT public.current_profile_id()) OR (SELECT public.is_admin_or_founder()) OR profile_id IN (SELECT private.people_i_manage())', false);
-- Departments and projects are visible to everybody (029), and so is what they need. Who falls short of it is only for the team, see skillService.js.
SELECT private.open_for_reading('skill_needs', 'true', false);

-- Everybody in the workspace sees who can do what: the skill, its level and since when a manager confirms it. Nothing else.
CREATE OR REPLACE FUNCTION public.get_skill_levels()
RETURNS TABLE (profile_id UUID, skill_id UUID, level SMALLINT, verified_at TIMESTAMPTZ)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT s.profile_id, s.skill_id, COALESCE(s.manager_level, s.self_level), s.verified_at
  FROM public.person_skills s JOIN public.profiles p ON p.id = s.profile_id
  WHERE p.is_active AND public.current_profile_id() IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.get_skill_levels() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_skill_levels() TO authenticated;

CREATE OR REPLACE FUNCTION private.my_learning_paths()
RETURNS SETOF UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT p.id FROM public.learning_paths p
  WHERE p.is_shared OR p.owner_id = public.current_profile_id() OR public.is_admin_or_founder()
    OR EXISTS (SELECT 1 FROM public.learning_assignments a WHERE a.path_id = p.id AND (a.profile_id = public.current_profile_id() OR a.profile_id IN (SELECT private.people_i_manage())));
$$;
REVOKE ALL ON FUNCTION private.my_learning_paths() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.my_learning_paths() TO authenticated;

SELECT private.open_for_reading('learning_paths', 'id IN (SELECT private.my_learning_paths())', false);
SELECT private.open_for_reading('learning_steps', 'path_id IN (SELECT private.my_learning_paths())', false);
SELECT private.open_for_reading('learning_assignments', 'profile_id = (SELECT public.current_profile_id()) OR (SELECT public.is_admin_or_founder()) OR profile_id IN (SELECT private.people_i_manage())');
SELECT private.open_for_reading('learning_records', 'assignment_id IN (SELECT a.id FROM public.learning_assignments a)', false);

-- -----------------------------------------------------------------------------
-- Files of certificates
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
  ELSIF p_type = 'client_item' THEN RETURN EXISTS (SELECT 1 FROM public.client_items WHERE id = p_id);
  ELSIF p_type = 'certificate' THEN RETURN EXISTS (SELECT 1 FROM public.certificates WHERE id = p_id);
  ELSIF p_type = 'journey_item' THEN RETURN EXISTS (
    SELECT 1 FROM public.journey_items i JOIN public.journeys j ON j.id = i.journey_id
    WHERE i.id = p_id AND (public.is_admin_or_founder() OR j.profile_id = public.current_profile_id()));
  END IF;
  RETURN false;
END;
$$;
DROP TRIGGER IF EXISTS trg_delete_certificate_files ON public.certificates;
CREATE TRIGGER trg_delete_certificate_files AFTER DELETE ON public.certificates FOR EACH ROW EXECUTE FUNCTION public.delete_files_of_record('certificate');

