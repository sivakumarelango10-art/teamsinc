-- Keep internal authorization helpers out of the exposed Data API schema.
CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated;
COMMENT ON SCHEMA private IS 'Internal workspace helper functions; keep this schema outside the Supabase Data API exposed schemas.';

CREATE OR REPLACE FUNCTION private.can_access_project(p_project_id UUID)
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

REVOKE ALL ON FUNCTION private.can_access_project(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_access_project(UUID) TO authenticated;

DROP POLICY IF EXISTS projects_select_accessible ON public.projects;
CREATE POLICY projects_select_accessible ON public.projects
  FOR SELECT TO authenticated USING (private.can_access_project(id));

DROP POLICY IF EXISTS project_members_select_accessible ON public.project_members;
CREATE POLICY project_members_select_accessible ON public.project_members
  FOR SELECT TO authenticated USING (private.can_access_project(project_id));

DROP POLICY IF EXISTS project_milestones_select_accessible ON public.project_milestones;
CREATE POLICY project_milestones_select_accessible ON public.project_milestones
  FOR SELECT TO authenticated USING (private.can_access_project(project_id));

DROP POLICY IF EXISTS tasks_project_members_select ON public.tasks;
CREATE POLICY tasks_project_members_select ON public.tasks
  FOR SELECT TO authenticated
  USING (project_id IS NOT NULL AND private.can_access_project(project_id));

DROP FUNCTION public.can_access_project(UUID);

-- Role helpers are used by authenticated RLS policies; anonymous callers do not need them.
REVOKE ALL ON FUNCTION public.current_profile_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_admin_or_founder() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_founder() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_founding_advisor() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_leadership() FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.current_profile_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin_or_founder() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_founder() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_founding_advisor() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_leadership() TO authenticated;

-- These functions are trigger-only. They must not be directly callable over the Data API.
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_profile_immutable_fields() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_direct_message_inserted() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_task_update_permissions() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_updated_at() FROM PUBLIC, anon, authenticated;

-- Pin search_path on existing public security-definer helpers without changing their logic.
ALTER FUNCTION public.current_user_role() SET search_path = public;
ALTER FUNCTION public.is_admin_or_founder() SET search_path = public;
ALTER FUNCTION public.is_founder() SET search_path = public;
ALTER FUNCTION public.is_founding_advisor() SET search_path = public;
ALTER FUNCTION public.is_leadership() SET search_path = public;
ALTER FUNCTION public.handle_updated_at() SET search_path = public;
