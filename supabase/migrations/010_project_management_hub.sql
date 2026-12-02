-- Project Management Hub: projects, memberships, milestones, and task linkage.
-- Apply after 009_harden_auth_identity_and_roles.sql.

CREATE TABLE IF NOT EXISTS public.projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 120),
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'PLANNING'
    CHECK (status IN ('PLANNING', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'CANCELLED')),
  priority TEXT NOT NULL DEFAULT 'MEDIUM'
    CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'URGENT')),
  start_date DATE,
  due_date DATE,
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT projects_due_date_after_start CHECK (
    start_date IS NULL OR due_date IS NULL OR due_date >= start_date
  )
);

CREATE TABLE IF NOT EXISTS public.project_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  member_role TEXT NOT NULL DEFAULT 'CONTRIBUTOR'
    CHECK (member_role IN ('MANAGER', 'CONTRIBUTOR')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT project_members_project_user_unique UNIQUE (project_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.project_milestones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 2 AND 140),
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'IN_PROGRESS', 'COMPLETED')),
  due_date DATE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS project_id UUID REFERENCES public.projects(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_projects_status ON public.projects(status);
CREATE INDEX IF NOT EXISTS idx_projects_owner ON public.projects(owner_id);
CREATE INDEX IF NOT EXISTS idx_projects_department ON public.projects(department_id);
CREATE INDEX IF NOT EXISTS idx_project_members_project ON public.project_members(project_id);
CREATE INDEX IF NOT EXISTS idx_project_members_user ON public.project_members(user_id);
CREATE INDEX IF NOT EXISTS idx_project_milestones_project_due ON public.project_milestones(project_id, due_date);
CREATE INDEX IF NOT EXISTS idx_tasks_project ON public.tasks(project_id);

DROP TRIGGER IF EXISTS trg_projects_updated_at ON public.projects;
CREATE TRIGGER trg_projects_updated_at
BEFORE UPDATE ON public.projects
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

DROP TRIGGER IF EXISTS trg_project_milestones_updated_at ON public.project_milestones;
CREATE TRIGGER trg_project_milestones_updated_at
BEFORE UPDATE ON public.project_milestones
FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

CREATE OR REPLACE FUNCTION public.can_access_project(p_project_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT p_project_id IS NOT NULL AND (
    public.is_admin_or_founder()
    OR public.is_founding_advisor()
    OR EXISTS (
      SELECT 1 FROM public.projects p
      WHERE p.id = p_project_id AND p.owner_id = public.current_profile_id()
    )
    OR EXISTS (
      SELECT 1 FROM public.project_members pm
      WHERE pm.project_id = p_project_id AND pm.user_id = public.current_profile_id()
    )
    OR EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.project_id = p_project_id AND t.assigned_to = public.current_profile_id()
    )
  );
$$;

REVOKE ALL ON FUNCTION public.can_access_project(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_project(UUID) TO authenticated;

ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_milestones ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS projects_select_accessible ON public.projects;
CREATE POLICY projects_select_accessible ON public.projects
  FOR SELECT TO authenticated
  USING (public.can_access_project(id));

DROP POLICY IF EXISTS projects_insert_leadership ON public.projects;
CREATE POLICY projects_insert_leadership ON public.projects
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin_or_founder()
    AND owner_id = public.current_profile_id()
  );

DROP POLICY IF EXISTS projects_update_leadership ON public.projects;
CREATE POLICY projects_update_leadership ON public.projects
  FOR UPDATE TO authenticated
  USING (public.is_admin_or_founder())
  WITH CHECK (public.is_admin_or_founder());

DROP POLICY IF EXISTS projects_delete_leadership ON public.projects;
CREATE POLICY projects_delete_leadership ON public.projects
  FOR DELETE TO authenticated
  USING (public.is_admin_or_founder());

DROP POLICY IF EXISTS project_members_select_accessible ON public.project_members;
CREATE POLICY project_members_select_accessible ON public.project_members
  FOR SELECT TO authenticated
  USING (public.can_access_project(project_id));

DROP POLICY IF EXISTS project_members_insert_leadership ON public.project_members;
CREATE POLICY project_members_insert_leadership ON public.project_members
  FOR INSERT TO authenticated
  WITH CHECK (public.is_admin_or_founder());

DROP POLICY IF EXISTS project_members_update_leadership ON public.project_members;
CREATE POLICY project_members_update_leadership ON public.project_members
  FOR UPDATE TO authenticated
  USING (public.is_admin_or_founder())
  WITH CHECK (public.is_admin_or_founder());

DROP POLICY IF EXISTS project_members_delete_leadership ON public.project_members;
CREATE POLICY project_members_delete_leadership ON public.project_members
  FOR DELETE TO authenticated
  USING (public.is_admin_or_founder());

DROP POLICY IF EXISTS project_milestones_select_accessible ON public.project_milestones;
CREATE POLICY project_milestones_select_accessible ON public.project_milestones
  FOR SELECT TO authenticated
  USING (public.can_access_project(project_id));

DROP POLICY IF EXISTS project_milestones_insert_leadership ON public.project_milestones;
CREATE POLICY project_milestones_insert_leadership ON public.project_milestones
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_admin_or_founder()
    AND created_by = public.current_profile_id()
  );

DROP POLICY IF EXISTS project_milestones_update_leadership ON public.project_milestones;
CREATE POLICY project_milestones_update_leadership ON public.project_milestones
  FOR UPDATE TO authenticated
  USING (public.is_admin_or_founder())
  WITH CHECK (public.is_admin_or_founder());

DROP POLICY IF EXISTS project_milestones_delete_leadership ON public.project_milestones;
CREATE POLICY project_milestones_delete_leadership ON public.project_milestones
  FOR DELETE TO authenticated
  USING (public.is_admin_or_founder());

-- Project members may see all work items in their project, while existing task
-- write permissions remain intact: only assigned users can change their status.
DROP POLICY IF EXISTS tasks_project_members_select ON public.tasks;
CREATE POLICY tasks_project_members_select ON public.tasks
  FOR SELECT TO authenticated
  USING (project_id IS NOT NULL AND public.can_access_project(project_id));

-- Keep a non-leader from moving an existing task into or out of a project.
CREATE OR REPLACE FUNCTION public.enforce_task_update_permissions()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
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

DROP TRIGGER IF EXISTS trg_enforce_task_update_permissions ON public.tasks;
CREATE TRIGGER trg_enforce_task_update_permissions
BEFORE UPDATE ON public.tasks
FOR EACH ROW EXECUTE FUNCTION public.enforce_task_update_permissions();

GRANT SELECT, INSERT, UPDATE, DELETE ON public.projects TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.project_members TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.project_milestones TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.tasks TO authenticated;

COMMENT ON TABLE public.projects IS 'Workspace project portfolio; visibility is limited to leadership, advisors, owners, assigned members, and task assignees.';
COMMENT ON TABLE public.project_members IS 'Project membership roster. Membership changes are restricted to workspace leadership.';
COMMENT ON TABLE public.project_milestones IS 'Project milestone plan and delivery checkpoints.';
COMMENT ON COLUMN public.tasks.project_id IS 'Optional parent project for this task; existing tasks remain valid when null.';