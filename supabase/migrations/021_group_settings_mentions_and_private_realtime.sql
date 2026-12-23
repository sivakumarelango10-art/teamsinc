-- Group deletion and permissions, @mentions, private Realtime topics, reliable call records and a
-- fix for an Admin being able to grant the Founder role. Requires 014 and 015. Additive: no
-- existing message, group or call is removed.

-- -----------------------------------------------------------------------------
-- 1. Group settings: who may edit details, send messages and add people
-- -----------------------------------------------------------------------------
-- Defaults keep the rules groups already have.
ALTER TABLE public.chat_groups
  ADD COLUMN IF NOT EXISTS who_can_edit TEXT NOT NULL DEFAULT 'ADMINS' CHECK (who_can_edit IN ('ADMINS', 'EVERYONE')),
  ADD COLUMN IF NOT EXISTS who_can_send TEXT NOT NULL DEFAULT 'EVERYONE' CHECK (who_can_send IN ('ADMINS', 'EVERYONE')),
  ADD COLUMN IF NOT EXISTS who_can_add TEXT NOT NULL DEFAULT 'ADMINS' CHECK (who_can_add IN ('ADMINS', 'EVERYONE'));

CREATE OR REPLACE FUNCTION private.can_send_to_chat_group(p_group_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.chat_groups g
    WHERE g.id = p_group_id
      AND (private.chat_group_role(g.id) IN ('OWNER', 'ADMIN')
           OR (g.who_can_send = 'EVERYONE' AND private.is_chat_group_member(g.id)))
  );
