-- Tighten meeting management, participant privacy, and ticket-system RLS.
--
-- This is migration 008 with valid function quoting. 008 used "AS $ ... $;" instead of "AS $$ ... $$;",
-- which PostgreSQL rejects, so it could never be applied. 008 is left untouched as history.

-- Meeting series: only Founder/Admin may create, modify, or delete.
DROP POLICY IF EXISTS "Series Modify Policy" ON public.meeting_series;
DROP POLICY IF EXISTS meetings_series_insert_admin ON public.meeting_series;
DROP POLICY IF EXISTS meetings_series_update_admin ON public.meeting_series;
DROP POLICY IF EXISTS meetings_series_delete_admin ON public.meeting_series;
CREATE POLICY meetings_series_insert_admin ON public.meeting_series FOR INSERT TO authenticated
  WITH CHECK (public.is_admin_or_founder() AND created_by = public.current_profile_id());
CREATE POLICY meetings_series_update_admin ON public.meeting_series FOR UPDATE TO authenticated
  USING (public.is_admin_or_founder())
  WITH CHECK (public.is_admin_or_founder());
CREATE POLICY meetings_series_delete_admin ON public.meeting_series FOR DELETE TO authenticated
  USING (public.is_admin_or_founder());

-- Meeting visibility: use the profile ID for department membership checks.
DROP POLICY IF EXISTS "Series View Policy" ON public.meeting_series;
DROP POLICY IF EXISTS "Meetings View Policy" ON public.meetings;
DROP POLICY IF EXISTS "Meetings Insert Policy" ON public.meetings;
DROP POLICY IF EXISTS "Meetings Update Policy" ON public.meetings;
DROP POLICY IF EXISTS "Meetings Delete Policy" ON public.meetings;
DROP POLICY IF EXISTS meetings_view_policy_hardened ON public.meetings;
CREATE POLICY "Series View Policy" ON public.meeting_series FOR SELECT TO authenticated
  USING (
    public.is_admin_or_founder() OR public.is_founding_advisor() OR visibility = 'ALL'
    OR (visibility = 'DEPARTMENT' AND EXISTS (
      SELECT 1 FROM public.department_members dm
      WHERE dm.department_id = meeting_series.department_id AND dm.user_id = public.current_profile_id()
    ))
    OR created_by = public.current_profile_id()
  );
CREATE POLICY meetings_view_policy_hardened ON public.meetings FOR SELECT TO authenticated
  USING (
    public.is_admin_or_founder()
    OR (visibility = 'LEADERSHIP' AND public.is_leadership())
    OR visibility = 'ALL'
    OR (visibility = 'DEPARTMENT' AND EXISTS (
      SELECT 1 FROM public.department_members dm
      WHERE dm.department_id = meetings.department_id AND dm.user_id = public.current_profile_id()
    ))
    OR (visibility = 'INVITED' AND EXISTS (
      SELECT 1 FROM public.meeting_participants mp
      WHERE mp.meeting_id = meetings.id AND mp.profile_id = public.current_profile_id()
    ))
    OR created_by = public.current_profile_id()
  );
DROP POLICY IF EXISTS meetings_insert_admin ON public.meetings;
CREATE POLICY meetings_insert_admin ON public.meetings FOR INSERT TO authenticated
  WITH CHECK (public.is_admin_or_founder() AND created_by = public.current_profile_id());
DROP POLICY IF EXISTS meetings_update_admin ON public.meetings;
CREATE POLICY meetings_update_admin ON public.meetings FOR UPDATE TO authenticated
  USING (public.is_admin_or_founder())
  WITH CHECK (public.is_admin_or_founder());
DROP POLICY IF EXISTS meetings_delete_admin ON public.meetings;
CREATE POLICY meetings_delete_admin ON public.meetings FOR DELETE TO authenticated
  USING (public.is_admin_or_founder());

