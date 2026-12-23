-- A project can belong to several departments, and is saved with its departments and team at once.
-- People were never limited to one project: project_members holds one row per person and project.
-- Requires 010-012.

CREATE TABLE IF NOT EXISTS public.project_departments (
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  department_id UUID NOT NULL REFERENCES public.departments(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, department_id)
);
CREATE INDEX IF NOT EXISTS idx_project_departments_department ON public.project_departments(department_id);

ALTER TABLE public.project_departments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.project_departments FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.project_departments TO authenticated;

DROP POLICY IF EXISTS project_departments_select_accessible ON public.project_departments;
CREATE POLICY project_departments_select_accessible ON public.project_departments
  FOR SELECT TO authenticated USING (private.can_access_project(project_id));
DROP POLICY IF EXISTS project_departments_insert_leadership ON public.project_departments;
CREATE POLICY project_departments_insert_leadership ON public.project_departments
  FOR INSERT TO authenticated WITH CHECK (public.is_admin_or_founder());
DROP POLICY IF EXISTS project_departments_delete_leadership ON public.project_departments;
CREATE POLICY project_departments_delete_leadership ON public.project_departments
  FOR DELETE TO authenticated USING (public.is_admin_or_founder());

-- The single department moves to the new table, so there is one place that says where a project belongs.
INSERT INTO public.project_departments (project_id, department_id)
SELECT id, department_id FROM public.projects WHERE department_id IS NOT NULL
ON CONFLICT DO NOTHING;
ALTER TABLE public.projects DROP COLUMN IF EXISTS department_id;

-- Runs with the caller's own rights: the row policies above and in 010 still decide.
-- Without p_project_id it creates a project owned by the caller. p_member_ids are added to the
-- team, nobody is taken out; p_department_ids replace the departments.
CREATE OR REPLACE FUNCTION public.save_project(p_project_id UUID, p_project JSONB, p_department_ids UUID[], p_member_ids UUID[] DEFAULT '{}')
RETURNS UUID
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp
AS $$
DECLARE
  saved UUID;
  given public.projects := jsonb_populate_record(NULL::public.projects, p_project);
BEGIN
  IF NOT public.is_admin_or_founder() THEN
    RAISE EXCEPTION 'Only the Founder and Admins can manage projects.' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_member_ids) AS wanted(id)
             WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = wanted.id AND p.is_active)) THEN
    RAISE EXCEPTION 'Someone you chose no longer has an active account. Reload the page and choose again.';
  END IF;

  IF p_project_id IS NULL THEN
    INSERT INTO public.projects (name, description, status, priority, start_date, due_date, owner_id)
    VALUES (given.name, COALESCE(given.description, ''), COALESCE(given.status, 'PLANNING'), COALESCE(given.priority, 'MEDIUM'),
            given.start_date, given.due_date, public.current_profile_id())
    RETURNING id INTO saved;
  ELSE
    UPDATE public.projects
    SET name = given.name, description = COALESCE(given.description, ''), status = given.status, priority = given.priority,
        start_date = given.start_date, due_date = given.due_date
    WHERE id = p_project_id RETURNING id INTO saved;
    IF saved IS NULL THEN
      RAISE EXCEPTION 'This project no longer exists.';
    END IF;
  END IF;

  DELETE FROM public.project_departments WHERE project_id = saved AND department_id <> ALL (p_department_ids);
  INSERT INTO public.project_departments (project_id, department_id)
  SELECT DISTINCT saved, d FROM unnest(p_department_ids) AS d ON CONFLICT DO NOTHING;
  INSERT INTO public.project_members (project_id, user_id)
  SELECT DISTINCT saved, m FROM unnest(p_member_ids) AS m WHERE m <> public.current_profile_id()
  ON CONFLICT (project_id, user_id) DO NOTHING;
  RETURN saved;
END;
$$;
REVOKE ALL ON FUNCTION public.save_project(UUID, JSONB, UUID[], UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_project(UUID, JSONB, UUID[], UUID[]) TO authenticated;

COMMENT ON TABLE public.project_departments IS 'The departments a project belongs to. Managed by the Founder and Admins.';
