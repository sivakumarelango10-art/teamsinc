-- Polls, notes, progress reports and task transfers go through the server, which checks who may do
-- what. Until now any signed-in person could also read and change them directly in the database.

DO $$
DECLARE
  item RECORD;
BEGIN
  FOR item IN
    SELECT tablename, policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename IN ('polls', 'poll_options', 'poll_votes', 'notes', 'todo_items',
      'task_progress_reports', 'task_transfers', 'task_transfer_history', 'collaboration_notifications')
  LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', item.policyname, item.tablename);
  END LOOP;
END;
$$;
REVOKE ALL ON public.polls, public.poll_options, public.poll_votes, public.notes, public.todo_items,
  public.task_progress_reports, public.task_transfers, public.task_transfer_history, public.collaboration_notifications
  FROM PUBLIC, anon, authenticated;

-- Only those policies used these.
DROP FUNCTION IF EXISTS private.can_access_poll_scope(UUID);
DROP FUNCTION IF EXISTS public.can_access_collaboration_todo(UUID);
DROP FUNCTION IF EXISTS public.can_access_collaboration_note(UUID);
DROP FUNCTION IF EXISTS public.can_manage_collaboration_poll(UUID);
DROP FUNCTION IF EXISTS public.can_access_collaboration_poll(UUID);
DROP FUNCTION IF EXISTS public.can_access_collaboration_task(UUID);

-- A note written in a group is for that group, like a poll.
ALTER TABLE public.notes ADD COLUMN IF NOT EXISTS group_id UUID REFERENCES public.chat_groups(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_notes_group ON public.notes(group_id) WHERE group_id IS NOT NULL;

-- People read their own notifications and mark them as read.
GRANT SELECT, UPDATE (is_read) ON public.collaboration_notifications TO authenticated;
CREATE POLICY collaboration_notifications_read_own ON public.collaboration_notifications
  FOR SELECT TO authenticated USING (recipient_id = (SELECT public.current_profile_id()));
CREATE POLICY collaboration_notifications_mark_own ON public.collaboration_notifications
  FOR UPDATE TO authenticated USING (recipient_id = (SELECT public.current_profile_id()))
  WITH CHECK (recipient_id = (SELECT public.current_profile_id()));

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'collaboration_notifications') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.collaboration_notifications;
  END IF;
END;
$$;

-- Someone who gets a task is told, whichever page it was assigned on.
CREATE OR REPLACE FUNCTION public.notify_task_assignee()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  actor UUID := public.current_profile_id();
BEGIN
  -- Without a signed-in person it is the server accepting a transfer, which sends its own notification.
  IF actor IS NULL OR NEW.assigned_to IS NULL OR NEW.assigned_to = actor THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.collaboration_notifications (recipient_id, sender_id, type, title, message, reference_id)
  SELECT NEW.assigned_to, actor, 'TASK_ASSIGNED', 'New task', format('%s assigned you "%s".', p.full_name, NEW.title), NEW.id
  FROM public.profiles p WHERE p.id = actor;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_task_assignee() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_notify_new_task_assignee ON public.tasks;
CREATE TRIGGER trg_notify_new_task_assignee AFTER INSERT ON public.tasks
FOR EACH ROW EXECUTE FUNCTION public.notify_task_assignee();
DROP TRIGGER IF EXISTS trg_notify_changed_task_assignee ON public.tasks;
CREATE TRIGGER trg_notify_changed_task_assignee AFTER UPDATE OF assigned_to ON public.tasks
FOR EACH ROW WHEN (NEW.assigned_to IS DISTINCT FROM OLD.assigned_to) EXECUTE FUNCTION public.notify_task_assignee();