-- Participant rosters follow the meeting's visibility. Self-joining an invited meeting is blocked.
DROP POLICY IF EXISTS "Participants View Policy" ON public.meeting_participants;
DROP POLICY IF EXISTS "Participants Modify Policy" ON public.meeting_participants;
DROP POLICY IF EXISTS meeting_participants_select_hardened ON public.meeting_participants;
DROP POLICY IF EXISTS meeting_participants_insert_admin ON public.meeting_participants;
DROP POLICY IF EXISTS meeting_participants_update_own ON public.meeting_participants;
DROP POLICY IF EXISTS meeting_participants_delete_admin ON public.meeting_participants;
CREATE POLICY meeting_participants_select_hardened ON public.meeting_participants FOR SELECT TO authenticated
  USING (
    profile_id = public.current_profile_id() OR public.is_admin_or_founder()
    OR EXISTS (
      SELECT 1 FROM public.meetings m
      WHERE m.id = meeting_participants.meeting_id
        AND (
          m.visibility = 'ALL'
          OR (m.visibility = 'LEADERSHIP' AND public.is_leadership())
          OR (m.visibility = 'DEPARTMENT' AND EXISTS (
            SELECT 1 FROM public.department_members dm
            WHERE dm.department_id = m.department_id AND dm.user_id = public.current_profile_id()
          ))
          OR m.created_by = public.current_profile_id()
        )
    )
  );
CREATE POLICY meeting_participants_insert_admin ON public.meeting_participants FOR INSERT TO authenticated
  WITH CHECK (public.is_admin_or_founder());
CREATE POLICY meeting_participants_update_own ON public.meeting_participants FOR UPDATE TO authenticated
  USING (profile_id = public.current_profile_id() OR public.is_admin_or_founder())
  WITH CHECK (profile_id = public.current_profile_id() OR public.is_admin_or_founder());
CREATE POLICY meeting_participants_delete_admin ON public.meeting_participants FOR DELETE TO authenticated
  USING (public.is_admin_or_founder());

-- An invitee can update only their RSVP state, not move the invite to another meeting.
CREATE OR REPLACE FUNCTION public.protect_meeting_participant_update()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin_or_founder() THEN
    IF NEW.meeting_id IS DISTINCT FROM OLD.meeting_id OR NEW.profile_id IS DISTINCT FROM OLD.profile_id THEN
      RAISE EXCEPTION 'Meeting participant identity and meeting assignment are immutable.';
    END IF;
    IF NEW.status NOT IN ('ACCEPTED', 'DECLINED', 'TENTATIVE') THEN
      RAISE EXCEPTION 'Participants may only update their RSVP status.';
    END IF;
    IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Meeting participant creation time is immutable.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_protect_meeting_participant_update ON public.meeting_participants;
CREATE TRIGGER trg_protect_meeting_participant_update
BEFORE UPDATE ON public.meeting_participants
FOR EACH ROW EXECUTE FUNCTION public.protect_meeting_participant_update();

-- Recipients may only mark a meeting notification as read, not rewrite its content.
CREATE OR REPLACE FUNCTION public.protect_meeting_notification_update()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin_or_founder() THEN
    IF NEW.meeting_id IS DISTINCT FROM OLD.meeting_id
       OR NEW.recipient_id IS DISTINCT FROM OLD.recipient_id
       OR NEW.type IS DISTINCT FROM OLD.type
       OR NEW.title IS DISTINCT FROM OLD.title
       OR NEW.message IS DISTINCT FROM OLD.message
       OR NEW.metadata IS DISTINCT FROM OLD.metadata
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Meeting notification content and recipient are immutable.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_protect_meeting_notification_update ON public.meeting_notifications;
CREATE TRIGGER trg_protect_meeting_notification_update
BEFORE UPDATE ON public.meeting_notifications
FOR EACH ROW EXECUTE FUNCTION public.protect_meeting_notification_update();

-- Only recipients may read/mark their own meeting notifications. Admins may audit/read.
DROP POLICY IF EXISTS "Notifications View Policy" ON public.meeting_notifications;
DROP POLICY IF EXISTS "Notifications Modify Policy" ON public.meeting_notifications;
DROP POLICY IF EXISTS meeting_notifications_select_hardened ON public.meeting_notifications;
DROP POLICY IF EXISTS meeting_notifications_insert_admin ON public.meeting_notifications;
DROP POLICY IF EXISTS meeting_notifications_update_own ON public.meeting_notifications;
CREATE POLICY meeting_notifications_select_hardened ON public.meeting_notifications FOR SELECT TO authenticated
  USING (recipient_id = public.current_profile_id() OR public.is_admin_or_founder());
