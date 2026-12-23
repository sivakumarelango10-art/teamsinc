-- Deleting a record also deletes its file.
--
-- Files can only be removed through the Storage API, so SQL cannot do it alone. Triggers put the
-- file of a deleted record in a queue together with the person who deleted the record. That
-- person's app then removes the file; a queued file stays queued until it is really gone, so an
-- interrupted cleanup continues the next time the app opens. Deletions without a signed-in person
-- (server side) are finished by the Founder's app.
-- Requires 021, 022 and 023. Queues nothing by itself.

CREATE TABLE IF NOT EXISTS private.storage_cleanup_queue (
  bucket_id TEXT NOT NULL,
  name TEXT NOT NULL,
  requested_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  queued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (bucket_id, name)
);
CREATE INDEX IF NOT EXISTS idx_storage_cleanup_requested_by ON private.storage_cleanup_queue(requested_by);
REVOKE ALL ON TABLE private.storage_cleanup_queue FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.storage_path(p_url TEXT, p_bucket TEXT)
RETURNS TEXT
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog
AS $$ SELECT substring(p_url FROM '/storage/v1/object/(?:sign|public|authenticated)/' || p_bucket || '/([^?]+)') $$;

-- p_owner is the person whose record named the file. A record can name any address, so a file is
-- queued only if that same person uploaded it; otherwise deleting a forged record would delete, and
-- give access to, someone else's file.
CREATE OR REPLACE FUNCTION private.queue_file_deletion(p_bucket TEXT, p_name TEXT, p_owner UUID)
RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  INSERT INTO private.storage_cleanup_queue (bucket_id, name, requested_by)
  SELECT o.bucket_id, o.name, public.current_profile_id()
  FROM storage.objects o
  JOIN public.profiles p ON p.auth_user_id::text = o.owner_id
  WHERE o.bucket_id = p_bucket AND o.name = p_name AND p.id = p_owner
  ON CONFLICT (bucket_id, name) DO NOTHING;
$$;

CREATE OR REPLACE FUNCTION public.queue_message_file()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM private.queue_file_deletion('chat-attachments', private.storage_path(OLD.file_url, 'chat-attachments'), OLD.sender_id);
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_queue_message_file ON public.messages;
CREATE TRIGGER trg_queue_message_file AFTER DELETE ON public.messages
FOR EACH ROW WHEN (OLD.file_url IS NOT NULL) EXECUTE FUNCTION public.queue_message_file();
DROP TRIGGER IF EXISTS trg_queue_direct_message_file ON public.direct_messages;
CREATE TRIGGER trg_queue_direct_message_file AFTER DELETE ON public.direct_messages
FOR EACH ROW WHEN (OLD.file_url IS NOT NULL) EXECUTE FUNCTION public.queue_message_file();

CREATE OR REPLACE FUNCTION public.queue_bug_screenshot()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM private.queue_file_deletion('chat-attachments', private.storage_path(OLD.screenshot_url, 'chat-attachments'), OLD.reported_by);
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_queue_bug_screenshot ON public.bug_reports;
CREATE TRIGGER trg_queue_bug_screenshot AFTER DELETE ON public.bug_reports
FOR EACH ROW WHEN (OLD.screenshot_url IS NOT NULL) EXECUTE FUNCTION public.queue_bug_screenshot();

-- Profile and group pictures: queue the old one when it is replaced, removed or deleted. Several
-- admins may have uploaded a group's pictures, so ownership is read from the file itself, and the
-- picture must not be in use anywhere else.
CREATE OR REPLACE FUNCTION public.queue_replaced_avatar()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  old_path TEXT := private.storage_path(OLD.avatar_url, 'avatars');
BEGIN
  IF old_path IS NULL
     OR (TG_TABLE_NAME = 'chat_groups' AND old_path !~ '/group_[^/]+$')
     OR (TG_TABLE_NAME = 'profiles' AND old_path !~ '/avatar_[^/]+$')
     OR EXISTS (SELECT 1 FROM public.profiles WHERE private.storage_path(avatar_url, 'avatars') = old_path)
     OR EXISTS (SELECT 1 FROM public.chat_groups WHERE private.storage_path(avatar_url, 'avatars') = old_path)
  THEN
    RETURN NULL;
  END IF;
  IF TG_TABLE_NAME = 'profiles' THEN
    PERFORM private.queue_file_deletion('avatars', old_path, OLD.id);
  ELSE
    PERFORM private.queue_file_deletion('avatars', old_path,
      (SELECT p.id FROM public.profiles p WHERE p.auth_user_id::text = split_part(old_path, '/', 2)));
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_queue_profile_avatar ON public.profiles;
CREATE TRIGGER trg_queue_profile_avatar AFTER UPDATE OF avatar_url ON public.profiles
FOR EACH ROW WHEN (OLD.avatar_url IS DISTINCT FROM NEW.avatar_url) EXECUTE FUNCTION public.queue_replaced_avatar();
DROP TRIGGER IF EXISTS trg_queue_group_avatar ON public.chat_groups;
CREATE TRIGGER trg_queue_group_avatar AFTER UPDATE OF avatar_url ON public.chat_groups
FOR EACH ROW WHEN (OLD.avatar_url IS DISTINCT FROM NEW.avatar_url) EXECUTE FUNCTION public.queue_replaced_avatar();
DROP TRIGGER IF EXISTS trg_queue_deleted_group_avatar ON public.chat_groups;
CREATE TRIGGER trg_queue_deleted_group_avatar AFTER DELETE ON public.chat_groups
FOR EACH ROW EXECUTE FUNCTION public.queue_replaced_avatar();

