-- TeamSync collaboration data access hardening.
-- Replaces the blanket authenticated-user policies from migration 004.

CREATE OR REPLACE FUNCTION public.current_profile_id()
RETURNS UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT id FROM public.profiles
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.current_profile_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_profile_id() TO authenticated;

CREATE OR REPLACE FUNCTION public.can_access_collaboration_task(p_task_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.tasks t
    WHERE t.id = p_task_id
      AND (
        public.is_admin_or_founder() OR public.is_founding_advisor()
        OR t.assigned_to = public.current_profile_id()
        OR t.assigned_by = public.current_profile_id()
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_collaboration_poll(p_poll_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.polls p
    WHERE p.id = p_poll_id
      AND (
        p.creator_id = public.current_profile_id()
        OR (
          lower(coalesce(p.channel, '')) = 'leadership'
          AND public.is_leadership()
        )
        OR (
          lower(coalesce(p.channel, '')) = 'general'
          AND (public.is_admin_or_founder() OR public.current_user_role() = 'MEMBER')
        )
        OR (
          p.conversation_id IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM public.direct_conversations dc
            WHERE dc.id = p.conversation_id
              AND public.current_profile_id() IN (dc.participant_one_id, dc.participant_two_id)
          )
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_manage_collaboration_poll(p_poll_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.polls p
    WHERE p.id = p_poll_id
      AND (p.creator_id = public.current_profile_id() OR public.is_leadership())
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_collaboration_note(p_note_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.notes n
    WHERE n.id = p_note_id
      AND (n.visibility = 'SHARED' OR n.author_id = public.current_profile_id())
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_collaboration_todo(p_todo_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.todo_items ti
    WHERE ti.id = p_todo_id
      AND (
        ti.assignee_id = public.current_profile_id()
        OR (ti.note_id IS NOT NULL AND public.can_access_collaboration_note(ti.note_id))
        OR (ti.task_id IS NOT NULL AND public.can_access_collaboration_task(ti.task_id))
      )
  );
$$;

REVOKE ALL ON FUNCTION public.can_access_collaboration_task(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_access_collaboration_poll(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_manage_collaboration_poll(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_access_collaboration_note(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_access_collaboration_todo(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_access_collaboration_task(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_access_collaboration_poll(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_manage_collaboration_poll(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_access_collaboration_note(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.can_access_collaboration_todo(UUID) TO authenticated;

-- Polls: channel/DM visibility is explicit; only creators or leadership may manage.
DROP POLICY IF EXISTS "Polls access policy" ON public.polls;
DROP POLICY IF EXISTS collaboration_polls_select ON public.polls;
DROP POLICY IF EXISTS collaboration_polls_insert ON public.polls;
DROP POLICY IF EXISTS collaboration_polls_update ON public.polls;
DROP POLICY IF EXISTS collaboration_polls_delete ON public.polls;
CREATE POLICY collaboration_polls_select ON public.polls FOR SELECT TO authenticated
  USING (public.can_access_collaboration_poll(id));
CREATE POLICY collaboration_polls_insert ON public.polls FOR INSERT TO authenticated
  WITH CHECK (
    creator_id = public.current_profile_id()
    AND (channel IS NOT NULL OR conversation_id IS NOT NULL)
    AND (lower(coalesce(channel, '')) <> 'leadership' OR public.is_leadership())
    AND (conversation_id IS NULL OR EXISTS (
      SELECT 1 FROM public.direct_conversations dc
      WHERE dc.id = conversation_id
        AND public.current_profile_id() IN (dc.participant_one_id, dc.participant_two_id)
    ))
  );
CREATE POLICY collaboration_polls_update ON public.polls FOR UPDATE TO authenticated
  USING (public.can_manage_collaboration_poll(id))
  WITH CHECK (creator_id = public.current_profile_id() OR public.is_leadership());
CREATE POLICY collaboration_polls_delete ON public.polls FOR DELETE TO authenticated
  USING (public.can_manage_collaboration_poll(id));

-- Poll options inherit visibility and management rights from their parent poll.
DROP POLICY IF EXISTS "Poll options access policy" ON public.poll_options;
DROP POLICY IF EXISTS collaboration_poll_options_select ON public.poll_options;
DROP POLICY IF EXISTS collaboration_poll_options_insert ON public.poll_options;
DROP POLICY IF EXISTS collaboration_poll_options_update ON public.poll_options;
DROP POLICY IF EXISTS collaboration_poll_options_delete ON public.poll_options;
CREATE POLICY collaboration_poll_options_select ON public.poll_options FOR SELECT TO authenticated
  USING (public.can_access_collaboration_poll(poll_id));
CREATE POLICY collaboration_poll_options_insert ON public.poll_options FOR INSERT TO authenticated
  WITH CHECK (public.can_manage_collaboration_poll(poll_id));
CREATE POLICY collaboration_poll_options_update ON public.poll_options FOR UPDATE TO authenticated
  USING (public.can_manage_collaboration_poll(poll_id))
  WITH CHECK (public.can_manage_collaboration_poll(poll_id));
CREATE POLICY collaboration_poll_options_delete ON public.poll_options FOR DELETE TO authenticated
  USING (public.can_manage_collaboration_poll(poll_id));

-- Votes: users can only cast/delete their own votes on an open poll they can see.
DROP POLICY IF EXISTS "Poll votes access policy" ON public.poll_votes;
DROP POLICY IF EXISTS collaboration_poll_votes_select ON public.poll_votes;
DROP POLICY IF EXISTS collaboration_poll_votes_insert ON public.poll_votes;
DROP POLICY IF EXISTS collaboration_poll_votes_delete ON public.poll_votes;
CREATE POLICY collaboration_poll_votes_select ON public.poll_votes FOR SELECT TO authenticated
  USING (public.can_access_collaboration_poll(poll_id));
CREATE POLICY collaboration_poll_votes_insert ON public.poll_votes FOR INSERT TO authenticated
  WITH CHECK (
    voter_id = public.current_profile_id()
    AND public.can_access_collaboration_poll(poll_id)
    AND EXISTS (
      SELECT 1 FROM public.polls p JOIN public.poll_options po ON po.poll_id = p.id
      WHERE p.id = public.poll_votes.poll_id AND po.id = public.poll_votes.option_id
        AND p.is_closed = false AND (p.closes_at IS NULL OR p.closes_at > now())
    )
  );
CREATE POLICY collaboration_poll_votes_delete ON public.poll_votes FOR DELETE TO authenticated
  USING (voter_id = public.current_profile_id() AND public.can_access_collaboration_poll(poll_id));

-- Notes: personal notes are private; shared notes are readable, but only their author manages them.
DROP POLICY IF EXISTS "Notes access policy" ON public.notes;
DROP POLICY IF EXISTS collaboration_notes_select ON public.notes;
DROP POLICY IF EXISTS collaboration_notes_insert ON public.notes;
DROP POLICY IF EXISTS collaboration_notes_update ON public.notes;
DROP POLICY IF EXISTS collaboration_notes_delete ON public.notes;
CREATE POLICY collaboration_notes_select ON public.notes FOR SELECT TO authenticated
  USING (visibility = 'SHARED' OR author_id = public.current_profile_id());
CREATE POLICY collaboration_notes_insert ON public.notes FOR INSERT TO authenticated
  WITH CHECK (author_id = public.current_profile_id());
CREATE POLICY collaboration_notes_update ON public.notes FOR UPDATE TO authenticated
  USING (author_id = public.current_profile_id() OR public.is_admin_or_founder())
  WITH CHECK (author_id = public.current_profile_id() OR public.is_admin_or_founder());
CREATE POLICY collaboration_notes_delete ON public.notes FOR DELETE TO authenticated
  USING (author_id = public.current_profile_id() OR public.is_admin_or_founder());

-- To-do items: access follows an authorized note/task or the assigned profile.
DROP POLICY IF EXISTS "Todo items access policy" ON public.todo_items;
DROP POLICY IF EXISTS collaboration_todos_select ON public.todo_items;
DROP POLICY IF EXISTS collaboration_todos_insert ON public.todo_items;
DROP POLICY IF EXISTS collaboration_todos_update ON public.todo_items;
DROP POLICY IF EXISTS collaboration_todos_delete ON public.todo_items;
CREATE POLICY collaboration_todos_select ON public.todo_items FOR SELECT TO authenticated
  USING (public.can_access_collaboration_todo(id));
CREATE POLICY collaboration_todos_insert ON public.todo_items FOR INSERT TO authenticated
  WITH CHECK (
    (note_id IS NOT NULL AND public.can_access_collaboration_note(note_id))
    OR (task_id IS NOT NULL AND public.can_access_collaboration_task(task_id))
    OR assignee_id = public.current_profile_id()
  );
CREATE POLICY collaboration_todos_update ON public.todo_items FOR UPDATE TO authenticated
  USING (public.can_access_collaboration_todo(id))
  WITH CHECK (
    (note_id IS NOT NULL AND public.can_access_collaboration_note(note_id))
    OR (task_id IS NOT NULL AND public.can_access_collaboration_task(task_id))
    OR assignee_id = public.current_profile_id()
  );
CREATE POLICY collaboration_todos_delete ON public.todo_items FOR DELETE TO authenticated
  USING (
    (note_id IS NOT NULL AND public.can_access_collaboration_note(note_id))
    OR (task_id IS NOT NULL AND public.can_access_collaboration_task(task_id))
    OR assignee_id = public.current_profile_id()
  );

-- Progress reports: reporting users can only create a report as themselves on a task they can access.
DROP POLICY IF EXISTS "Task progress reports policy" ON public.task_progress_reports;
DROP POLICY IF EXISTS collaboration_reports_select ON public.task_progress_reports;
DROP POLICY IF EXISTS collaboration_reports_insert ON public.task_progress_reports;
DROP POLICY IF EXISTS collaboration_reports_update ON public.task_progress_reports;
DROP POLICY IF EXISTS collaboration_reports_delete ON public.task_progress_reports;
CREATE POLICY collaboration_reports_select ON public.task_progress_reports FOR SELECT TO authenticated
  USING (public.can_access_collaboration_task(task_id));
CREATE POLICY collaboration_reports_insert ON public.task_progress_reports FOR INSERT TO authenticated
  WITH CHECK (reporter_id = public.current_profile_id() AND public.can_access_collaboration_task(task_id));
CREATE POLICY collaboration_reports_update ON public.task_progress_reports FOR UPDATE TO authenticated
  USING (reporter_id = public.current_profile_id() OR public.is_admin_or_founder())
  WITH CHECK ((reporter_id = public.current_profile_id() AND public.can_access_collaboration_task(task_id)) OR public.is_admin_or_founder());
CREATE POLICY collaboration_reports_delete ON public.task_progress_reports FOR DELETE TO authenticated
  USING (reporter_id = public.current_profile_id() OR public.is_admin_or_founder());

-- Task transfers: only the assigned person or leadership can initiate; involved users can resolve.
DROP POLICY IF EXISTS "Task transfers access policy" ON public.task_transfers;
DROP POLICY IF EXISTS collaboration_transfers_select ON public.task_transfers;
DROP POLICY IF EXISTS collaboration_transfers_insert ON public.task_transfers;
DROP POLICY IF EXISTS collaboration_transfers_update ON public.task_transfers;
CREATE POLICY collaboration_transfers_select ON public.task_transfers FOR SELECT TO authenticated
  USING (from_user_id = public.current_profile_id() OR to_user_id = public.current_profile_id() OR public.is_admin_or_founder());
CREATE POLICY collaboration_transfers_insert ON public.task_transfers FOR INSERT TO authenticated
  WITH CHECK (
    from_user_id = public.current_profile_id()
    AND from_user_id <> to_user_id
    AND status = 'PENDING'
    AND EXISTS (
      SELECT 1 FROM public.tasks t
      WHERE t.id = task_id
        AND (t.assigned_to = public.current_profile_id() OR public.is_admin_or_founder())
    )
  );
CREATE POLICY collaboration_transfers_update ON public.task_transfers FOR UPDATE TO authenticated
  USING (from_user_id = public.current_profile_id() OR to_user_id = public.current_profile_id() OR public.is_admin_or_founder())
  WITH CHECK (from_user_id = public.current_profile_id() OR to_user_id = public.current_profile_id() OR public.is_admin_or_founder());

-- Transfer history is append-only for authenticated callers.
DROP POLICY IF EXISTS "Task transfer history access policy" ON public.task_transfer_history;
DROP POLICY IF EXISTS collaboration_transfer_history_select ON public.task_transfer_history;
DROP POLICY IF EXISTS collaboration_transfer_history_insert ON public.task_transfer_history;
CREATE POLICY collaboration_transfer_history_select ON public.task_transfer_history FOR SELECT TO authenticated
  USING (
    from_user_id = public.current_profile_id() OR to_user_id = public.current_profile_id()
    OR performed_by = public.current_profile_id() OR public.is_admin_or_founder()
  );
CREATE POLICY collaboration_transfer_history_insert ON public.task_transfer_history FOR INSERT TO authenticated
  WITH CHECK (
    performed_by = public.current_profile_id()
    AND (from_user_id = public.current_profile_id() OR to_user_id = public.current_profile_id() OR public.is_admin_or_founder())
  );

-- Notifications belong to the recipient; senders cannot impersonate another profile.
DROP POLICY IF EXISTS "Collab notifications access policy" ON public.collaboration_notifications;
DROP POLICY IF EXISTS collaboration_notifications_select ON public.collaboration_notifications;
DROP POLICY IF EXISTS collaboration_notifications_insert ON public.collaboration_notifications;
DROP POLICY IF EXISTS collaboration_notifications_update ON public.collaboration_notifications;
CREATE POLICY collaboration_notifications_select ON public.collaboration_notifications FOR SELECT TO authenticated
  USING (recipient_id = public.current_profile_id());
CREATE POLICY collaboration_notifications_insert ON public.collaboration_notifications FOR INSERT TO authenticated
  WITH CHECK (sender_id = public.current_profile_id());
CREATE POLICY collaboration_notifications_update ON public.collaboration_notifications FOR UPDATE TO authenticated
  USING (recipient_id = public.current_profile_id())
  WITH CHECK (recipient_id = public.current_profile_id());

COMMENT ON FUNCTION public.current_profile_id() IS 'Returns only the active TeamSync profile linked to the current Supabase Auth user.';