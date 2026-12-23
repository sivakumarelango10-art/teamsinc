-- Everyone sees which projects exist and how far they are; the inside of a project stays with its
-- team. Every project has one group chat that follows the team. Requires 010, 012, 014, 021, 027.

-- -----------------------------------------------------------------------------
-- 1. Who sees what
-- -----------------------------------------------------------------------------
-- The inside: tasks, members and milestones. As in 012, but one task in a project no longer opens
-- the whole project. The person who does the task still sees it through "Task View Policy".
CREATE OR REPLACE FUNCTION private.can_access_project(p_project_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT p_project_id IS NOT NULL AND (
    public.is_admin_or_founder()
    OR public.is_founding_advisor()
    OR EXISTS (SELECT 1 FROM public.projects p WHERE p.id = p_project_id AND p.owner_id = public.current_profile_id())
    OR EXISTS (SELECT 1 FROM public.project_members m WHERE m.project_id = p_project_id AND m.user_id = public.current_profile_id())
  );
$$;

DROP POLICY IF EXISTS projects_select_accessible ON public.projects;
DROP POLICY IF EXISTS projects_select_everyone ON public.projects;
CREATE POLICY projects_select_everyone ON public.projects
  FOR SELECT TO authenticated USING ((SELECT public.current_profile_id()) IS NOT NULL);

DROP POLICY IF EXISTS project_departments_select_accessible ON public.project_departments;
DROP POLICY IF EXISTS project_departments_select_everyone ON public.project_departments;
CREATE POLICY project_departments_select_everyone ON public.project_departments
  FOR SELECT TO authenticated USING ((SELECT public.current_profile_id()) IS NOT NULL);

-- -----------------------------------------------------------------------------
-- 2. Assigning tasks
-- -----------------------------------------------------------------------------
-- The Founder and Admins may give a task to anyone active, on the team or not. Who assigned it
-- comes from the session. The API's own connection has no session and records this itself.
CREATE OR REPLACE FUNCTION public.stamp_task_assigner()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NEW.assigned_to IS NULL
     OR (TG_OP = 'UPDATE' AND NEW.assigned_to IS NOT DISTINCT FROM OLD.assigned_to) THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = NEW.assigned_to AND p.is_active) THEN
    RAISE EXCEPTION 'The person you chose no longer has an active account. Choose someone else.';
  END IF;
  NEW.assigned_by := public.current_profile_id();
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.stamp_task_assigner() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_stamp_task_assigner ON public.tasks;
CREATE TRIGGER trg_stamp_task_assigner BEFORE INSERT OR UPDATE OF assigned_to ON public.tasks
FOR EACH ROW EXECUTE FUNCTION public.stamp_task_assigner();

-- -----------------------------------------------------------------------------
-- 3. One chat per project
-- -----------------------------------------------------------------------------
-- Deleting a project keeps the chat and its messages as an ordinary group.
ALTER TABLE public.chat_groups
  ADD COLUMN IF NOT EXISTS project_id UUID UNIQUE REFERENCES public.projects(id) ON DELETE SET NULL;

