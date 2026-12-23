-- Close access gaps found while auditing the live project. Policies, grants, helpers and indexes
-- only: no row is rewritten or removed. Requires 014_group_chat.sql.

-- -----------------------------------------------------------------------------
-- 1. Direct messages
-- -----------------------------------------------------------------------------
-- Before: any user could insert a message into someone else's conversation, and a recipient could
-- rewrite the text of a message they had received.
DROP POLICY IF EXISTS "direct_messages_insert" ON public.direct_messages;
CREATE POLICY "direct_messages_insert" ON public.direct_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = (SELECT public.current_profile_id())
    AND recipient_id <> sender_id
    AND EXISTS (
      SELECT 1 FROM public.direct_conversations dc
      WHERE dc.id = conversation_id
        AND sender_id IN (dc.participant_one_id, dc.participant_two_id)
        AND recipient_id IN (dc.participant_one_id, dc.participant_two_id)
    )
  );

DROP POLICY IF EXISTS "direct_messages_update" ON public.direct_messages;
CREATE POLICY "direct_messages_update" ON public.direct_messages
  FOR UPDATE TO authenticated
  USING (recipient_id = (SELECT public.current_profile_id()))
  WITH CHECK (recipient_id = (SELECT public.current_profile_id()));

-- The only thing a client updates is the read receipt.
REVOKE UPDATE ON TABLE public.direct_messages FROM PUBLIC, anon, authenticated;
GRANT UPDATE (is_read, read_at) ON TABLE public.direct_messages TO authenticated;
-- Previews are maintained by the handle_direct_message_inserted trigger, never by clients.
REVOKE UPDATE ON TABLE public.direct_conversations FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 2. Call history follows the room it belongs to
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.can_access_call_room(p_room_id TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  me UUID := public.current_profile_id();
  target UUID;
BEGIN
  IF me IS NULL THEN RETURN false; END IF;
  IF p_room_id = 'general' THEN RETURN true; END IF;
  IF p_room_id = 'leadership' THEN RETURN public.is_leadership(); END IF;
  IF p_room_id !~* '^(dm|group)_[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN RETURN false; END IF;

  target := split_part(p_room_id, '_', 2)::uuid;
  IF p_room_id LIKE 'group%' THEN RETURN private.is_chat_group_member(target); END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.direct_conversations dc
    WHERE dc.id = target AND me IN (dc.participant_one_id, dc.participant_two_id)
  );
END;
$$;
REVOKE ALL ON FUNCTION private.can_access_call_room(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_access_call_room(TEXT) TO authenticated;

DROP POLICY IF EXISTS "Anyone authenticated can view call history" ON public.call_history;
DROP POLICY IF EXISTS "Anyone authenticated can view call_history" ON public.call_history;
DROP POLICY IF EXISTS "Anyone authenticated can insert call history" ON public.call_history;
DROP POLICY IF EXISTS "Anyone authenticated can insert call_history" ON public.call_history;
DROP POLICY IF EXISTS "Anyone authenticated can update call history" ON public.call_history;
DROP POLICY IF EXISTS "Anyone authenticated can update call_history" ON public.call_history;
DROP POLICY IF EXISTS "Call history select policy" ON public.call_history;
DROP POLICY IF EXISTS "Call history insert policy" ON public.call_history;
DROP POLICY IF EXISTS "Call history update policy" ON public.call_history;
CREATE POLICY "Call history select policy" ON public.call_history
  FOR SELECT TO authenticated USING (private.can_access_call_room(room_id));
CREATE POLICY "Call history insert policy" ON public.call_history
  FOR INSERT TO authenticated WITH CHECK (private.can_access_call_room(room_id));
CREATE POLICY "Call history update policy" ON public.call_history
  FOR UPDATE TO authenticated
  USING (private.can_access_call_room(room_id))
  WITH CHECK (private.can_access_call_room(room_id));

-- -----------------------------------------------------------------------------
-- 3. Profiles: signed-out visitors could read every name, email address and role
-- -----------------------------------------------------------------------------
-- The sign-in screen already falls back to this boolean check when it cannot read profiles.
CREATE OR REPLACE FUNCTION public.check_email_registered(email_input TEXT)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles WHERE lower(email) = lower(btrim(email_input)) AND is_active
  );