$$;
REVOKE ALL ON FUNCTION private.can_send_to_chat_group(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_send_to_chat_group(UUID) TO authenticated;

DROP POLICY IF EXISTS messages_group_send_permission ON public.messages;
CREATE POLICY messages_group_send_permission ON public.messages
  AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK (group_id IS NULL OR private.can_send_to_chat_group(group_id));

CREATE OR REPLACE FUNCTION public.update_chat_group(
  p_group_id UUID, p_name TEXT, p_description TEXT, p_avatar_url TEXT
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  caller_role TEXT := private.lock_chat_group(p_group_id);
BEGIN
  IF caller_role = 'MEMBER'
     AND (SELECT who_can_edit FROM public.chat_groups WHERE id = p_group_id) <> 'EVERYONE' THEN
    RAISE EXCEPTION 'Only group admins can edit this group.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.chat_groups
  SET name = btrim(COALESCE(p_name, '')),
      description = btrim(COALESCE(p_description, '')),
      avatar_url = NULLIF(btrim(p_avatar_url), ''),
      updated_at = now()
  WHERE id = p_group_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.add_chat_group_members(p_group_id UUID, p_user_ids UUID[])
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  caller_role TEXT := private.lock_chat_group(p_group_id);
BEGIN
  IF caller_role = 'MEMBER'
     AND (SELECT who_can_add FROM public.chat_groups WHERE id = p_group_id) <> 'EVERYONE' THEN
    RAISE EXCEPTION 'Only group admins can add participants.' USING ERRCODE = '42501';
  END IF;
  RETURN private.insert_chat_group_members(p_group_id, COALESCE(p_user_ids, '{}'), public.current_profile_id());
END;
$$;

CREATE OR REPLACE FUNCTION public.update_chat_group_settings(
  p_group_id UUID, p_who_can_edit TEXT, p_who_can_send TEXT, p_who_can_add TEXT
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF private.lock_chat_group(p_group_id) NOT IN ('OWNER', 'ADMIN') THEN
    RAISE EXCEPTION 'Only group admins can change group permissions.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.chat_groups
  SET who_can_edit = p_who_can_edit, who_can_send = p_who_can_send, who_can_add = p_who_can_add, updated_at = now()
  WHERE id = p_group_id;
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. Deleting a group
-- -----------------------------------------------------------------------------
-- Members, messages and polls go with the group through their foreign keys.
CREATE OR REPLACE FUNCTION public.delete_chat_group(p_group_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF private.lock_chat_group(p_group_id) <> 'OWNER' THEN
    RAISE EXCEPTION 'Only the group owner can delete this group.' USING ERRCODE = '42501';
  END IF;
  DELETE FROM public.chat_groups WHERE id = p_group_id;
END;
$$;

-- As before, plus: a group nobody belongs to can never be opened again, so it is removed.
CREATE OR REPLACE FUNCTION public.ensure_chat_group_owner()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.chat_group_members m WHERE m.group_id = OLD.group_id) THEN
    DELETE FROM public.chat_groups WHERE id = OLD.group_id;
    RETURN NULL;
  END IF;

  IF OLD.role = 'OWNER'
     AND EXISTS (SELECT 1 FROM public.chat_groups g WHERE g.id = OLD.group_id)
     AND NOT EXISTS (SELECT 1 FROM public.chat_group_members m WHERE m.group_id = OLD.group_id AND m.role = 'OWNER')
  THEN
    UPDATE public.chat_group_members SET role = 'OWNER'
    WHERE id = (
      SELECT m.id FROM public.chat_group_members m
      JOIN public.profiles p ON p.id = m.user_id
      WHERE m.group_id = OLD.group_id AND p.is_active
      ORDER BY (m.role = 'ADMIN') DESC, m.joined_at, m.id
      LIMIT 1
    );
  END IF;
  RETURN NULL;
END;
$$;

-- Call records point at their chat by name (room_id), so no foreign key removes them.
CREATE OR REPLACE FUNCTION public.delete_chat_call_history()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  DELETE FROM public.call_history WHERE room_id = TG_ARGV[0] || OLD.id::text;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_delete_group_calls ON public.chat_groups;
CREATE TRIGGER trg_delete_group_calls AFTER DELETE ON public.chat_groups
FOR EACH ROW EXECUTE FUNCTION public.delete_chat_call_history('group_');
DROP TRIGGER IF EXISTS trg_delete_direct_calls ON public.direct_conversations;
CREATE TRIGGER trg_delete_direct_calls AFTER DELETE ON public.direct_conversations
FOR EACH ROW EXECUTE FUNCTION public.delete_chat_call_history('dm_');

-- -----------------------------------------------------------------------------
-- 3. Mentions
-- -----------------------------------------------------------------------------
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS mentions UUID[] NOT NULL DEFAULT '{}';

-- As in 014, plus: keep only mentions of people who can read the message.
CREATE OR REPLACE FUNCTION public.stamp_message_sender()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  sender public.profiles%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT * INTO sender FROM public.profiles WHERE id = public.current_profile_id();
  IF sender.id IS NULL THEN
    RAISE EXCEPTION 'An active TeamSync profile is required to send messages.' USING ERRCODE = '42501';
  END IF;

  NEW.sender_id := sender.id;
  NEW.sender_name := sender.full_name;
  NEW.sender_email := sender.email;
  NEW.sender_role := sender.role;
  NEW.created_at := now();
  IF cardinality(NEW.mentions) > 0 THEN
    NEW.mentions := ARRAY(
      SELECT p.id FROM public.profiles p
      WHERE p.id = ANY (NEW.mentions) AND p.is_active AND p.id <> sender.id
        AND CASE
          WHEN NEW.group_id IS NOT NULL THEN EXISTS (
            SELECT 1 FROM public.chat_group_members m WHERE m.group_id = NEW.group_id AND m.user_id = p.id)
          WHEN NEW.channel = 'leadership' THEN p.role IN ('FOUNDER', 'ADMIN', 'FOUNDING_ADVISOR')
          ELSE p.role <> 'FOUNDING_ADVISOR'
        END
    );
  END IF;
  RETURN NEW;
END;
$$;

-- The returned columns change, which CREATE OR REPLACE does not allow.
DROP FUNCTION IF EXISTS public.get_my_chat_groups();
CREATE FUNCTION public.get_my_chat_groups()
RETURNS TABLE (
  id UUID, name TEXT, description TEXT, avatar_url TEXT, created_by UUID, created_at TIMESTAMPTZ,
  last_message_at TIMESTAMPTZ, last_message_preview TEXT, last_message_sender_id UUID,
  my_role TEXT, member_count INTEGER, unread_count INTEGER, unread_mentions INTEGER,
  who_can_edit TEXT, who_can_send TEXT, who_can_add TEXT
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp
AS $$
  SELECT g.id, g.name, g.description, g.avatar_url, g.created_by, g.created_at,
         g.last_message_at, g.last_message_preview, g.last_message_sender_id,
         me.role,
         (SELECT count(*)::int FROM public.chat_group_members m WHERE m.group_id = g.id),
         unread.total, unread.mentioned,
         g.who_can_edit, g.who_can_send, g.who_can_add
  FROM public.chat_group_members me
  JOIN public.chat_groups g ON g.id = me.group_id
  CROSS JOIN LATERAL (
    SELECT count(*)::int AS total, (count(*) FILTER (WHERE me.user_id = ANY (msg.mentions)))::int AS mentioned
    FROM public.messages msg
    WHERE msg.group_id = g.id AND msg.created_at > me.last_read_at AND msg.sender_id IS DISTINCT FROM me.user_id
  ) unread
  WHERE me.user_id = (SELECT public.current_profile_id())
  ORDER BY g.last_message_at DESC;
$$;

-- -----------------------------------------------------------------------------
-- 4. Calls
-- -----------------------------------------------------------------------------
-- Participants report in while they are connected, so a closed tab no longer leaves a call
-- "ongoing" for ever.
ALTER TABLE public.call_history ADD COLUMN IF NOT EXISTS last_active_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- Ringing shows the host, and the history shows the times, so both come from the server.
CREATE OR REPLACE FUNCTION public.stamp_call()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NOT NULL THEN
      SELECT p.full_name, p.email INTO STRICT NEW.caller_name, NEW.caller_email
      FROM public.profiles p WHERE p.id = public.current_profile_id();
      NEW.started_at := now();
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status <> 'ongoing' THEN
    RETURN NULL; -- a finished call stays finished
  END IF;
  IF NEW.status = 'ongoing' THEN
    NEW.last_active_at := now();
  ELSE
    NEW.ended_at := COALESCE(NEW.ended_at, now());
    NEW.duration_seconds := GREATEST(0, extract(epoch FROM NEW.ended_at - NEW.started_at))::int;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_stamp_call ON public.call_history;
CREATE TRIGGER trg_stamp_call BEFORE INSERT OR UPDATE ON public.call_history
FOR EACH ROW EXECUTE FUNCTION public.stamp_call();

REVOKE UPDATE ON TABLE public.call_history FROM PUBLIC, anon, authenticated;
GRANT UPDATE (status, ended_at, duration_seconds, participants, last_active_at) ON TABLE public.call_history TO authenticated;

CREATE OR REPLACE FUNCTION public.close_stale_calls()
RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  UPDATE public.call_history
  SET status = 'ended', ended_at = last_active_at
  WHERE status = 'ongoing' AND last_active_at < now() - interval '2 minutes'
    AND public.current_profile_id() IS NOT NULL;
$$;

-- -----------------------------------------------------------------------------
-- 5. Private Realtime topics
-- -----------------------------------------------------------------------------
-- Call signalling, typing and presence used public topics, which anyone holding the public API key
-- could join. Private topics are checked against these policies:
--   call:<room>, chat:<room>  people who may use that room
--   online-presence           signed-in workspace users
CREATE OR REPLACE FUNCTION private.can_use_realtime_topic(p_topic TEXT)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_topic = 'online-presence' THEN public.current_profile_id() IS NOT NULL
    WHEN p_topic LIKE 'call:%' OR p_topic LIKE 'chat:%' THEN private.can_access_call_room(split_part(p_topic, ':', 2))
    ELSE false
  END;
$$;
REVOKE ALL ON FUNCTION private.can_use_realtime_topic(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_use_realtime_topic(TEXT) TO authenticated;

DROP POLICY IF EXISTS teamsync_topic_receive ON realtime.messages;
CREATE POLICY teamsync_topic_receive ON realtime.messages
  FOR SELECT TO authenticated USING (private.can_use_realtime_topic((SELECT realtime.topic())));
DROP POLICY IF EXISTS teamsync_topic_send ON realtime.messages;
CREATE POLICY teamsync_topic_send ON realtime.messages
  FOR INSERT TO authenticated WITH CHECK (private.can_use_realtime_topic((SELECT realtime.topic())));

-- -----------------------------------------------------------------------------
-- 6. The Founder role
-- -----------------------------------------------------------------------------
-- An Admin may manage people, but could also make anyone, themselves included, a Founder.
CREATE OR REPLACE FUNCTION public.protect_founder_role()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;
  IF NOT public.is_founder() AND (
    (TG_OP = 'INSERT' AND NEW.role = 'FOUNDER')
    OR (TG_OP = 'DELETE' AND OLD.role = 'FOUNDER')
    OR (TG_OP = 'UPDATE' AND NEW.role IS DISTINCT FROM OLD.role AND 'FOUNDER' IN (OLD.role, NEW.role))
    OR (TG_OP = 'UPDATE' AND OLD.role = 'FOUNDER' AND OLD.auth_user_id IS DISTINCT FROM auth.uid()
        AND (NEW.is_active, NEW.email) IS DISTINCT FROM (OLD.is_active, OLD.email))
  ) THEN
    RAISE EXCEPTION 'Only a Founder can grant, change or remove the Founder role.' USING ERRCODE = '42501';
  END IF;
  -- Without a Founder nobody could ever grant the role again.
  IF TG_OP <> 'INSERT' AND OLD.role = 'FOUNDER' AND OLD.is_active
     AND (TG_OP = 'DELETE' OR NEW.role <> 'FOUNDER' OR NOT NEW.is_active)
     AND NOT EXISTS (SELECT 1 FROM public.profiles WHERE role = 'FOUNDER' AND is_active AND id <> OLD.id)
  THEN
    RAISE EXCEPTION 'TeamSync needs at least one active Founder.' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$;
DROP TRIGGER IF EXISTS trg_protect_founder_role ON public.profiles;
CREATE TRIGGER trg_protect_founder_role BEFORE INSERT OR UPDATE OR DELETE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.protect_founder_role();

-- -----------------------------------------------------------------------------
-- 7. Function access
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  fn TEXT;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.update_chat_group_settings(UUID, TEXT, TEXT, TEXT)',
    'public.delete_chat_group(UUID)',
    'public.get_my_chat_groups()',
    'public.close_stale_calls()'
  ] LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION ' || fn || ' FROM PUBLIC, anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || fn || ' TO authenticated';
  END LOOP;
  FOREACH fn IN ARRAY ARRAY[
    'public.delete_chat_call_history()', 'public.stamp_call()', 'public.protect_founder_role()'
  ] LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION ' || fn || ' FROM PUBLIC, anon, authenticated';
  END LOOP;
END;
$$;
