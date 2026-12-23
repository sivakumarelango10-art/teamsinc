-- Education and professional background on profiles, phone numbers in E.164 (+919876543210), and
-- no more personal photos and videos. Profile pictures and resumes stay.
-- Requires 022 and 024. Stops without changing anything if it would lose a photo or a phone number.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.profile_media) THEN
    RAISE EXCEPTION 'profile_media still holds photos or videos. Decide what happens to them first.';
  END IF;
  UPDATE public.profile_details SET phone = regexp_replace(phone, '[^+0-9]', '', 'g') WHERE phone LIKE '+%';
  IF EXISTS (SELECT 1 FROM public.profile_details WHERE phone !~ '^\+[1-9][0-9]{6,14}$') THEN
    RAISE EXCEPTION 'A saved phone number has no country code. Its owner has to correct it first.';
  END IF;
END;
$$;

ALTER TABLE public.profile_details
  DROP CONSTRAINT IF EXISTS profile_details_phone_check,
  ADD CONSTRAINT profile_details_phone_check CHECK (phone ~ '^\+[1-9][0-9]{6,14}$'),
  ADD COLUMN IF NOT EXISTS college TEXT CHECK (char_length(college) BETWEEN 1 AND 160),
  ADD COLUMN IF NOT EXISTS degree TEXT CHECK (char_length(degree) BETWEEN 1 AND 120),
  ADD COLUMN IF NOT EXISTS specialization TEXT CHECK (char_length(specialization) BETWEEN 1 AND 120),
  ADD COLUMN IF NOT EXISTS study_year SMALLINT CHECK (study_year BETWEEN 1 AND 8),
  ADD COLUMN IF NOT EXISTS graduation_year SMALLINT CHECK (graduation_year BETWEEN 1950 AND 2100),
  ADD COLUMN IF NOT EXISTS skills TEXT[] NOT NULL DEFAULT '{}'
    CHECK (cardinality(skills) <= 60 AND array_position(skills, NULL) IS NULL AND octet_length(skills::text) <= 6000),
  ADD COLUMN IF NOT EXISTS certifications TEXT[] NOT NULL DEFAULT '{}'
    CHECK (cardinality(certifications) <= 30 AND array_position(certifications, NULL) IS NULL AND octet_length(certifications::text) <= 9000),
  -- [{ kind: 'WORK' | 'INTERNSHIP', title, organization, period, description }]
  ADD COLUMN IF NOT EXISTS experience JSONB NOT NULL DEFAULT '[]',
  -- [{ title, description }]
  ADD COLUMN IF NOT EXISTS projects JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS background_visibility TEXT NOT NULL DEFAULT 'LEADERSHIP'
    CHECK (background_visibility IN ('EVERYONE', 'LEADERSHIP', 'ONLY_ME'));

-- People write their own row directly, and others' browsers show it: only lists of plain texts are accepted.
CREATE OR REPLACE FUNCTION private.is_text_entry_list(p_value JSONB)
RETURNS BOOLEAN
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $$
  SELECT CASE WHEN jsonb_typeof(p_value) <> 'array' THEN false ELSE
    jsonb_array_length(p_value) <= 30 AND octet_length(p_value::text) <= 40000
    AND NOT jsonb_path_exists(p_value, '$[*] ? (@.type() != "object")')
    AND NOT jsonb_path_exists(p_value, '$[*].* ? (@.type() != "string")') END;
$$;
REVOKE ALL ON FUNCTION private.is_text_entry_list(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_text_entry_list(JSONB) TO authenticated;
ALTER TABLE public.profile_details
  DROP CONSTRAINT IF EXISTS profile_details_experience_check,
  ADD CONSTRAINT profile_details_experience_check CHECK (private.is_text_entry_list(experience)),
  DROP CONSTRAINT IF EXISTS profile_details_projects_check,
  ADD CONSTRAINT profile_details_projects_check CHECK (private.is_text_entry_list(projects));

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
    'background', CASE WHEN d.profile_id IS NOT NULL AND private.can_view_profile_field(p.id, d.background_visibility)
      THEN jsonb_build_object(
        'college', d.college, 'degree', d.degree, 'specialization', d.specialization,
        'study_year', d.study_year, 'graduation_year', d.graduation_year, 'skills', d.skills,
        'certifications', d.certifications, 'experience', d.experience, 'projects', d.projects) END,
    'visibility', CASE WHEN p.id = public.current_profile_id() THEN jsonb_build_object(
      'phone', COALESCE(d.phone_visibility, 'LEADERSHIP'), 'links', COALESCE(d.links_visibility, 'EVERYONE'),
      'resume', COALESCE(d.resume_visibility, 'LEADERSHIP'), 'background', COALESCE(d.background_visibility, 'LEADERSHIP')) END
  )
  FROM public.profiles p
  LEFT JOIN public.profile_details d ON d.profile_id = p.id
  CROSS JOIN LATERAL (SELECT private.can_view_profile_field(p.id, d.links_visibility) AS links) see
  WHERE p.id = p_profile_id AND public.current_profile_id() IS NOT NULL;
