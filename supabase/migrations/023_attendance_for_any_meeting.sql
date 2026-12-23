-- Photo attendance for any meeting, marking on someone's behalf, and recorded camera consent.
-- Requires 006_live_weekly_photo_attendance.sql.

ALTER TABLE public.meeting_attendance ADD COLUMN IF NOT EXISTS photo_consent_at TIMESTAMPTZ;
-- A discussion in the same room has no link.
ALTER TABLE public.meetings ALTER COLUMN meeting_link DROP NOT NULL;

ALTER TABLE public.meeting_notifications DROP CONSTRAINT IF EXISTS meeting_notifications_type_check;
ALTER TABLE public.meeting_notifications ADD CONSTRAINT meeting_notifications_type_check CHECK (type IN (
  'NEW_MEETING', 'TIME_CHANGED', 'LINK_CHANGED', 'CANCELLED', 'STARTING_SOON', 'STARTED', 'INVITATION',
  'ATTENDANCE_OPENED', 'ATTENDANCE_RECORDED'));

-- A submitted photo is part of the record. People can only take back one that was never used.
CREATE OR REPLACE FUNCTION private.is_attendance_photo(p_name TEXT)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$ SELECT EXISTS (SELECT 1 FROM public.meeting_attendance a WHERE a.photo_path = p_name) $$;
REVOKE ALL ON FUNCTION private.is_attendance_photo(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_attendance_photo(TEXT) TO authenticated;
DROP POLICY IF EXISTS "Weekly attendance owners delete own photo" ON storage.objects;
CREATE POLICY "Weekly attendance owners delete own photo" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'weekly-attendance-photos' AND (storage.foldername(name))[1] = (SELECT auth.uid())::text
    AND NOT private.is_attendance_photo(name));

-- Every write goes through the API, which checks the Founder's recent MFA, the time window and the
-- photo, and keeps the audit history. Direct table access let an Admin or Founder session skip all
-- of that.
DROP POLICY IF EXISTS "Founder manages attendance sessions" ON public.meeting_attendance_sessions;
DROP POLICY IF EXISTS "Attendance Modify Policy" ON public.meeting_attendance;
DROP POLICY IF EXISTS "Attendance History Modify Policy" ON public.meeting_attendance_history;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE
  public.meeting_attendance_sessions, public.meeting_attendance, public.meeting_attendance_history
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.close_expired_meeting_attendance_sessions() FROM anon, authenticated;

CREATE INDEX IF NOT EXISTS idx_attendance_sessions_started ON public.meeting_attendance_sessions(started_at DESC);

-- -----------------------------------------------------------------------------
-- Meeting visibility
-- -----------------------------------------------------------------------------
-- The policies on meetings and meeting_participants (016) each read the other table, so PostgreSQL
-- stopped every direct read with "infinite recursion detected in policy". Decide it in one place,
-- outside row level security. The *_ONLY names are older values that production still accepts.
CREATE OR REPLACE FUNCTION private.can_view_meeting(p_meeting_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT public.is_admin_or_founder() OR EXISTS (
    SELECT 1 FROM public.meetings m
    WHERE m.id = p_meeting_id AND public.current_profile_id() IS NOT NULL AND (
      m.visibility = 'ALL'
      OR m.created_by = public.current_profile_id()
      OR (m.visibility LIKE 'LEADERSHIP%' AND public.is_leadership())
      OR (m.visibility LIKE 'DEPARTMENT%' AND EXISTS (
        SELECT 1 FROM public.department_members dm
        WHERE dm.department_id = m.department_id AND dm.user_id = public.current_profile_id()))
      OR EXISTS (
        SELECT 1 FROM public.meeting_participants mp
        WHERE mp.meeting_id = m.id AND mp.profile_id = public.current_profile_id())
    )
  );
$$;
REVOKE ALL ON FUNCTION private.can_view_meeting(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_view_meeting(UUID) TO authenticated;

DROP POLICY IF EXISTS meetings_view_policy_hardened ON public.meetings;
CREATE POLICY meetings_view_policy_hardened ON public.meetings
  FOR SELECT TO authenticated USING (created_by = (SELECT public.current_profile_id()) OR private.can_view_meeting(id));
-- Someone invited to a private meeting sees their own invitation, not the guest list.
DROP POLICY IF EXISTS meeting_participants_select_hardened ON public.meeting_participants;
CREATE POLICY meeting_participants_select_hardened ON public.meeting_participants
  FOR SELECT TO authenticated USING (
    profile_id = (SELECT public.current_profile_id())
    OR public.is_admin_or_founder()
    OR EXISTS (SELECT 1 FROM public.meetings m WHERE m.id = meeting_id AND m.visibility NOT LIKE 'INVITED%'
               AND private.can_view_meeting(m.id))
  );
