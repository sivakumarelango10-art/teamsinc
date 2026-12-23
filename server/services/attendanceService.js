import { query, transaction } from '../db.js';
import { httpError } from '../utils/httpError.js';

const PHOTO_BUCKET = 'weekly-attendance-photos';
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const STATUSES = ['PRESENT', 'ABSENT', 'UNMARKED'];
const MAX_NOTE_LENGTH = 500;
const DATE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z)?$/;

/** Who is expected at a meeting (m): the Admins and Members (p) it is open to. */
const IS_EXPECTED = `
  p.is_active AND p.role IN ('ADMIN', 'MEMBER') AND (
    m.visibility = 'ALL'
    OR (m.visibility LIKE 'LEADERSHIP%' AND p.role = 'ADMIN')
    OR (m.visibility LIKE 'DEPARTMENT%' AND EXISTS (
      SELECT 1 FROM public.department_members dm WHERE dm.department_id = m.department_id AND dm.user_id = p.id))
    OR (m.visibility LIKE 'INVITED%' AND EXISTS (
      SELECT 1 FROM public.meeting_participants mp WHERE mp.meeting_id = m.id AND mp.profile_id = p.id))
  )`;

// Browsers count down from this, so a wrong clock on a phone does not matter.
const SECONDS_LEFT = 'GREATEST(0, CEIL(EXTRACT(EPOCH FROM s.expires_at - now())))::int';

function requireLeader(user) {
  if (!['FOUNDER', 'ADMIN'].includes(user?.role)) throw httpError(403, 'Only the Founder and Admins can manage attendance.');
}

// The database also does this every minute; doing it before a read makes the deadline exact.
const closeExpiredSessions = () => query('SELECT public.close_expired_meeting_attendance_sessions()');

/** Share of the people with a result who were present, in percent with one decimal. */
export function attendanceRate(present, absent) {
  return present + absent ? Math.round((present / (present + absent)) * 1000) / 10 : 0;
}

function countStatuses(records) {
  const count = (status) => records.filter((record) => record.status === status).length;
  const [present, absent, unmarked] = STATUSES.map(count);
  return { total: records.length, present, absent, unmarked, rate: attendanceRate(present, absent) };
}

const groupBy = (rows, key) => rows.reduce((groups, row) => groups.set(row[key], [...(groups.get(row[key]) || []), row]), new Map());

async function openSession(client, meeting, founder, { verifiedAt, method }) {
  const { rows: [session] } = await client.query(`
    INSERT INTO public.meeting_attendance_sessions
      (meeting_id, started_by, verification_method, verified_at, started_at, expires_at)
    VALUES ($1, $2, $3, $4, now(), now() + interval '5 minutes')
    ON CONFLICT (meeting_id) DO NOTHING
    RETURNING id, expires_at AS "expiresAt"`, [meeting.id, founder.id, method, verifiedAt]);
  if (!session) throw httpError(409, 'Attendance was already taken for this meeting. You can still correct individual people.');

  // People an Admin has already marked keep that result.
  const { rows: waiting } = await client.query(`
    INSERT INTO public.meeting_attendance (meeting_id, user_id, attendance_session_id)
    SELECT m.id, p.id, $2 FROM public.meetings m JOIN public.profiles p ON ${IS_EXPECTED}
    WHERE m.id = $1
    ON CONFLICT (meeting_id, user_id) DO UPDATE SET attendance_session_id = EXCLUDED.attendance_session_id, updated_at = now()
      WHERE meeting_attendance.status = 'UNMARKED'
    RETURNING user_id`, [meeting.id, session.id]);
  if (!waiting.length) throw httpError(409, 'Nobody has to mark attendance for this meeting.');

  await client.query(`
    INSERT INTO public.meeting_notifications (meeting_id, recipient_id, type, title, message, metadata)
    SELECT $1, unnest($2::uuid[]), 'ATTENDANCE_OPENED', 'Attendance is open', $3, $4::jsonb`, [
    meeting.id, waiting.map((row) => row.user_id),
    `Mark your attendance for "${meeting.title}" with a photo in the next five minutes.`,
    JSON.stringify({ attendanceSessionId: session.id, expiresAt: session.expiresAt })
  ]);
  return { meetingId: meeting.id, session, waiting: waiting.length };
}

