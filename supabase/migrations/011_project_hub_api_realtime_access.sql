-- Restrict Project Hub tables to authenticated workspace users and enable realtime updates.
REVOKE ALL ON TABLE public.projects FROM anon, PUBLIC;
REVOKE ALL ON TABLE public.project_members FROM anon, PUBLIC;
REVOKE ALL ON TABLE public.project_milestones FROM anon, PUBLIC;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.projects TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.project_members TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.project_milestones TO authenticated;

ALTER PUBLICATION supabase_realtime ADD TABLE public.projects;
ALTER PUBLICATION supabase_realtime ADD TABLE public.project_members;
ALTER PUBLICATION supabase_realtime ADD TABLE public.project_milestones;