CREATE OR REPLACE FUNCTION public.queue_profile_file()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM private.queue_file_deletion('profile-media', to_jsonb(OLD)->>TG_ARGV[0], OLD.profile_id);
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_queue_profile_media ON public.profile_media;
CREATE TRIGGER trg_queue_profile_media AFTER DELETE ON public.profile_media
FOR EACH ROW EXECUTE FUNCTION public.queue_profile_file('path');
DROP TRIGGER IF EXISTS trg_queue_replaced_resume ON public.profile_details;
CREATE TRIGGER trg_queue_replaced_resume AFTER UPDATE OF resume_path ON public.profile_details
FOR EACH ROW WHEN (OLD.resume_path IS DISTINCT FROM NEW.resume_path) EXECUTE FUNCTION public.queue_profile_file('resume_path');

CREATE OR REPLACE FUNCTION public.queue_attendance_photo()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM private.queue_file_deletion('weekly-attendance-photos', OLD.photo_path, OLD.user_id);
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_queue_attendance_photo ON public.meeting_attendance;
CREATE TRIGGER trg_queue_attendance_photo AFTER DELETE ON public.meeting_attendance
FOR EACH ROW WHEN (OLD.photo_path IS NOT NULL) EXECUTE FUNCTION public.queue_attendance_photo();

-- -----------------------------------------------------------------------------
-- Related records that no foreign key covers
-- -----------------------------------------------------------------------------
-- A poll exists only as its chat card, so deleting the card deletes the poll and its votes.
CREATE OR REPLACE FUNCTION public.delete_message_poll()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  DELETE FROM public.polls WHERE id::text = OLD.metadata->>'poll_id' AND creator_id = OLD.sender_id;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_delete_message_poll ON public.messages;
CREATE TRIGGER trg_delete_message_poll AFTER DELETE ON public.messages
FOR EACH ROW WHEN (OLD.metadata ? 'poll_id') EXECUTE FUNCTION public.delete_message_poll();
DROP TRIGGER IF EXISTS trg_delete_direct_message_poll ON public.direct_messages;
CREATE TRIGGER trg_delete_direct_message_poll AFTER DELETE ON public.direct_messages
FOR EACH ROW WHEN (OLD.metadata ? 'poll_id') EXECUTE FUNCTION public.delete_message_poll();

-- The chat list kept showing the text of a deleted direct message.
CREATE OR REPLACE FUNCTION public.refresh_direct_conversation_preview()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  latest RECORD;
BEGIN
  SELECT m.created_at, m.sender_id, left(COALESCE(NULLIF(btrim(m.content), ''), m.file_name, 'Attachment'), 120) AS preview
  INTO latest
  FROM public.direct_messages m WHERE m.conversation_id = OLD.conversation_id
  ORDER BY m.created_at DESC LIMIT 1;
  UPDATE public.direct_conversations c
  SET last_message_at = COALESCE(latest.created_at, c.created_at),
      last_message_preview = COALESCE(latest.preview, ''),
      last_message_sender_id = latest.sender_id, updated_at = now()
  WHERE c.id = OLD.conversation_id;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_refresh_direct_preview ON public.direct_messages;
CREATE TRIGGER trg_refresh_direct_preview AFTER DELETE ON public.direct_messages
FOR EACH ROW EXECUTE FUNCTION public.refresh_direct_conversation_preview();

-- -----------------------------------------------------------------------------
-- Finishing the cleanup
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.may_clean_up_file(p_bucket TEXT, p_name TEXT)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM private.storage_cleanup_queue q
    WHERE q.bucket_id = p_bucket AND q.name = p_name
      AND (q.requested_by = public.current_profile_id() OR (q.requested_by IS NULL AND public.is_founder()))
  );