$$;
REVOKE ALL ON FUNCTION public.check_email_registered(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_email_registered(TEXT) TO anon, authenticated;
DROP POLICY IF EXISTS "Public can check email registration" ON public.profiles;

-- -----------------------------------------------------------------------------
-- 4. Storage
-- -----------------------------------------------------------------------------
-- Signed-out visitors could list and upload chat attachments, and any signed-in user could replace
-- or delete anyone's files. Existing file links keep working.
DROP POLICY IF EXISTS "Public can view chat-attachments" ON storage.objects;
DROP POLICY IF EXISTS "Public chat attachments read" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated can upload chat-attachments" ON storage.objects;
DROP POLICY IF EXISTS "Authenticated users read chat attachments" ON storage.objects;
CREATE POLICY "Authenticated users read chat attachments" ON storage.objects
  FOR SELECT TO authenticated USING (bucket_id = 'chat-attachments');

DROP POLICY IF EXISTS "Users can update own avatar objects" ON storage.objects;
CREATE POLICY "Users can update own avatar objects" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id IN ('avatars', 'chat-attachments') AND owner_id = (SELECT auth.uid())::text)
  WITH CHECK (bucket_id IN ('avatars', 'chat-attachments') AND owner_id = (SELECT auth.uid())::text);
DROP POLICY IF EXISTS "Users can delete own avatar objects" ON storage.objects;
CREATE POLICY "Users can delete own avatar objects" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id IN ('avatars', 'chat-attachments') AND owner_id = (SELECT auth.uid())::text);

-- Files live under groups/<group id>/ or direct/<conversation id>/ and follow that chat's membership.
CREATE OR REPLACE FUNCTION private.can_access_chat_file(p_name TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_name NOT LIKE 'groups/%' AND p_name NOT LIKE 'direct/%' THEN RETURN true; END IF;
  RETURN private.can_access_call_room(
    CASE WHEN p_name LIKE 'groups/%' THEN 'group_' ELSE 'dm_' END || split_part(p_name, '/', 2)
  );
END;
$$;
REVOKE ALL ON FUNCTION private.can_access_chat_file(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_access_chat_file(TEXT) TO authenticated;

DROP POLICY IF EXISTS "Private chat files follow chat membership" ON storage.objects;
CREATE POLICY "Private chat files follow chat membership" ON storage.objects
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (bucket_id <> 'chat-attachments' OR private.can_access_chat_file(name))
  WITH CHECK (bucket_id <> 'chat-attachments' OR private.can_access_chat_file(name));

-- -----------------------------------------------------------------------------
-- 5. Indexes for foreign keys that had none
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_poll_votes_option ON public.poll_votes(option_id);
CREATE INDEX IF NOT EXISTS idx_notes_conversation ON public.notes(conversation_id);
CREATE INDEX IF NOT EXISTS idx_todo_items_assignee ON public.todo_items(assignee_id);
CREATE INDEX IF NOT EXISTS idx_task_reports_conversation ON public.task_progress_reports(conversation_id);
CREATE INDEX IF NOT EXISTS idx_task_transfers_conversation ON public.task_transfers(conversation_id);
CREATE INDEX IF NOT EXISTS idx_task_transfer_history_transfer ON public.task_transfer_history(transfer_id);
CREATE INDEX IF NOT EXISTS idx_meeting_notifications_meeting ON public.meeting_notifications(meeting_id);
CREATE INDEX IF NOT EXISTS idx_attendance_history_attendance ON public.meeting_attendance_history(attendance_id);
