-- Personal settings that follow people to every device. The first one is the colour theme.

CREATE TABLE IF NOT EXISTS public.user_settings (
  profile_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  theme TEXT NOT NULL DEFAULT 'default' CHECK (theme IN ('default', 'dark', 'light')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.user_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.user_settings TO authenticated;
GRANT INSERT (profile_id, theme, updated_at), UPDATE (profile_id, theme, updated_at) ON TABLE public.user_settings TO authenticated;

DROP POLICY IF EXISTS user_settings_select ON public.user_settings;
CREATE POLICY user_settings_select ON public.user_settings
  FOR SELECT TO authenticated USING (profile_id = (SELECT public.current_profile_id()));
DROP POLICY IF EXISTS user_settings_insert ON public.user_settings;
CREATE POLICY user_settings_insert ON public.user_settings
  FOR INSERT TO authenticated WITH CHECK (profile_id = (SELECT public.current_profile_id()));
DROP POLICY IF EXISTS user_settings_update ON public.user_settings;
CREATE POLICY user_settings_update ON public.user_settings
  FOR UPDATE TO authenticated
  USING (profile_id = (SELECT public.current_profile_id()))
  WITH CHECK (profile_id = (SELECT public.current_profile_id()));

COMMENT ON TABLE public.user_settings IS 'Personal settings, visible to and changed by their owner only.';