-- Makes the chat match the project: creates it when missing, adds the owner, the team and every
-- active Founder, and removes everybody else. Safe to call at any time.
CREATE OR REPLACE FUNCTION private.sync_project_chat(p_project_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  project public.projects%ROWTYPE;
  chat_id UUID;
  wanted UUID[];
BEGIN
  -- Two changes to the same team take turns, so neither works from an outdated list.
  PERFORM pg_advisory_xact_lock(hashtextextended('project_chat:' || p_project_id::text, 0));
  SELECT * INTO project FROM public.projects WHERE id = p_project_id;
  IF NOT FOUND THEN
    RETURN; -- The project is being deleted.
  END IF;

  SELECT id INTO chat_id FROM public.chat_groups WHERE project_id = p_project_id;
  IF chat_id IS NULL THEN
    INSERT INTO public.chat_groups (name, description, created_by, project_id)
    VALUES (btrim(left(btrim(project.name), 80)), 'Project chat', project.owner_id, p_project_id)
    RETURNING id INTO chat_id;
  END IF;

  wanted := ARRAY(
    SELECT p.id FROM public.profiles p
    WHERE p.id = project.owner_id
       OR (p.role = 'FOUNDER' AND p.is_active)
       OR EXISTS (SELECT 1 FROM public.project_members m WHERE m.project_id = p_project_id AND m.user_id = p.id)
  );
  INSERT INTO public.chat_group_members (group_id, user_id, role, added_by)
  SELECT chat_id, p.id,
         CASE WHEN p.id = project.owner_id
                   AND NOT EXISTS (SELECT 1 FROM public.chat_group_members m WHERE m.group_id = chat_id AND m.role = 'OWNER') THEN 'OWNER'
              WHEN p.role = 'FOUNDER' THEN 'ADMIN'
              ELSE 'MEMBER' END,
         public.current_profile_id()
  FROM public.profiles p WHERE p.id = ANY (wanted)
  ON CONFLICT (group_id, user_id) DO NOTHING;
  -- When the chat's owner goes, ensure_chat_group_owner() appoints the next one.
  DELETE FROM public.chat_group_members WHERE group_id = chat_id AND user_id <> ALL (wanted);
END;
$$;
REVOKE ALL ON FUNCTION private.sync_project_chat(UUID) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.sync_chat_of_project()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM private.sync_project_chat(NEW.id);
  IF TG_OP = 'UPDATE' AND NEW.name IS DISTINCT FROM OLD.name THEN
    -- A name somebody gave the chat stays.
    UPDATE public.chat_groups SET name = btrim(left(btrim(NEW.name), 80)), updated_at = now()
    WHERE project_id = NEW.id AND name = btrim(left(btrim(OLD.name), 80));
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_sync_chat_of_project ON public.projects;
CREATE TRIGGER trg_sync_chat_of_project AFTER INSERT OR UPDATE OF name, owner_id ON public.projects
FOR EACH ROW EXECUTE FUNCTION public.sync_chat_of_project();

CREATE OR REPLACE FUNCTION public.sync_chat_of_project_team()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    PERFORM private.sync_project_chat(OLD.project_id);
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM private.sync_project_chat(NEW.project_id);
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_sync_chat_of_project_team ON public.project_members;
CREATE TRIGGER trg_sync_chat_of_project_team AFTER INSERT OR DELETE OR UPDATE OF project_id, user_id ON public.project_members
FOR EACH ROW EXECUTE FUNCTION public.sync_chat_of_project_team();

CREATE OR REPLACE FUNCTION public.sync_project_chats_of_founder()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM private.sync_project_chat(id) FROM public.projects ORDER BY id;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_sync_project_chats_of_new_founder ON public.profiles;
CREATE TRIGGER trg_sync_project_chats_of_new_founder AFTER INSERT ON public.profiles
FOR EACH ROW WHEN (NEW.role = 'FOUNDER') EXECUTE FUNCTION public.sync_project_chats_of_founder();
DROP TRIGGER IF EXISTS trg_sync_project_chats_of_founder ON public.profiles;
CREATE TRIGGER trg_sync_project_chats_of_founder AFTER UPDATE OF role, is_active ON public.profiles
FOR EACH ROW WHEN ((OLD.role = 'FOUNDER' AND OLD.is_active) IS DISTINCT FROM (NEW.role = 'FOUNDER' AND NEW.is_active))
EXECUTE FUNCTION public.sync_project_chats_of_founder();

REVOKE ALL ON FUNCTION public.sync_chat_of_project() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_chat_of_project_team() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_project_chats_of_founder() FROM PUBLIC, anon, authenticated;

-- The projects that exist already.
SELECT private.sync_project_chat(id) FROM public.projects ORDER BY id;

-- -----------------------------------------------------------------------------
-- 4. The participants of a project chat are decided by the project
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.refuse_for_project_chat(p_group_id UUID, p_message TEXT)
RETURNS VOID
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.chat_groups WHERE id = p_group_id AND project_id IS NOT NULL) THEN
    RAISE EXCEPTION '%', p_message;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION private.refuse_for_project_chat(UUID, TEXT) FROM PUBLIC, anon, authenticated;

-- The four functions below are those of 014 and 021 plus this check.
CREATE OR REPLACE FUNCTION public.add_chat_group_members(p_group_id UUID, p_user_ids UUID[])
RETURNS INTEGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  caller_role TEXT := private.lock_chat_group(p_group_id);
BEGIN
  PERFORM private.refuse_for_project_chat(p_group_id, 'This is a project chat. Add people to the project team instead.');
  IF caller_role = 'MEMBER'
     AND (SELECT who_can_add FROM public.chat_groups WHERE id = p_group_id) <> 'EVERYONE' THEN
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
  PERFORM private.refuse_for_project_chat(p_group_id, 'This is a project chat. Remove people from the project team instead.');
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

