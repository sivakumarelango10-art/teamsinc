-- Project showcase: posts by the project team that everyone in the workspace can see. Tasks,
-- milestones and the chat stay private (029). Requires 024, 028 and 029.

CREATE TABLE IF NOT EXISTS public.project_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  kind TEXT NOT NULL DEFAULT 'UPDATE' CHECK (kind IN ('UPDATE', 'FEATURE', 'MILESTONE', 'DEMO', 'ANNOUNCEMENT')),
  title TEXT NOT NULL CHECK (char_length(btrim(title)) BETWEEN 2 AND 140),
  body TEXT NOT NULL DEFAULT '' CHECK (char_length(body) <= 4000),
  links TEXT[] NOT NULL DEFAULT '{}',
  media TEXT[] NOT NULL DEFAULT '{}', -- names in the project-showcase bucket, in the order shown
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_project_posts_project ON public.project_posts(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_project_posts_author ON public.project_posts(author_id);
CREATE INDEX IF NOT EXISTS idx_project_posts_media ON public.project_posts USING gin (media);

-- -----------------------------------------------------------------------------
-- 1. Who may do what
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.can_post_to_project(p_project_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT public.is_admin_or_founder()
    OR EXISTS (SELECT 1 FROM public.projects p WHERE p.id = p_project_id AND p.owner_id = public.current_profile_id())
    OR EXISTS (SELECT 1 FROM public.project_members m WHERE m.project_id = p_project_id AND m.user_id = public.current_profile_id());
$$;

ALTER TABLE public.project_posts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.project_posts FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON TABLE public.project_posts TO authenticated;
GRANT INSERT (project_id, author_id, kind, title, body, links, media) ON TABLE public.project_posts TO authenticated;
GRANT UPDATE (kind, title, body, links, media) ON TABLE public.project_posts TO authenticated;

DROP POLICY IF EXISTS project_posts_select ON public.project_posts;
CREATE POLICY project_posts_select ON public.project_posts
  FOR SELECT TO authenticated USING ((SELECT public.current_profile_id()) IS NOT NULL);
DROP POLICY IF EXISTS project_posts_insert ON public.project_posts;
CREATE POLICY project_posts_insert ON public.project_posts
  FOR INSERT TO authenticated
  WITH CHECK (author_id = (SELECT public.current_profile_id()) AND private.can_post_to_project(project_id));
DROP POLICY IF EXISTS project_posts_update ON public.project_posts;
CREATE POLICY project_posts_update ON public.project_posts
  FOR UPDATE TO authenticated
  USING (author_id = (SELECT public.current_profile_id()) AND private.can_post_to_project(project_id))
  WITH CHECK (author_id = (SELECT public.current_profile_id()) AND private.can_post_to_project(project_id));
DROP POLICY IF EXISTS project_posts_delete ON public.project_posts;
CREATE POLICY project_posts_delete ON public.project_posts
  FOR DELETE TO authenticated
  USING (author_id = (SELECT public.current_profile_id()) OR public.is_admin_or_founder()
    OR EXISTS (SELECT 1 FROM public.projects p WHERE p.id = project_id AND p.owner_id = (SELECT public.current_profile_id())));

-- -----------------------------------------------------------------------------
-- 2. What a post may contain
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_project_post()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  added TEXT[] := NEW.media;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- The author's profile was deleted: only author_id changes.
    IF (NEW.kind, NEW.title, NEW.body, NEW.links, NEW.media) IS NOT DISTINCT FROM (OLD.kind, OLD.title, OLD.body, OLD.links, OLD.media) THEN
      RETURN NEW;
    END IF;
    NEW.updated_at := now();
    added := ARRAY(SELECT unnest(NEW.media) EXCEPT SELECT unnest(OLD.media));
  END IF;
  IF cardinality(NEW.links) > 5 THEN
    RAISE EXCEPTION 'Add at most 5 links.';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(NEW.links) link WHERE link IS NULL OR link !~ '^https://[^[:space:]]{3,}$' OR char_length(link) > 500) THEN
    RAISE EXCEPTION 'Links have to start with https://.';
  END IF;
  IF cardinality(NEW.media) > 10 THEN
    RAISE EXCEPTION 'Add at most 10 photos and videos.';
  END IF;
  -- Deleting a post deletes its files, so a post may only name files its author uploaded for it.
  IF EXISTS (
    SELECT 1 FROM unnest(added) file
    WHERE file IS NULL OR NOT starts_with(file, NEW.project_id::text || '/' || NEW.author_id::text || '/')
       OR NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'project-showcase' AND o.name = file)
  ) THEN
    RAISE EXCEPTION 'A photo or video was not uploaded for this post. Choose it again.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.project_posts p WHERE p.id <> NEW.id AND p.media && added) THEN
    RAISE EXCEPTION 'A photo or video already belongs to another post.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_check_project_post ON public.project_posts;
