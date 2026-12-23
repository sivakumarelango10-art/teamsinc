-- Extended profiles: bio, phone, social links, resume and personal media, each with its own
-- visibility. public.profiles is readable by every signed-in user, so private fields live here and
-- other people only ever receive them through get_profile(), which applies the owner's choices.

CREATE TABLE IF NOT EXISTS public.profile_details (
  profile_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  bio TEXT NOT NULL DEFAULT '' CHECK (char_length(bio) <= 300),
  phone TEXT CHECK (phone ~ '^\+?[0-9][0-9 ()-]{6,19}$'),
  -- Account names, not links, so a profile can never carry a javascript: or phishing address.
  instagram TEXT CHECK (instagram ~ '^[A-Za-z0-9._]{1,30}$'),
  github TEXT CHECK (github ~ '^[A-Za-z0-9-]{1,39}$'),
  linkedin TEXT CHECK (linkedin ~ '^[A-Za-z0-9_-]{3,100}$'),
  resume_path TEXT CHECK (resume_path LIKE profile_id::text || '/resume/%'),
  resume_name TEXT CHECK (char_length(resume_name) <= 200),
  phone_visibility TEXT NOT NULL DEFAULT 'LEADERSHIP' CHECK (phone_visibility IN ('EVERYONE', 'LEADERSHIP', 'ONLY_ME')),
  links_visibility TEXT NOT NULL DEFAULT 'EVERYONE' CHECK (links_visibility IN ('EVERYONE', 'LEADERSHIP', 'ONLY_ME')),
  resume_visibility TEXT NOT NULL DEFAULT 'LEADERSHIP' CHECK (resume_visibility IN ('EVERYONE', 'LEADERSHIP', 'ONLY_ME')),
  media_visibility TEXT NOT NULL DEFAULT 'EVERYONE' CHECK (media_visibility IN ('EVERYONE', 'LEADERSHIP', 'ONLY_ME')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.profile_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  path TEXT NOT NULL UNIQUE CHECK (path LIKE profile_id::text || '/media/%'),
  media_type TEXT NOT NULL CHECK (media_type IN ('image', 'video')),
  caption TEXT NOT NULL DEFAULT '' CHECK (char_length(caption) <= 200),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_profile_media_profile ON public.profile_media(profile_id, created_at DESC);

ALTER TABLE public.profile_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profile_media ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.profile_details, public.profile_media FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.profile_details TO authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.profile_media TO authenticated;

DROP POLICY IF EXISTS profile_details_own ON public.profile_details;
CREATE POLICY profile_details_own ON public.profile_details FOR ALL TO authenticated
  USING (profile_id = (SELECT public.current_profile_id()))
  WITH CHECK (profile_id = (SELECT public.current_profile_id()));
DROP POLICY IF EXISTS profile_media_own ON public.profile_media;
CREATE POLICY profile_media_own ON public.profile_media FOR ALL TO authenticated
  USING (profile_id = (SELECT public.current_profile_id()))
  WITH CHECK (profile_id = (SELECT public.current_profile_id()));

CREATE OR REPLACE FUNCTION private.can_view_profile_field(p_owner UUID, p_visibility TEXT)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(public.current_profile_id() = p_owner
    OR (p_visibility = 'EVERYONE' AND public.current_profile_id() IS NOT NULL)
    OR (p_visibility = 'LEADERSHIP' AND public.is_leadership()), false);
$$;
REVOKE ALL ON FUNCTION private.can_view_profile_field(UUID, TEXT) FROM PUBLIC, anon, authenticated;

-- Hidden fields come back as null; the viewer is not told that a value exists.
CREATE OR REPLACE FUNCTION public.get_profile(p_profile_id UUID)
RETURNS JSONB
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'id', p.id, 'full_name', p.full_name, 'email', p.email, 'role', p.role, 'avatar_url', p.avatar_url,
    'is_active', p.is_active, 'created_at', p.created_at, 'last_seen_at', p.last_seen_at,
    'bio', COALESCE(d.bio, ''),
    'phone', CASE WHEN private.can_view_profile_field(p.id, d.phone_visibility) THEN d.phone END,
    'instagram', CASE WHEN see.links THEN d.instagram END,
    'github', CASE WHEN see.links THEN d.github END,
    'linkedin', CASE WHEN see.links THEN d.linkedin END,
    'resume', CASE WHEN d.resume_path IS NOT NULL AND private.can_view_profile_field(p.id, d.resume_visibility)
      THEN jsonb_build_object('path', d.resume_path, 'name', d.resume_name) END,
    'media', CASE WHEN private.can_view_profile_field(p.id, COALESCE(d.media_visibility, 'EVERYONE')) THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', m.id, 'path', m.path, 'media_type', m.media_type,
                                          'caption', m.caption, 'created_at', m.created_at) ORDER BY m.created_at DESC)
      FROM public.profile_media m WHERE m.profile_id = p.id), '[]'::jsonb) ELSE '[]'::jsonb END,
    'visibility', CASE WHEN p.id = public.current_profile_id() THEN jsonb_build_object(
      'phone', COALESCE(d.phone_visibility, 'LEADERSHIP'), 'links', COALESCE(d.links_visibility, 'EVERYONE'),
      'resume', COALESCE(d.resume_visibility, 'LEADERSHIP'), 'media', COALESCE(d.media_visibility, 'EVERYONE')) END
  )
  FROM public.profiles p
  LEFT JOIN public.profile_details d ON d.profile_id = p.id
  CROSS JOIN LATERAL (SELECT private.can_view_profile_field(p.id, d.links_visibility) AS links) see
  WHERE p.id = p_profile_id AND public.current_profile_id() IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.get_profile(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_profile(UUID) TO authenticated;

-- -----------------------------------------------------------------------------
-- Files: private bucket, <profile id>/media/... and <profile id>/resume/...
-- -----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('profile-media', 'profile-media', false, 26214400, ARRAY[
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm', 'video/quicktime',
  'application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

-- The same choices that filter get_profile() decide who can open the file itself.
CREATE OR REPLACE FUNCTION private.can_view_profile_file(p_name TEXT)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT split_part(p_name, '/', 1) = public.current_profile_id()::text
    OR EXISTS (SELECT 1 FROM public.profile_details d
               WHERE d.resume_path = p_name AND private.can_view_profile_field(d.profile_id, d.resume_visibility))
    OR EXISTS (SELECT 1 FROM public.profile_media m LEFT JOIN public.profile_details d ON d.profile_id = m.profile_id
               WHERE m.path = p_name AND private.can_view_profile_field(m.profile_id, COALESCE(d.media_visibility, 'EVERYONE')));
$$;
REVOKE ALL ON FUNCTION private.can_view_profile_file(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_view_profile_file(TEXT) TO authenticated;

DROP POLICY IF EXISTS "Profile files follow the owner's visibility" ON storage.objects;
CREATE POLICY "Profile files follow the owner's visibility" ON storage.objects
  FOR SELECT TO authenticated USING (bucket_id = 'profile-media' AND private.can_view_profile_file(name));
DROP POLICY IF EXISTS "People add files to their own profile" ON storage.objects;
CREATE POLICY "People add files to their own profile" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'profile-media' AND split_part(name, '/', 1) = (SELECT public.current_profile_id())::text);
DROP POLICY IF EXISTS "People delete files from their own profile" ON storage.objects;
CREATE POLICY "People delete files from their own profile" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'profile-media' AND split_part(name, '/', 1) = (SELECT public.current_profile_id())::text);

COMMENT ON TABLE public.profile_details IS 'Optional profile fields. Readable by the owner only; everyone else goes through get_profile().';
