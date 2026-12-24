-- Goals (objectives), their key results and check-ins. Progress is never stored as a claim: the server works it out from
-- the values, steps, tasks or project behind each key result (server/utils/goalProgress.js).
SET LOCAL lock_timeout = '10s';

CREATE TABLE IF NOT EXISTS public.goals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id UUID REFERENCES public.goals(id) ON DELETE SET NULL,
  level TEXT NOT NULL CHECK (level IN ('ORGANIZATION', 'DEPARTMENT', 'TEAM', 'INDIVIDUAL')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 3 AND 200),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 4000),
  owner_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  project_id UUID REFERENCES public.projects(id) ON DELETE SET NULL,
  starts_on DATE NOT NULL,
  target_on DATE NOT NULL,
  priority TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'URGENT')),
  -- CLOSED: the time is over and not everything was reached.
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'COMPLETED', 'CLOSED', 'CANCELLED')),
  visibility TEXT NOT NULL DEFAULT 'WORKSPACE' CHECK (visibility IN ('WORKSPACE', 'DEPARTMENT', 'PRIVATE')),
  final_progress SMALLINT CHECK (final_progress BETWEEN 0 AND 100),
  closed_at TIMESTAMPTZ,
  deadline_reminded_at TIMESTAMPTZ,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (target_on >= starts_on),
  CHECK (parent_id IS DISTINCT FROM id),
  CHECK ((status = 'ACTIVE') = (closed_at IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_goals_open ON public.goals(target_on) WHERE status = 'ACTIVE';
CREATE INDEX IF NOT EXISTS idx_goals_owner ON public.goals(owner_id);
CREATE INDEX IF NOT EXISTS idx_goals_parent ON public.goals(parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_goals_department ON public.goals(department_id) WHERE department_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_goals_project ON public.goals(project_id) WHERE project_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.key_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  goal_id UUID NOT NULL REFERENCES public.goals(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 200),
  kind TEXT NOT NULL CHECK (kind IN ('NUMERIC', 'PERCENT', 'STEPS', 'DONE', 'MANUAL', 'TASKS', 'PROJECT')),
  start_value NUMERIC(14, 2) NOT NULL DEFAULT 0,
  target_value NUMERIC(14, 2) NOT NULL DEFAULT 100,
  current_value NUMERIC(14, 2) NOT NULL DEFAULT 0,
  unit TEXT NOT NULL DEFAULT '' CHECK (length(unit) <= 20),
  steps JSONB NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(steps) = 'array'),
  project_id UUID REFERENCES public.projects(id) ON DELETE SET NULL,
  weight SMALLINT NOT NULL DEFAULT 1 CHECK (weight BETWEEN 1 AND 10),
  sort_order SMALLINT NOT NULL DEFAULT 0,
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (kind <> 'NUMERIC' OR start_value <> target_value)
);
CREATE INDEX IF NOT EXISTS idx_key_results_goal ON public.key_results(goal_id);
CREATE INDEX IF NOT EXISTS idx_key_results_project ON public.key_results(project_id) WHERE project_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.key_result_tasks (
  key_result_id UUID NOT NULL REFERENCES public.key_results(id) ON DELETE CASCADE,
  task_id UUID NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
  PRIMARY KEY (key_result_id, task_id)
);
CREATE INDEX IF NOT EXISTS idx_key_result_tasks_task ON public.key_result_tasks(task_id);

-- Every change of a value, with what it was before. Rows are only added.
CREATE TABLE IF NOT EXISTS public.key_result_updates (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  key_result_id UUID NOT NULL REFERENCES public.key_results(id) ON DELETE CASCADE,
  goal_id UUID NOT NULL REFERENCES public.goals(id) ON DELETE CASCADE,
  before_text TEXT NOT NULL,
  after_text TEXT NOT NULL,
  goal_progress SMALLINT NOT NULL CHECK (goal_progress BETWEEN 0 AND 100),
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 1000),
  author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_key_result_updates_goal ON public.key_result_updates(goal_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_key_result_updates_result ON public.key_result_updates(key_result_id);

CREATE TABLE IF NOT EXISTS public.goal_checkins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  goal_id UUID NOT NULL REFERENCES public.goals(id) ON DELETE CASCADE,
  author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  progress SMALLINT NOT NULL CHECK (progress BETWEEN 0 AND 100),
  confidence TEXT NOT NULL CHECK (confidence IN ('HIGH', 'MEDIUM', 'LOW')),
  achievements TEXT NOT NULL DEFAULT '' CHECK (length(achievements) <= 2000),
  blockers TEXT NOT NULL DEFAULT '' CHECK (length(blockers) <= 2000),
  risks TEXT NOT NULL DEFAULT '' CHECK (length(risks) <= 2000),
  next_steps TEXT NOT NULL DEFAULT '' CHECK (length(next_steps) <= 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_goal_checkins_goal ON public.goal_checkins(goal_id, created_at DESC);

-- The goals the signed-in person may read. A private goal is for its owner, its author, the Founder and the manager of the owner.
CREATE OR REPLACE FUNCTION private.my_goals()
RETURNS SETOF UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT g.id FROM public.goals g, (SELECT public.current_profile_id() AS id, public.is_founder() AS founder, public.is_admin_or_founder() OR public.is_founding_advisor() AS leads) me
  WHERE me.id IS NOT NULL AND (
    g.visibility = 'WORKSPACE' OR me.founder OR g.owner_id = me.id OR g.created_by = me.id
    OR g.owner_id IN (SELECT private.people_i_manage())
    OR (g.visibility = 'DEPARTMENT' AND (me.leads
      OR g.department_id IN (SELECT m.department_id FROM public.department_members m WHERE m.user_id = me.id)
      OR g.department_id IN (SELECT d.id FROM public.departments d WHERE d.manager_id = me.id)))
  );
$$;
REVOKE ALL ON FUNCTION private.my_goals() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.my_goals() TO authenticated;

SELECT private.open_for_reading('goals', 'id IN (SELECT private.my_goals())');
SELECT private.open_for_reading('key_results', 'goal_id IN (SELECT private.my_goals())');
SELECT private.open_for_reading('key_result_updates', 'goal_id IN (SELECT private.my_goals())', false);
SELECT private.open_for_reading('goal_checkins', 'goal_id IN (SELECT private.my_goals())');
SELECT private.open_for_reading('key_result_tasks', 'key_result_id IN (SELECT r.id FROM public.key_results r)', false);