CREATE TRIGGER trg_check_project_post BEFORE INSERT OR UPDATE ON public.project_posts
FOR EACH ROW EXECUTE FUNCTION public.check_project_post();

-- Files taken out of a post, and all files of a deleted post or project (see 024).
CREATE OR REPLACE FUNCTION public.queue_project_post_files()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  remaining TEXT[] := '{}';
BEGIN
  IF TG_OP = 'UPDATE' THEN
    remaining := NEW.media;
  END IF;
  PERFORM private.queue_file_deletion('project-showcase', file, split_part(file, '/', 2)::uuid)
  FROM unnest(OLD.media) file WHERE file <> ALL (remaining);
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_queue_project_post_files ON public.project_posts;
CREATE TRIGGER trg_queue_project_post_files AFTER DELETE OR UPDATE OF media ON public.project_posts
FOR EACH ROW EXECUTE FUNCTION public.queue_project_post_files();

-- -----------------------------------------------------------------------------
-- 3. Files: private bucket, <project id>/<profile id>/<file>
-- -----------------------------------------------------------------------------
-- No SVG: it can carry scripts.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('project-showcase', 'project-showcase', false, 52428800, ARRAY[
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/webm', 'video/quicktime'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE OR REPLACE FUNCTION private.is_showcase_file_published(p_name TEXT)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$ SELECT EXISTS (SELECT 1 FROM public.project_posts p WHERE p.media @> ARRAY[p_name]) $$;

CREATE OR REPLACE FUNCTION private.can_add_showcase_file(p_name TEXT)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT split_part(p_name, '/', 2) = public.current_profile_id()::text
    AND EXISTS (SELECT 1 FROM public.projects p WHERE p.id::text = split_part(p_name, '/', 1) AND private.can_post_to_project(p.id));
$$;

DROP POLICY IF EXISTS "Published showcase files are visible to the workspace" ON storage.objects;
CREATE POLICY "Published showcase files are visible to the workspace" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'project-showcase' AND (SELECT public.current_profile_id()) IS NOT NULL
    AND (private.is_showcase_file_published(name) OR split_part(name, '/', 2) = (SELECT public.current_profile_id())::text));
DROP POLICY IF EXISTS "The project team adds showcase files" ON storage.objects;
CREATE POLICY "The project team adds showcase files" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'project-showcase' AND private.can_add_showcase_file(name));
-- An upload whose post was never saved. Published files go through the queue.
DROP POLICY IF EXISTS "People remove their unpublished showcase files" ON storage.objects;
CREATE POLICY "People remove their unpublished showcase files" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'project-showcase' AND split_part(name, '/', 2) = (SELECT public.current_profile_id())::text
    AND NOT private.is_showcase_file_published(name));

-- As in 028, plus the showcase files.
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
      WHEN 'project-showcase' THEN NOT EXISTS (SELECT 1 FROM public.project_posts p WHERE p.media @> ARRAY[o.name])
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

DO $$
DECLARE
  fn TEXT;
BEGIN
  FOREACH fn IN ARRAY ARRAY['private.can_post_to_project(UUID)', 'private.is_showcase_file_published(TEXT)', 'private.can_add_showcase_file(TEXT)'] LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION ' || fn || ' FROM PUBLIC, anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || fn || ' TO authenticated';
  END LOOP;
  REVOKE ALL ON FUNCTION public.check_project_post() FROM PUBLIC, anon, authenticated;
  REVOKE ALL ON FUNCTION public.queue_project_post_files() FROM PUBLIC, anon, authenticated;
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'project_posts') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.project_posts;
  END IF;
END;
$$;

COMMENT ON TABLE public.project_posts IS 'Project showcase. Written by the project team, readable by everyone in the workspace.';