$$;

-- -----------------------------------------------------------------------------
-- Photos and videos are gone; the bucket now holds resumes only.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.can_view_profile_file(p_name TEXT)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT split_part(p_name, '/', 1) = public.current_profile_id()::text
    OR EXISTS (SELECT 1 FROM public.profile_details d
               WHERE d.resume_path = p_name AND private.can_view_profile_field(d.profile_id, d.resume_visibility));
$$;

CREATE OR REPLACE FUNCTION public.check_unused_storage(p_queue BOOLEAN DEFAULT false)
RETURNS TABLE (file_count INTEGER, total_bytes BIGINT, empty_groups INTEGER)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  me UUID := public.current_profile_id();
BEGIN
  IF NOT public.is_founder() THEN
    RAISE EXCEPTION 'Only the Founder can check workspace storage.' USING ERRCODE = '42501';
  END IF;

  SELECT count(*)::int INTO empty_groups FROM public.chat_groups g
  WHERE NOT EXISTS (SELECT 1 FROM public.chat_group_members m WHERE m.group_id = g.id);
  IF p_queue THEN
    DELETE FROM public.chat_groups g
    WHERE NOT EXISTS (SELECT 1 FROM public.chat_group_members m WHERE m.group_id = g.id);
  END IF;

  CREATE TEMP TABLE unused_files ON COMMIT DROP AS
  SELECT o.bucket_id AS bucket, o.name AS file, COALESCE((o.metadata->>'size')::bigint, 0) AS bytes
  FROM storage.objects o
  WHERE o.created_at < now() - interval '1 day'
    AND CASE o.bucket_id
      WHEN 'chat-attachments' THEN NOT EXISTS (
        SELECT 1 FROM (
          SELECT file_url AS link FROM public.messages UNION ALL SELECT file_url FROM public.direct_messages
          UNION ALL SELECT screenshot_url FROM public.bug_reports UNION ALL SELECT file_url FROM public.ticket_attachments
          UNION ALL SELECT attachments::text FROM public.meetings UNION ALL SELECT attachments::text FROM public.task_progress_reports
          UNION ALL SELECT avatar_url FROM public.profiles
        ) used WHERE position(o.name IN used.link) > 0)
      WHEN 'avatars' THEN NOT EXISTS (
        SELECT 1 FROM (SELECT avatar_url AS link FROM public.profiles UNION ALL SELECT avatar_url FROM public.chat_groups) used
        WHERE position(o.name IN used.link) > 0)
      WHEN 'profile-media' THEN NOT EXISTS (SELECT 1 FROM public.profile_details d WHERE d.resume_path = o.name)
      WHEN 'weekly-attendance-photos' THEN NOT EXISTS (SELECT 1 FROM public.meeting_attendance a WHERE a.photo_path = o.name)
      ELSE false
    END;

  IF p_queue THEN
    INSERT INTO private.storage_cleanup_queue (bucket_id, name, requested_by)
    SELECT bucket, file, me FROM unused_files
    ON CONFLICT ON CONSTRAINT storage_cleanup_queue_pkey DO UPDATE SET requested_by = EXCLUDED.requested_by;
  END IF;
  SELECT count(*)::int, COALESCE(sum(bytes), 0)::bigint INTO file_count, total_bytes FROM unused_files;
  DROP TABLE unused_files;
  RETURN NEXT;
END;
$$;

DROP TABLE public.profile_media;
ALTER TABLE public.profile_details DROP COLUMN IF EXISTS media_visibility;
UPDATE storage.buckets
SET file_size_limit = 10485760, allowed_mime_types = ARRAY[
  'application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']
WHERE id = 'profile-media';