$$;
REVOKE ALL ON FUNCTION private.may_clean_up_file(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.may_clean_up_file(TEXT, TEXT) TO authenticated;

-- Removing through the Storage API needs both SELECT and DELETE.
DROP POLICY IF EXISTS "Queued files are visible to who removes them" ON storage.objects;
CREATE POLICY "Queued files are visible to who removes them" ON storage.objects
  FOR SELECT TO authenticated USING (private.may_clean_up_file(bucket_id, name));
DROP POLICY IF EXISTS "Queued files can be removed" ON storage.objects;
CREATE POLICY "Queued files can be removed" ON storage.objects
  FOR DELETE TO authenticated USING (private.may_clean_up_file(bucket_id, name));

-- Chat files now also cover channels/<channel>/. Files from before chats had their own folder are
-- in uploads/ and were readable by every signed-in user, private conversations included: they now
-- follow the message they belong to.
CREATE OR REPLACE FUNCTION private.can_access_chat_file(p_name TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  folder TEXT := split_part(p_name, '/', 1);
  chat TEXT := split_part(p_name, '/', 2);
BEGIN
  IF public.current_profile_id() IS NULL THEN RETURN false; END IF;
  IF folder = 'groups' THEN RETURN private.can_access_call_room('group_' || chat); END IF;
  IF folder = 'direct' THEN RETURN private.can_access_call_room('dm_' || chat); END IF;
  IF folder = 'channels' THEN
    RETURN CASE chat WHEN 'general' THEN NOT public.is_founding_advisor() WHEN 'leadership' THEN public.is_leadership() ELSE false END;
  END IF;
  RETURN NOT EXISTS (
      SELECT 1 FROM public.direct_messages m
      WHERE private.storage_path(m.file_url, 'chat-attachments') = p_name
        AND public.current_profile_id() NOT IN (m.sender_id, m.recipient_id))
    AND (public.is_leadership() OR NOT EXISTS (
      SELECT 1 FROM public.messages m
      WHERE m.channel = 'leadership' AND private.storage_path(m.file_url, 'chat-attachments') = p_name));
END;
$$;

DROP POLICY IF EXISTS "Private chat files follow chat membership" ON storage.objects;
CREATE POLICY "Private chat files follow chat membership" ON storage.objects
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (bucket_id <> 'chat-attachments' OR private.can_access_chat_file(name) OR private.may_clean_up_file(bucket_id, name))
  WITH CHECK (bucket_id <> 'chat-attachments' OR private.can_access_chat_file(name));

-- Uploads. The live project had these rules only in its dashboard, and they allowed any path. Chat
-- files are limited further by the restrictive policy above; pictures go into the uploader's folder.
DROP POLICY IF EXISTS "Authenticated users can upload avatars" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users upload chat attachments" ON storage.objects;
CREATE POLICY "Authenticated users upload chat attachments" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'chat-attachments' AND public.current_profile_id() IS NOT NULL
    AND split_part(name, '/', 1) IN ('groups', 'direct', 'channels', 'uploads'));
DROP POLICY IF EXISTS "People upload their own pictures" ON storage.objects;
CREATE POLICY "People upload their own pictures" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'avatars' AND public.current_profile_id() IS NOT NULL
    AND name LIKE 'avatars/' || (SELECT auth.uid())::text || '/%');

UPDATE storage.buckets SET file_size_limit = 52428800 WHERE id = 'chat-attachments' AND file_size_limit IS NULL;

-- Drops finished entries and returns the files the caller still has to remove.
CREATE OR REPLACE FUNCTION public.get_pending_file_deletions()
RETURNS TABLE (bucket_id TEXT, name TEXT)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  DELETE FROM private.storage_cleanup_queue q
  WHERE NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = q.bucket_id AND o.name = q.name);
  RETURN QUERY
    SELECT q.bucket_id, q.name FROM private.storage_cleanup_queue q
    WHERE private.may_clean_up_file(q.bucket_id, q.name)
    ORDER BY q.queued_at LIMIT 200;
END;
$$;

-- Consistency check for the Founder: files no record points at, and groups without members. Only
-- counts unless p_queue is true. Files younger than a day may still be attached to a record.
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
      WHEN 'profile-media' THEN NOT EXISTS (SELECT 1 FROM public.profile_media m WHERE m.path = o.name)
        AND NOT EXISTS (SELECT 1 FROM public.profile_details d WHERE d.resume_path = o.name)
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
  FOREACH fn IN ARRAY ARRAY['public.get_pending_file_deletions()', 'public.check_unused_storage(BOOLEAN)'] LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION ' || fn || ' FROM PUBLIC, anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || fn || ' TO authenticated';
  END LOOP;
  FOREACH fn IN ARRAY ARRAY[
    'private.queue_file_deletion(TEXT, TEXT, UUID)', 'private.storage_path(TEXT, TEXT)',
    'public.queue_message_file()', 'public.queue_bug_screenshot()', 'public.queue_replaced_avatar()',
    'public.queue_profile_file()', 'public.queue_attendance_photo()', 'public.delete_message_poll()',
    'public.refresh_direct_conversation_preview()'
  ] LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION ' || fn || ' FROM PUBLIC, anon, authenticated';
  END LOOP;
END;
$$;