CREATE OR REPLACE FUNCTION public.leave_chat_group(p_group_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM private.lock_chat_group(p_group_id);
  PERFORM private.refuse_for_project_chat(p_group_id, 'You are in this chat because of its project, so you cannot leave it here.');
  DELETE FROM public.chat_group_members
  WHERE group_id = p_group_id AND user_id = public.current_profile_id();
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_chat_group(p_group_id UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF private.lock_chat_group(p_group_id) <> 'OWNER' THEN
    RAISE EXCEPTION 'Only the group owner can delete this group.' USING ERRCODE = '42501';
  END IF;
  PERFORM private.refuse_for_project_chat(p_group_id, 'This chat belongs to a project and stays as long as the project does.');
  DELETE FROM public.chat_groups WHERE id = p_group_id;
END;
$$;

-- As in 021, plus project_id. The returned columns change, which CREATE OR REPLACE does not allow.
DROP FUNCTION IF EXISTS public.get_my_chat_groups();
CREATE FUNCTION public.get_my_chat_groups()
RETURNS TABLE (
  id UUID, name TEXT, description TEXT, avatar_url TEXT, created_by UUID, created_at TIMESTAMPTZ,
  last_message_at TIMESTAMPTZ, last_message_preview TEXT, last_message_sender_id UUID,
  my_role TEXT, member_count INTEGER, unread_count INTEGER, unread_mentions INTEGER,
  who_can_edit TEXT, who_can_send TEXT, who_can_add TEXT, project_id UUID
)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp
AS $$
  SELECT g.id, g.name, g.description, g.avatar_url, g.created_by, g.created_at,
         g.last_message_at, g.last_message_preview, g.last_message_sender_id,
         me.role,
         (SELECT count(*)::int FROM public.chat_group_members m WHERE m.group_id = g.id),
         unread.total, unread.mentioned,
         g.who_can_edit, g.who_can_send, g.who_can_add, g.project_id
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
REVOKE ALL ON FUNCTION public.get_my_chat_groups() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_chat_groups() TO authenticated;

-- -----------------------------------------------------------------------------
-- 5. Progress for everyone
-- -----------------------------------------------------------------------------
-- Only totals leave this function, never a task. Cancelled tasks do not count, and p_today is the
-- caller's own date. can_open: may see the inside; is_mine: owns it, is on the team or has a task.
CREATE OR REPLACE FUNCTION public.get_project_overview(p_today DATE DEFAULT CURRENT_DATE)
RETURNS TABLE (
  project_id UUID, todo INTEGER, started INTEGER, completed INTEGER, overdue INTEGER,
  can_open BOOLEAN, is_mine BOOLEAN, chat_group_id UUID
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT p.id,
         (count(t.id) FILTER (WHERE t.status = 'TODO'))::int,
         (count(t.id) FILTER (WHERE t.status NOT IN ('TODO', 'COMPLETED')))::int,
         (count(t.id) FILTER (WHERE t.status = 'COMPLETED'))::int,
         (count(t.id) FILTER (WHERE t.status <> 'COMPLETED' AND t.deadline < p_today))::int,
         private.can_access_project(p.id),
         p.owner_id = me.id OR COALESCE(bool_or(t.assigned_to = me.id), false)
           OR EXISTS (SELECT 1 FROM public.project_members m WHERE m.project_id = p.id AND m.user_id = me.id),
         (SELECT g.id FROM public.chat_groups g JOIN public.chat_group_members m ON m.group_id = g.id
          WHERE g.project_id = p.id AND m.user_id = me.id)
  FROM (SELECT public.current_profile_id() AS id) me
  JOIN public.projects p ON me.id IS NOT NULL
  LEFT JOIN public.tasks t ON t.project_id = p.id AND t.status <> 'CANCELLED'
  GROUP BY p.id, me.id;
$$;
REVOKE ALL ON FUNCTION public.get_project_overview(DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_project_overview(DATE) TO authenticated;

COMMENT ON COLUMN public.chat_groups.project_id IS 'The project this chat belongs to. Its participants then follow the project team.';