function requireFounderVerification(founder, verification) {
  if (founder?.role !== 'FOUNDER') throw httpError(403, 'Only the Founder can start attendance.');
  if (!verification?.verifiedAt || !verification.method) {
    throw httpError(403, 'A recent Founder verification is required.', 'FOUNDER_MFA_REQUIRED');
  }
}

export const attendanceService = {
  /** Opens the five-minute photo window for a meeting. */
  async startSession(meetingId, founder, verification) {
    requireFounderVerification(founder, verification);
    return transaction(async (client) => {
      const { rows: [meeting] } = await client.query(`
        SELECT id, title, status, now() BETWEEN start_time - interval '15 minutes' AND end_time AS is_on
        FROM public.meetings WHERE id = $1 FOR UPDATE`, [meetingId]);
      if (!meeting) throw httpError(404, 'Meeting not found.');
      if (meeting.status === 'CANCELLED') throw httpError(409, 'This meeting was cancelled.');
      if (!meeting.is_on) throw httpError(409, 'Attendance can be started from 15 minutes before a meeting until it ends.');
      return openSession(client, meeting, founder, verification);
    });
  },

  /** Records an unplanned discussion that is happening now and opens attendance for it. */
  async startDiscussion({ title, departmentId = null }, founder, verification) {
    requireFounderVerification(founder, verification);
    const name = typeof title === 'string' ? title.trim() : '';
    if (!name || name.length > 120) throw httpError(400, 'Enter a title of up to 120 characters.');
    return transaction(async (client) => {
      const { rows: [meeting] } = await client.query(`
        INSERT INTO public.meetings (title, start_time, end_time, visibility, department_id, created_by)
        VALUES ($1, now(), now() + interval '1 hour', $2, $3, $4) RETURNING id, title`,
      [name, departmentId ? 'DEPARTMENT' : 'ALL', departmentId, founder.id]);
      return openSession(client, meeting, founder, verification);
    });
  },

  /** The open window this person can answer, or null. One that still waits for them comes first. */
  async getActiveSession(user) {
    const { rows: [session] } = await query(`
      SELECT s.id, ${SECONDS_LEFT} AS "secondsLeft", m.id AS "meetingId", m.title AS "meetingTitle", a.status
      FROM public.meeting_attendance_sessions s
      JOIN public.meetings m ON m.id = s.meeting_id
      JOIN public.meeting_attendance a ON a.attendance_session_id = s.id AND a.user_id = $1
      WHERE s.status = 'OPEN' AND s.expires_at > now() AND m.status <> 'CANCELLED'
      ORDER BY (a.status = 'UNMARKED') DESC, s.started_at DESC LIMIT 1`, [user.id]);
    return session || null;
  },

  /** Marks the person present with a photo they have just uploaded. */
  async submitPhoto(sessionId, user, { photoPath, consent } = {}) {
    if (consent !== true) throw httpError(400, 'Agree to the use of your photo to mark your attendance.');
    if (typeof photoPath !== 'string') throw httpError(400, 'The attendance photo is missing.');

    return transaction(async (client) => {
      const { rows: [session] } = await client.query(`
        SELECT s.meeting_id, s.status = 'OPEN' AND s.expires_at > now() AND m.status <> 'CANCELLED' AS is_open
        FROM public.meeting_attendance_sessions s JOIN public.meetings m ON m.id = s.meeting_id
        WHERE s.id = $1 FOR UPDATE OF s`, [sessionId]);
      if (!session) throw httpError(404, 'This attendance session does not exist.');
      if (!session.is_open) throw httpError(410, 'The five-minute attendance window has closed.', 'ATTENDANCE_WINDOW_CLOSED');

      const folder = `${user.auth_user_id}/${session.meeting_id}/${sessionId}/`;
      if (!photoPath.startsWith(folder) || !/^[\w-]+\.(jpg|png|webp)$/.test(photoPath.slice(folder.length))) {
        throw httpError(403, 'This photo does not belong to you and this attendance session.');
      }
      const { rows: [file] } = await client.query(`
        SELECT metadata->>'mimetype' AS type, (metadata->>'size')::bigint AS size
        FROM storage.objects WHERE bucket_id = $1 AND name = $2`, [PHOTO_BUCKET, photoPath]);
      if (!file) throw httpError(400, 'The photo was not uploaded. Please try again.');
      if (!PHOTO_TYPES.includes(file.type) || !(file.size > 0) || file.size > MAX_PHOTO_BYTES) {
        throw httpError(400, 'The photo must be a JPEG, PNG or WebP image of up to 2 MB.');
      }

      const { rows: [record] } = await client.query(`
        SELECT id, status FROM public.meeting_attendance
        WHERE attendance_session_id = $1 AND user_id = $2 FOR UPDATE`, [sessionId, user.id]);
      if (!record) throw httpError(403, 'You are not expected at this meeting.');
      if (record.status !== 'UNMARKED') throw httpError(409, 'Your attendance is already recorded.');

      await client.query(`
        UPDATE public.meeting_attendance
        SET status = 'PRESENT', marked_by = $2, marked_at = now(), submitted_at = now(), photo_path = $3,
            photo_consent_at = now(), submission_method = 'CAMERA_CAPTURE', updated_at = now()
        WHERE id = $1`, [record.id, user.id, photoPath]);
      await client.query(`
        INSERT INTO public.meeting_attendance_history (attendance_id, meeting_id, user_id, previous_status, new_status, changed_by, correction_note)
        VALUES ($1, $2, $3, 'UNMARKED', 'PRESENT', $3, 'Marked present with a photo.')`, [record.id, session.meeting_id, user.id]);
      return { success: true };
    });
  },

  /** Everyone expected at a meeting or already recorded for it, with the totals. */
  async getMeetingAttendance(meetingId, user) {
    requireLeader(user);
    await closeExpiredSessions();
    const [{ rows: [meeting] }, { rows: people }] = await Promise.all([
      query(`
        SELECT m.id, m.title, m.start_time AS "startTime", m.status,
          now() BETWEEN m.start_time - interval '15 minutes' AND m.end_time AS "isOn",
          CASE WHEN s.id IS NOT NULL THEN jsonb_build_object('id', s.id, 'status', s.status, 'startedAt', s.started_at, 'secondsLeft', ${SECONDS_LEFT}) END AS session
        FROM public.meetings m LEFT JOIN public.meeting_attendance_sessions s ON s.meeting_id = m.id
        WHERE m.id = $1`, [meetingId]),
      query(`
        SELECT p.id, p.full_name, p.email, p.role, p.avatar_url, COALESCE(a.status, 'UNMARKED') AS status,
          a.submission_method AS method, a.submitted_at AS "submittedAt", a.marked_at AS "markedAt",
          a.correction_note AS note, marker.full_name AS "markedBy",
          CASE WHEN $2 THEN a.photo_path END AS "photoPath"
        FROM public.meetings m
        JOIN public.profiles p ON true
        LEFT JOIN public.meeting_attendance a ON a.meeting_id = m.id AND a.user_id = p.id
        LEFT JOIN public.profiles marker ON marker.id = a.marked_by
        WHERE m.id = $1 AND (a.id IS NOT NULL OR ${IS_EXPECTED})
        ORDER BY p.full_name`, [meetingId, user.role === 'FOUNDER'])
    ]);
    if (!meeting) throw httpError(404, 'Meeting not found.');
    const { session, ...details } = meeting;
    return { meeting: details, session, counts: countStatuses(people), people };
  },

  /** Marks people on their behalf, during or after the photo window. Every change is kept in the history. */
  async markAttendance(meetingId, records, actor) {
    requireLeader(actor);
    if (!Array.isArray(records) || !records.length) throw httpError(400, 'Choose at least one person.');
    const { people } = await this.getMeetingAttendance(meetingId, actor);
    const known = new Map(people.map((person) => [person.id, person]));

    const changes = records.map(({ userId, status, note = '' }) => {
      if (!known.has(userId)) throw httpError(400, 'Someone in this list is not expected at the meeting.');
      if (!STATUSES.includes(status)) throw httpError(400, 'Choose Present, Absent or Not marked.');
      if (typeof note !== 'string' || note.length > MAX_NOTE_LENGTH) throw httpError(400, `A note can have up to ${MAX_NOTE_LENGTH} characters.`);
      if (userId === actor.id) throw httpError(403, 'Mark your own attendance with a photo, or ask the Founder.');
      return { userId, status, note: note.trim() || null };
    });

    await transaction(async (client) => {
      for (const { userId, status, note } of changes) {
        const { rows: [previous] } = await client.query(
          'SELECT status FROM public.meeting_attendance WHERE meeting_id = $1 AND user_id = $2 FOR UPDATE', [meetingId, userId]);
        const { rows: [saved] } = await client.query(`
          INSERT INTO public.meeting_attendance (meeting_id, user_id, status, marked_by, marked_at, correction_note, submission_method)
          VALUES ($1, $2, $3, $4, now(), $5, 'ON_BEHALF')
          ON CONFLICT (meeting_id, user_id) DO UPDATE SET status = EXCLUDED.status, marked_by = EXCLUDED.marked_by,
            marked_at = now(), correction_note = EXCLUDED.correction_note, submission_method = EXCLUDED.submission_method, updated_at = now()
          RETURNING id`, [meetingId, userId, status, actor.id, note]);
        await client.query(`
          INSERT INTO public.meeting_attendance_history (attendance_id, meeting_id, user_id, previous_status, new_status, changed_by, correction_note)
          VALUES ($1, $2, $3, $4, $5, $6, $7)`, [saved.id, meetingId, userId, previous?.status || 'UNMARKED', status, actor.id, note]);
      }
      await client.query(`
        INSERT INTO public.meeting_notifications (meeting_id, recipient_id, type, title, message)
        SELECT m.id, a.user_id, 'ATTENDANCE_RECORDED', 'Attendance recorded',
          'You were marked ' || lower(a.status) || ' for "' || m.title || '".'
        FROM public.meetings m JOIN public.meeting_attendance a ON a.meeting_id = m.id
        WHERE m.id = $1 AND a.user_id = ANY($2::uuid[]) AND a.status <> 'UNMARKED'`, [meetingId, changes.map((change) => change.userId)]);
    });
    return this.getMeetingAttendance(meetingId, actor);
  },

  /** A person's own record for every meeting where attendance was taken. */
  async getMyAttendance(user) {
    await closeExpiredSessions();
    const { rows: history } = await query(`
      SELECT m.id AS "meetingId", m.title, m.start_time AS "startTime", a.status, a.marked_at AS "markedAt",
        a.submission_method AS method, a.correction_note AS note, a.photo_path AS "photoPath", marker.full_name AS "markedBy"
      FROM public.meeting_attendance a
      JOIN public.meetings m ON m.id = a.meeting_id
      LEFT JOIN public.profiles marker ON marker.id = a.marked_by
      WHERE a.user_id = $1 ORDER BY m.start_time DESC`, [user.id]);
    return { counts: countStatuses(history), history };
  },

  /** Totals over all meetings with attendance, per meeting and per person. `to` is exclusive. */
  async getReports({ from, to } = {}, user) {
    requireLeader(user);
    for (const value of [from, to]) {
      if (value && (!DATE.test(value) || Number.isNaN(Date.parse(value)))) throw httpError(400, 'Choose a valid date.');
    }
    await closeExpiredSessions();
    const { rows: records } = await query(`
      SELECT m.id AS "meetingId", m.title, m.start_time AS "startTime", s.started_at AS "startedAt",
        p.id AS "userId", p.full_name AS name, p.email, p.avatar_url AS "avatarUrl",
        a.status, a.submission_method AS method, a.marked_at AS "markedAt", a.correction_note AS note, marker.full_name AS "markedBy"
      FROM public.meeting_attendance a
      JOIN public.meetings m ON m.id = a.meeting_id
      JOIN public.profiles p ON p.id = a.user_id
      LEFT JOIN public.meeting_attendance_sessions s ON s.meeting_id = m.id
      LEFT JOIN public.profiles marker ON marker.id = a.marked_by
      WHERE ($1::timestamptz IS NULL OR m.start_time >= $1) AND ($2::timestamptz IS NULL OR m.start_time < $2)
      ORDER BY m.start_time DESC, p.full_name`, [from || null, to || null]);

    const meetings = [...groupBy(records, 'meetingId').values()].map((rows) => {
      const { meetingId, title, startTime, startedAt } = rows[0];
      return { meetingId, title, startTime, startedAt, ...countStatuses(rows) };
    });
    const people = [...groupBy(records, 'userId').values()].map((rows) => {
      const { userId, name, email, avatarUrl } = rows[0];
      return { userId, name, email, avatarUrl, ...countStatuses(rows) };
    }).sort((a, b) => a.name.localeCompare(b.name));
    return {
      totals: { sessions: meetings.filter((meeting) => meeting.startedAt).length, meetings: meetings.length, ...countStatuses(records) },
      meetings, people, records
    };
  }
};