CREATE POLICY meeting_notifications_insert_admin ON public.meeting_notifications FOR INSERT TO authenticated
  WITH CHECK (public.is_admin_or_founder());
CREATE POLICY meeting_notifications_update_own ON public.meeting_notifications FOR UPDATE TO authenticated
  USING (recipient_id = public.current_profile_id() OR public.is_admin_or_founder())
  WITH CHECK (recipient_id = public.current_profile_id() OR public.is_admin_or_founder());

-- Ticket data stays visible to workspace users, but ticket triage and webhook metadata are privileged.
DROP POLICY IF EXISTS "Authenticated users view tickets" ON public.tickets;
DROP POLICY IF EXISTS "Authenticated users insert tickets" ON public.tickets;
DROP POLICY IF EXISTS "Authenticated users update tickets" ON public.tickets;
DROP POLICY IF EXISTS "Authenticated users view comments" ON public.ticket_comments;
DROP POLICY IF EXISTS "Authenticated users insert comments" ON public.ticket_comments;
DROP POLICY IF EXISTS "Authenticated users view activities" ON public.ticket_activities;
DROP POLICY IF EXISTS "Authenticated users insert activities" ON public.ticket_activities;
DROP POLICY IF EXISTS "Authenticated users view attachments" ON public.ticket_attachments;
DROP POLICY IF EXISTS "Authenticated users insert attachments" ON public.ticket_attachments;
DROP POLICY IF EXISTS "Authenticated users view webhook deliveries" ON public.webhook_deliveries;

DROP POLICY IF EXISTS tickets_select_authenticated ON public.tickets;
CREATE POLICY tickets_select_authenticated ON public.tickets FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS tickets_insert_leadership ON public.tickets;
CREATE POLICY tickets_insert_leadership ON public.tickets FOR INSERT TO authenticated
  WITH CHECK (public.is_admin_or_founder());
DROP POLICY IF EXISTS tickets_update_leadership ON public.tickets;
CREATE POLICY tickets_update_leadership ON public.tickets FOR UPDATE TO authenticated
  USING (public.is_admin_or_founder())
  WITH CHECK (public.is_admin_or_founder());

DROP POLICY IF EXISTS ticket_comments_select_authenticated ON public.ticket_comments;
CREATE POLICY ticket_comments_select_authenticated ON public.ticket_comments FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS ticket_comments_insert_self ON public.ticket_comments;
CREATE POLICY ticket_comments_insert_self ON public.ticket_comments FOR INSERT TO authenticated
  WITH CHECK (author_id = public.current_profile_id() OR public.is_admin_or_founder());

DROP POLICY IF EXISTS ticket_activities_select_authenticated ON public.ticket_activities;
CREATE POLICY ticket_activities_select_authenticated ON public.ticket_activities FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS ticket_activities_insert_self ON public.ticket_activities;
CREATE POLICY ticket_activities_insert_self ON public.ticket_activities FOR INSERT TO authenticated
  WITH CHECK (performed_by = public.current_profile_id() OR public.is_admin_or_founder());

DROP POLICY IF EXISTS ticket_attachments_select_authenticated ON public.ticket_attachments;
CREATE POLICY ticket_attachments_select_authenticated ON public.ticket_attachments FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS ticket_attachments_insert_self ON public.ticket_attachments;
CREATE POLICY ticket_attachments_insert_self ON public.ticket_attachments FOR INSERT TO authenticated
  WITH CHECK (uploaded_by = public.current_profile_id() OR public.is_admin_or_founder());

DROP POLICY IF EXISTS webhook_deliveries_select_leadership ON public.webhook_deliveries;
CREATE POLICY webhook_deliveries_select_leadership ON public.webhook_deliveries FOR SELECT TO authenticated
  USING (public.is_admin_or_founder());

COMMENT ON TABLE public.webhook_deliveries IS 'Server-managed webhook queue; access to target URLs, payloads, and signatures is limited to workspace leadership.';
