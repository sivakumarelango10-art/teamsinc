-- Group chat: groups, chat-level membership, and group messages.
--
-- Group messages reuse public.messages (channel = 'group', group_id set), so there is no second
-- messaging system. Direct conversations and the general/leadership channels are not modified.
--
-- Security model
--   * Clients can only SELECT from chat_groups and chat_group_members. Every write goes through a
--     SECURITY DEFINER function below that authorizes the caller first, so a client can neither add
--     itself to a group nor change its own chat role.
--   * Chat roles (OWNER / ADMIN / MEMBER) are independent of workspace roles. A Founder or
--     workspace Admin who is not a member cannot read a group or its messages.
--
-- Forward-only and additive: no existing row is rewritten or removed.

-- -----------------------------------------------------------------------------
-- 1. Tables
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.chat_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 80),
  description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 500),
  avatar_url TEXT CHECK (avatar_url IS NULL OR (avatar_url ~ '^https://' AND char_length(avatar_url) <= 2048)),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_message_preview TEXT NOT NULL DEFAULT '',
  last_message_sender_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The surrogate primary key is deliberate: Supabase Realtime sends DELETE events with only the
-- primary key and without applying RLS, so (group_id, user_id) must not be the key.
CREATE TABLE IF NOT EXISTS public.chat_group_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id UUID NOT NULL REFERENCES public.chat_groups(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'MEMBER' CHECK (role IN ('OWNER', 'ADMIN', 'MEMBER')),
  added_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_read_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chat_group_members_group_user_unique UNIQUE (group_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_chat_group_members_user ON public.chat_group_members(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_chat_group_single_owner
  ON public.chat_group_members(group_id) WHERE role = 'OWNER';
CREATE INDEX IF NOT EXISTS idx_chat_groups_last_message ON public.chat_groups(last_message_at DESC);

ALTER TABLE public.messages
  ADD COLUMN IF NOT EXISTS group_id UUID REFERENCES public.chat_groups(id) ON DELETE CASCADE;

-- The original schema limited channel to general/leadership; extend the list with 'group'.
ALTER TABLE public.messages DROP CONSTRAINT IF EXISTS messages_channel_check;
ALTER TABLE public.messages
  ADD CONSTRAINT messages_channel_check CHECK (channel IN ('general', 'leadership', 'group'));
ALTER TABLE public.messages DROP CONSTRAINT IF EXISTS messages_group_channel_check;
ALTER TABLE public.messages
  ADD CONSTRAINT messages_group_channel_check CHECK ((channel = 'group') = (group_id IS NOT NULL));

CREATE INDEX IF NOT EXISTS idx_messages_group_created
  ON public.messages(group_id, created_at DESC) WHERE group_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_messages_sender ON public.messages(sender_id);

ALTER TABLE public.polls
  ADD COLUMN IF NOT EXISTS group_id UUID REFERENCES public.chat_groups(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_polls_group ON public.polls(group_id) WHERE group_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 2. Authorization helpers (private schema: not reachable through the Data API)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.chat_group_role(p_group_id UUID)
RETURNS TEXT
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT m.role FROM public.chat_group_members m
  WHERE m.group_id = p_group_id AND m.user_id = public.current_profile_id();
$$;

CREATE OR REPLACE FUNCTION private.is_chat_group_member(p_group_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$ SELECT private.chat_group_role(p_group_id) IS NOT NULL; $$;

CREATE OR REPLACE FUNCTION private.can_access_poll_scope(p_poll_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  -- True for every poll that is not a group poll; those keep their existing policies.
  SELECT NOT EXISTS (
    SELECT 1 FROM public.polls p
    WHERE p.id = p_poll_id AND p.group_id IS NOT NULL
      AND NOT private.is_chat_group_member(p.group_id)
  );
$$;

REVOKE ALL ON FUNCTION private.chat_group_role(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.is_chat_group_member(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.can_access_poll_scope(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.chat_group_role(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_chat_group_member(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION private.can_access_poll_scope(UUID) TO authenticated;

-- -----------------------------------------------------------------------------
-- 3. Row level security
-- -----------------------------------------------------------------------------
ALTER TABLE public.chat_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_group_members ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.chat_groups FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.chat_group_members FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.chat_groups TO authenticated;
GRANT SELECT ON TABLE public.chat_group_members TO authenticated;

DROP POLICY IF EXISTS chat_groups_select_member ON public.chat_groups;
CREATE POLICY chat_groups_select_member ON public.chat_groups
  FOR SELECT TO authenticated USING (private.is_chat_group_member(id));

DROP POLICY IF EXISTS chat_group_members_select_member ON public.chat_group_members;
CREATE POLICY chat_group_members_select_member ON public.chat_group_members
  FOR SELECT TO authenticated USING (private.is_chat_group_member(group_id));

-- RESTRICTIVE policies are ANDed with every other policy, so an existing or future permissive
-- policy on public.messages cannot open a group to someone who is not in it.
DROP POLICY IF EXISTS messages_group_members_only ON public.messages;
CREATE POLICY messages_group_members_only ON public.messages
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (group_id IS NULL OR private.is_chat_group_member(group_id))
  WITH CHECK (group_id IS NULL OR private.is_chat_group_member(group_id));

DROP POLICY IF EXISTS messages_group_select ON public.messages;
CREATE POLICY messages_group_select ON public.messages
  FOR SELECT TO authenticated
  USING (group_id IS NOT NULL AND private.is_chat_group_member(group_id));

DROP POLICY IF EXISTS messages_group_insert ON public.messages;
CREATE POLICY messages_group_insert ON public.messages
  FOR INSERT TO authenticated
  WITH CHECK (
    channel = 'group' AND group_id IS NOT NULL
    AND sender_id = (SELECT public.current_profile_id())
    AND private.is_chat_group_member(group_id)
  );

DROP POLICY IF EXISTS messages_group_delete ON public.messages;
CREATE POLICY messages_group_delete ON public.messages
  FOR DELETE TO authenticated
  USING (group_id IS NOT NULL AND private.chat_group_role(group_id) IN ('OWNER', 'ADMIN'));

-- Being the workspace Founder is not enough to moderate a group; the chat role decides.
DROP POLICY IF EXISTS messages_group_delete_scope ON public.messages;
CREATE POLICY messages_group_delete_scope ON public.messages
  AS RESTRICTIVE FOR DELETE TO authenticated
  USING (
    group_id IS NULL
    OR sender_id = (SELECT public.current_profile_id())
    OR private.chat_group_role(group_id) IN ('OWNER', 'ADMIN')
  );

-- Polls posted in a group follow the group's membership.
DROP POLICY IF EXISTS polls_group_members_only ON public.polls;
CREATE POLICY polls_group_members_only ON public.polls
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (group_id IS NULL OR private.is_chat_group_member(group_id))
  WITH CHECK (group_id IS NULL OR private.is_chat_group_member(group_id));
DROP POLICY IF EXISTS polls_group_select ON public.polls;
CREATE POLICY polls_group_select ON public.polls
  FOR SELECT TO authenticated
  USING (group_id IS NOT NULL AND private.is_chat_group_member(group_id));

DROP POLICY IF EXISTS poll_options_group_members_only ON public.poll_options;
CREATE POLICY poll_options_group_members_only ON public.poll_options
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (private.can_access_poll_scope(poll_id))
  WITH CHECK (private.can_access_poll_scope(poll_id));
DROP POLICY IF EXISTS poll_votes_group_members_only ON public.poll_votes;
CREATE POLICY poll_votes_group_members_only ON public.poll_votes
  AS RESTRICTIVE FOR ALL TO authenticated
  USING (private.can_access_poll_scope(poll_id))
  WITH CHECK (private.can_access_poll_scope(poll_id));

DROP POLICY IF EXISTS poll_options_group_select ON public.poll_options;
CREATE POLICY poll_options_group_select ON public.poll_options
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.polls p WHERE p.id = poll_id AND p.group_id IS NOT NULL));
DROP POLICY IF EXISTS poll_votes_group_select ON public.poll_votes;
CREATE POLICY poll_votes_group_select ON public.poll_votes
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.polls p WHERE p.id = poll_id AND p.group_id IS NOT NULL));

-- -----------------------------------------------------------------------------
-- 4. Message triggers
-- -----------------------------------------------------------------------------
-- Clients used to supply sender_name / sender_role themselves, so any member could post under
-- someone else's name. Take the identity from the signed-in profile. Server-side inserts
-- (no auth.uid()) keep the values they already set.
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
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_stamp_message_sender ON public.messages;
CREATE TRIGGER trg_stamp_message_sender
BEFORE INSERT ON public.messages
FOR EACH ROW EXECUTE FUNCTION public.stamp_message_sender();

-- Keep the conversation list preview correct after a message is sent or deleted.
CREATE OR REPLACE FUNCTION public.refresh_chat_group_preview()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  target UUID := CASE WHEN TG_OP = 'DELETE' THEN OLD.group_id ELSE NEW.group_id END;
  latest RECORD;
BEGIN
  IF target IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT m.created_at, m.sender_id,
         left(COALESCE(NULLIF(btrim(m.content), ''), m.file_name, 'Attachment'), 120) AS preview
  INTO latest
  FROM public.messages m WHERE m.group_id = target
  ORDER BY m.created_at DESC LIMIT 1;

  UPDATE public.chat_groups g
  SET last_message_at = COALESCE(latest.created_at, g.created_at),
      last_message_preview = COALESCE(latest.preview, ''),
      last_message_sender_id = latest.sender_id
  WHERE g.id = target;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_refresh_chat_group_preview ON public.messages;
CREATE TRIGGER trg_refresh_chat_group_preview
AFTER INSERT OR DELETE ON public.messages
FOR EACH ROW EXECUTE FUNCTION public.refresh_chat_group_preview();

-- A group never stays without an owner: when the owner leaves (or their profile is removed), the
-- longest-standing admin takes over, otherwise the longest-standing member.
CREATE OR REPLACE FUNCTION public.ensure_chat_group_owner()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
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

DROP TRIGGER IF EXISTS trg_ensure_chat_group_owner ON public.chat_group_members;
CREATE TRIGGER trg_ensure_chat_group_owner
AFTER DELETE ON public.chat_group_members
FOR EACH ROW EXECUTE FUNCTION public.ensure_chat_group_owner();

REVOKE ALL ON FUNCTION public.stamp_message_sender() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.refresh_chat_group_preview() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ensure_chat_group_owner() FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 5. Group operations
-- -----------------------------------------------------------------------------
-- Locks the group so concurrent membership changes are serialized, then returns the caller's role.
CREATE OR REPLACE FUNCTION private.lock_chat_group(p_group_id UUID)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  caller_role TEXT;
BEGIN
  PERFORM 1 FROM public.chat_groups WHERE id = p_group_id FOR UPDATE;
  caller_role := private.chat_group_role(p_group_id);
  IF caller_role IS NULL THEN
    -- Same answer for "does not exist" and "not a member", so group ids cannot be probed.
    RAISE EXCEPTION 'Group not found, or you are not a member.' USING ERRCODE = '42501';
  END IF;
  RETURN caller_role;
END;
$$;
REVOKE ALL ON FUNCTION private.lock_chat_group(UUID) FROM PUBLIC, anon, authenticated;

-- Inserts active workspace users as plain members; rejects the call if any id is unusable.
CREATE OR REPLACE FUNCTION private.insert_chat_group_members(p_group_id UUID, p_user_ids UUID[], p_added_by UUID)
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  added INTEGER;
BEGIN
  IF EXISTS (
    SELECT 1 FROM unnest(p_user_ids) AS u(id)
    WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = u.id AND p.is_active)
  ) THEN
    RAISE EXCEPTION 'One or more selected people are not active workspace users.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.chat_group_members (group_id, user_id, role, added_by)
  SELECT p_group_id, u.id, 'MEMBER', p_added_by
  FROM (SELECT DISTINCT unnest(p_user_ids) AS id) u
  ON CONFLICT (group_id, user_id) DO NOTHING;
  GET DIAGNOSTICS added = ROW_COUNT;

  IF (SELECT count(*) FROM public.chat_group_members WHERE group_id = p_group_id) > 200 THEN
    RAISE EXCEPTION 'A group can have at most 200 participants.' USING ERRCODE = '22023';
  END IF;
  RETURN added;
END;
$$;
REVOKE ALL ON FUNCTION private.insert_chat_group_members(UUID, UUID[], UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_chat_group(
  p_name TEXT, p_description TEXT DEFAULT '', p_avatar_url TEXT DEFAULT NULL, p_member_ids UUID[] DEFAULT '{}'
)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  me UUID := public.current_profile_id();
  others UUID[];
  new_group_id UUID;
BEGIN
  IF me IS NULL THEN
    RAISE EXCEPTION 'An active TeamSync profile is required.' USING ERRCODE = '42501';
  END IF;
  others := ARRAY(SELECT DISTINCT x FROM unnest(COALESCE(p_member_ids, '{}')) AS x WHERE x IS NOT NULL AND x <> me);
  IF cardinality(others) = 0 THEN
    RAISE EXCEPTION 'Select at least one other participant.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.chat_groups (name, description, avatar_url, created_by)
  VALUES (btrim(COALESCE(p_name, '')), btrim(COALESCE(p_description, '')), NULLIF(btrim(p_avatar_url), ''), me)
  RETURNING id INTO new_group_id;

  INSERT INTO public.chat_group_members (group_id, user_id, role, added_by)
  VALUES (new_group_id, me, 'OWNER', me);
  PERFORM private.insert_chat_group_members(new_group_id, others, me);
  RETURN new_group_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.update_chat_group(
  p_group_id UUID, p_name TEXT, p_description TEXT, p_avatar_url TEXT
)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF private.lock_chat_group(p_group_id) NOT IN ('OWNER', 'ADMIN') THEN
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
BEGIN
  IF private.lock_chat_group(p_group_id) NOT IN ('OWNER', 'ADMIN') THEN
    RAISE EXCEPTION 'Only group admins can add participants.' USING ERRCODE = '42501';
  END IF;
  RETURN private.insert_chat_group_members(p_group_id, COALESCE(p_user_ids, '{}'), public.current_profile_id());
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_chat_group_member(p_group_id UUID, p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  caller_role TEXT := private.lock_chat_group(p_group_id);
  target_role TEXT;
BEGIN
  IF p_user_id = public.current_profile_id() THEN
    RAISE EXCEPTION 'Use "Leave group" to remove yourself.' USING ERRCODE = '22023';
  END IF;
  SELECT role INTO target_role FROM public.chat_group_members
  WHERE group_id = p_group_id AND user_id = p_user_id;

  -- Owners can remove anyone else; admins can remove plain members only.
  IF caller_role = 'MEMBER' OR (caller_role = 'ADMIN' AND target_role IN ('OWNER', 'ADMIN')) THEN
    RAISE EXCEPTION 'You do not have permission to remove this participant.' USING ERRCODE = '42501';
  END IF;
  IF target_role IS NULL THEN
    RAISE EXCEPTION 'This person is not in the group.' USING ERRCODE = '22023';
  END IF;
  DELETE FROM public.chat_group_members WHERE group_id = p_group_id AND user_id = p_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_chat_group_member_role(p_group_id UUID, p_user_id UUID, p_role TEXT)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  me UUID := public.current_profile_id();
BEGIN
  IF private.lock_chat_group(p_group_id) <> 'OWNER' THEN
    RAISE EXCEPTION 'Only the group owner can change participant roles.' USING ERRCODE = '42501';
  END IF;
  IF p_role IS NULL OR p_role NOT IN ('OWNER', 'ADMIN', 'MEMBER') THEN
    RAISE EXCEPTION 'Unknown group role.' USING ERRCODE = '22023';
  END IF;
  IF p_user_id = me THEN
    RAISE EXCEPTION 'Transfer ownership to someone else to change your own role.' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.chat_group_members WHERE group_id = p_group_id AND user_id = p_user_id) THEN
    RAISE EXCEPTION 'This person is not in the group.' USING ERRCODE = '22023';
  END IF;

  IF p_role = 'OWNER' THEN
    -- Transfer: the previous owner stays on as an admin.
    UPDATE public.chat_group_members SET role = 'ADMIN' WHERE group_id = p_group_id AND user_id = me;
  END IF;
  UPDATE public.chat_group_members SET role = p_role WHERE group_id = p_group_id AND user_id = p_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.leave_chat_group(p_group_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM private.lock_chat_group(p_group_id);
  DELETE FROM public.chat_group_members
  WHERE group_id = p_group_id AND user_id = public.current_profile_id();
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_chat_group_read(p_group_id UUID)
RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  UPDATE public.chat_group_members SET last_read_at = now()
  WHERE group_id = p_group_id AND user_id = public.current_profile_id();
$$;

-- One round trip for the conversation list. SECURITY INVOKER: RLS applies as well.
CREATE OR REPLACE FUNCTION public.get_my_chat_groups()
RETURNS TABLE (
  id UUID, name TEXT, description TEXT, avatar_url TEXT, created_by UUID, created_at TIMESTAMPTZ,
  last_message_at TIMESTAMPTZ, last_message_preview TEXT, last_message_sender_id UUID,
  my_role TEXT, member_count INTEGER, unread_count INTEGER
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp
AS $$
  SELECT g.id, g.name, g.description, g.avatar_url, g.created_by, g.created_at,
         g.last_message_at, g.last_message_preview, g.last_message_sender_id,
         me.role,
         (SELECT count(*)::int FROM public.chat_group_members m WHERE m.group_id = g.id),
         (SELECT count(*)::int FROM public.messages msg
          WHERE msg.group_id = g.id AND msg.created_at > me.last_read_at
            AND msg.sender_id IS DISTINCT FROM me.user_id)
  FROM public.chat_group_members me
  JOIN public.chat_groups g ON g.id = me.group_id
  WHERE me.user_id = (SELECT public.current_profile_id())
  ORDER BY g.last_message_at DESC;
$$;

DO $$
DECLARE
  fn TEXT;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.create_chat_group(TEXT, TEXT, TEXT, UUID[])',
    'public.update_chat_group(UUID, TEXT, TEXT, TEXT)',
    'public.add_chat_group_members(UUID, UUID[])',
    'public.remove_chat_group_member(UUID, UUID)',
    'public.set_chat_group_member_role(UUID, UUID, TEXT)',
    'public.leave_chat_group(UUID)',
    'public.mark_chat_group_read(UUID)',
    'public.get_my_chat_groups()'
  ] LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION ' || fn || ' FROM PUBLIC, anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || fn || ' TO authenticated';
  END LOOP;
END;
$$;

-- -----------------------------------------------------------------------------
-- 6. Push webhook guard
-- -----------------------------------------------------------------------------
-- The messages webhook calls the send-push function, whose deployed version treats every channel
-- other than 'leadership' as company-wide. Without this guard a private group message would be
-- pushed to the whole workspace. Rebuild each such webhook with a WHEN clause; its URL and headers
-- are copied from the existing definition and never leave the database.
DO $$
DECLARE
  hook RECORD;
  definition TEXT;
BEGIN
  FOR hook IN
    SELECT t.tgname, t.tgtype, t.tgqual, pg_get_triggerdef(t.oid) AS def
    FROM pg_trigger t
    JOIN pg_proc p ON p.oid = t.tgfoid
    WHERE t.tgrelid = 'public.messages'::regclass AND NOT t.tgisinternal AND p.proname = 'http_request'
  LOOP
    CONTINUE WHEN hook.tgqual IS NOT NULL AND position('group_id' IN hook.def) > 0;
    -- 5 = AFTER INSERT FOR EACH ROW. Stop rather than guess at any other shape.
    IF hook.tgtype <> 5 OR hook.tgqual IS NOT NULL THEN
      RAISE EXCEPTION 'Webhook trigger % on public.messages needs a manual group_id guard.', hook.tgname;
    END IF;
    definition := regexp_replace(hook.def, ' FOR EACH ROW EXECUTE ', ' FOR EACH ROW WHEN (NEW.group_id IS NULL) EXECUTE ');
    IF definition = hook.def THEN
      RAISE EXCEPTION 'Could not add a group_id guard to webhook trigger %.', hook.tgname;
    END IF;
    EXECUTE format('DROP TRIGGER %I ON public.messages', hook.tgname);
    EXECUTE definition;
  END LOOP;
END;
$$;

-- -----------------------------------------------------------------------------
-- 7. Realtime
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['chat_groups', 'chat_group_members'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
  END LOOP;
END;
$$;

COMMENT ON TABLE public.chat_groups IS 'Private multi-user chat groups; visible to members only. Written only through the *_chat_group functions.';
COMMENT ON TABLE public.chat_group_members IS 'Chat-level membership and role, independent of workspace roles.';
COMMENT ON COLUMN public.messages.group_id IS 'Set only when channel = ''group''; readable by that group''s members only.';
