import { query, transaction } from '../db.js';
import { httpError } from '../utils/httpError.js';

const PHOTO_BUCKET = 'weekly-attendance-photos';
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const STATUSES = ['PRESENT', 'ABSENT', 'UNMARKED'];
const MAX_NOTE_LENGTH = 500;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_CHOICES = 500;
const DATE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z)?$/;

/** Who is expected at a meeting (m): the Admins and Members (p) it is open to. */
const CAN_BE_MARKED = "p.is_active AND p.role IN ('ADMIN', 'MEMBER')";
const IS_EXPECTED = `
  ${CAN_BE_MARKED} AND (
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

function checkIds(ids, message) {
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX_CHOICES || !ids.every((id) => typeof id === 'string' && UUID.test(id))) {
    throw httpError(400, message);
  }
  return [...new Set(ids.map((id) => id.toLowerCase()))];
}

/** The ids of these people, or an error that names who cannot be marked. */
async function findMembers(client, ids) {
  const wanted = checkIds(ids, 'Choose at least one person.');
  const { rows } = await client.query(`SELECT p.id, p.full_name AS name, ${CAN_BE_MARKED} AS ok FROM public.profiles p WHERE p.id = ANY($1::uuid[])`, [wanted]);
  const refused = rows.filter((person) => !person.ok).map((person) => person.name);
  if (refused.length) throw httpError(400, `Attendance is for active Members and Admins. Remove: ${refused.join(', ')}.`);
  if (rows.length !== wanted.length) throw httpError(400, 'Someone you chose is no longer in the workspace. Reload the page and choose again.');
  return wanted;
}

/** The people an audience { type: ALL | MEMBERS | DEPARTMENTS, ids } stands for right now, each once. */
async function findAudience(client, { type, ids } = {}) {
  if (type === 'MEMBERS') return findMembers(client, ids);
  if (type === 'DEPARTMENTS') {
    const departments = checkIds(ids, 'Choose at least one department.');
    const { rows: [{ found }] } = await client.query('SELECT count(*)::int AS found FROM public.departments WHERE id = ANY($1::uuid[])', [departments]);
    if (found !== departments.length) throw httpError(400, 'A department you chose no longer exists. Reload the page and choose again.');
    const { rows } = await client.query(`
      SELECT DISTINCT p.id FROM public.department_members dm JOIN public.profiles p ON p.id = dm.user_id
      WHERE dm.department_id = ANY($1::uuid[]) AND ${CAN_BE_MARKED}`, [departments]);
    return rows.map((person) => person.id);
  }
  if (type === 'ALL') return (await client.query(`SELECT p.id FROM public.profiles p WHERE ${CAN_BE_MARKED}`)).rows.map((person) => person.id);
  throw httpError(400, 'Choose who is expected: everyone, single people or departments.');
}

/** Lets people open a meeting they are marked for when it was not open to them already. */
const inviteToMeeting = (client, meetingId, people) => client.query(`
  INSERT INTO public.meeting_participants (meeting_id, profile_id)
  SELECT m.id, p.id FROM public.meetings m JOIN public.profiles p ON p.id = ANY($2::uuid[])
  WHERE m.id = $1 AND NOT (${IS_EXPECTED})
  ON CONFLICT (meeting_id, profile_id) DO NOTHING`, [meetingId, people]);

const announceSession = (client, meeting, session, people) => client.query(`
  INSERT INTO public.meeting_notifications (meeting_id, recipient_id, type, title, message, metadata)
  SELECT $1, unnest($2::uuid[]), 'ATTENDANCE_OPENED', 'Attendance is open', $3, $4::jsonb`, [
  meeting.id, people,
  `Mark your attendance for "${meeting.title}" with a photo before the five minutes are over.`,
  JSON.stringify({ attendanceSessionId: session.id, expiresAt: session.expiresAt })
]);

/** Opens the window. `people` is fixed from here on: later changes to departments or accounts do not touch it. */
async function openSession(client, meeting, founder, { verifiedAt, method }, people) {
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
    SELECT $1, person, $2 FROM unnest($3::uuid[]) AS person
    ON CONFLICT (meeting_id, user_id) DO UPDATE SET attendance_session_id = EXCLUDED.attendance_session_id, updated_at = now()
      WHERE meeting_attendance.status = 'UNMARKED'
    RETURNING user_id`, [meeting.id, session.id, people]);
  if (!waiting.length) throw httpError(409, 'Nobody has to mark attendance for this meeting.');

  await inviteToMeeting(client, meeting.id, people);
  await announceSession(client, meeting, session, waiting.map((row) => row.user_id));
  return { meetingId: meeting.id, session, waiting: waiting.length };
}

function requireFounder(user) {
  if (user?.role !== 'FOUNDER') throw httpError(403, 'Only the Founder can start, change or stop attendance.');
}

/** Locks an open window, so that it cannot be closed or answered at the same moment. */
async function lockOpenSession(client, sessionId) {
  const { rows: [session] } = await client.query(`
    SELECT s.id, s.meeting_id, s.expires_at AS "expiresAt", m.title, s.status = 'OPEN' AND s.expires_at > now() AS is_open
    FROM public.meeting_attendance_sessions s JOIN public.meetings m ON m.id = s.meeting_id
    WHERE s.id = $1 FOR UPDATE OF s`, [sessionId]);
  if (!session) throw httpError(404, 'This attendance session does not exist.');
  if (!session.is_open) throw httpError(409, 'This attendance is already closed.');
  return session;
}

function requireFounderVerification(founder, verification) {
  requireFounder(founder);
  if (!verification?.verifiedAt || !verification.method) {
    throw httpError(403, 'A recent Founder verification is required.', 'FOUNDER_MFA_REQUIRED');
  }
}

export const attendanceService = {
  /** Opens the five-minute photo window for a meeting: for the people it is open to, or for another audience. */
  async startSession(meetingId, founder, verification, audience = null) {
    requireFounderVerification(founder, verification);
    return transaction(async (client) => {
      const { rows: [meeting] } = await client.query(`
        SELECT id, title, status, now() BETWEEN start_time - interval '15 minutes' AND end_time AS is_on
        FROM public.meetings WHERE id = $1 FOR UPDATE`, [meetingId]);
      if (!meeting) throw httpError(404, 'Meeting not found.');
      if (meeting.status === 'CANCELLED') throw httpError(409, 'This meeting was cancelled.');
      if (!meeting.is_on) throw httpError(409, 'Attendance can be started from 15 minutes before a meeting until it ends.');
      const people = audience ? await findAudience(client, audience) : (await client.query(`
        SELECT p.id FROM public.meetings m JOIN public.profiles p ON ${IS_EXPECTED} WHERE m.id = $1`, [meetingId])).rows.map((person) => person.id);
      return openSession(client, meeting, founder, verification, people);
    });
  },

  /** Records an unplanned discussion that is happening now and opens attendance for it. */
  async startDiscussion({ title, audience }, founder, verification) {
    requireFounderVerification(founder, verification);
    const name = typeof title === 'string' ? title.trim() : '';
    if (!name || name.length > 120) throw httpError(400, 'Enter a title of up to 120 characters.');
    return transaction(async (client) => {
      // One start at a time: a second click waits here and then finds the first one.
      await client.query("SELECT pg_advisory_xact_lock(hashtext('attendance:' || $1::text))", [founder.id]);
      const { rows: running } = await client.query(`
        SELECT 1 FROM public.meeting_attendance_sessions s JOIN public.meetings m ON m.id = s.meeting_id
        WHERE s.started_by = $1 AND s.status = 'OPEN' AND s.expires_at > now() AND m.title = $2`, [founder.id, name]);
      if (running.length) throw httpError(409, `Attendance for "${name}" is already open.`);

      const people = await findAudience(client, audience || {});
      const departmentId = audience.type === 'DEPARTMENTS' && audience.ids.length === 1 ? audience.ids[0] : null;
      const visibility = audience.type === 'ALL' ? 'ALL' : departmentId ? 'DEPARTMENT' : 'INVITED';
      const { rows: [meeting] } = await client.query(`
        INSERT INTO public.meetings (title, start_time, end_time, visibility, department_id, created_by)
        VALUES ($1, now(), now() + interval '1 hour', $2, $3, $4) RETURNING id, title`,
      [name, visibility, departmentId, founder.id]);
      return openSession(client, meeting, founder, verification, people);
    });
  },

  /** Adds people to an open window or takes them out, as long as they have no result. */
  async changePeople(sessionId, { add = [], remove = [] } = {}, founder) {
    requireFounder(founder);
    const meetingId = await transaction(async (client) => {
      const session = await lockOpenSession(client, sessionId);
      if (Array.isArray(remove) && !remove.length && Array.isArray(add) && !add.length) throw httpError(400, 'Choose at least one person.');
      if (add?.length !== 0) {
        const { rows: added } = await client.query(`
          INSERT INTO public.meeting_attendance (meeting_id, user_id, attendance_session_id)
          SELECT $1, person, $2 FROM unnest($3::uuid[]) AS person
          ON CONFLICT (meeting_id, user_id) DO NOTHING RETURNING user_id`, [session.meeting_id, session.id, await findMembers(client, add)]);
        const people = added.map((row) => row.user_id);
        await inviteToMeeting(client, session.meeting_id, people);
        await announceSession(client, { id: session.meeting_id, title: session.title }, session, people);
      }
      if (remove?.length !== 0) {
        const people = checkIds(remove, 'Choose at least one person.');
        const { rowCount } = await client.query(`
          DELETE FROM public.meeting_attendance a WHERE a.meeting_id = $1 AND a.user_id = ANY($2::uuid[]) AND a.status = 'UNMARKED'
            AND NOT EXISTS (SELECT 1 FROM public.meeting_attendance_history h WHERE h.attendance_id = a.id)`, [session.meeting_id, people]);
        if (rowCount !== people.length) throw httpError(409, 'Someone you want to remove already has a result, or is not in this list.');
        const { rows: left } = await client.query('SELECT 1 FROM public.meeting_attendance WHERE meeting_id = $1 LIMIT 1', [session.meeting_id]);
        if (!left.length) throw httpError(409, 'At least one person has to stay. Stop attendance instead.');
      }
      return session.meeting_id;
    });
    return this.getMeetingAttendance(meetingId, founder);
  },

  /** Closes the window before its five minutes are over. Everyone without a result is absent. */
  async stopSession(sessionId, founder) {
    requireFounder(founder);
    const meetingId = await transaction(async (client) => {
      const session = await lockOpenSession(client, sessionId);
      const note = 'Marked absent: the Founder closed early, before this person had answered.';
      await client.query("UPDATE public.meeting_attendance_sessions SET status = 'CLOSED', closed_at = now() WHERE id = $1", [session.id]);
      await client.query(`
        WITH absent AS (
          UPDATE public.meeting_attendance SET status = 'ABSENT', marked_at = now(), marked_by = NULL, correction_note = $2, updated_at = now()
          WHERE attendance_session_id = $1 AND status = 'UNMARKED' RETURNING id, meeting_id, user_id)
        INSERT INTO public.meeting_attendance_history (attendance_id, meeting_id, user_id, previous_status, new_status, changed_by, correction_note)
        SELECT id, meeting_id, user_id, 'UNMARKED', 'ABSENT', $3, $2 FROM absent`, [session.id, note, founder.id]);
      return session.meeting_id;
    });
    return this.getMeetingAttendance(meetingId, founder);
  },

  /** The open window this person can answer, or null. One that still waits for them comes first, then the one that ends first. */
  async getActiveSession(user) {
    const { rows: [session] } = await query(`
      SELECT s.id, ${SECONDS_LEFT} AS "secondsLeft", m.id AS "meetingId", m.title AS "meetingTitle", a.status
      FROM public.meeting_attendance_sessions s
      JOIN public.meetings m ON m.id = s.meeting_id
      JOIN public.meeting_attendance a ON a.attendance_session_id = s.id AND a.user_id = $1
      WHERE s.status = 'OPEN' AND s.expires_at > now() AND m.status <> 'CANCELLED'
      ORDER BY (a.status = 'UNMARKED') DESC, s.expires_at LIMIT 1`, [user.id]);
    return session || null;
  },

  /** Marks the person present with a photo they have just uploaded. */
  async submitPhoto(sessionId, user, { photoPath, consent } = {}) {
    if (consent !== true) throw httpError(400, 'Agree to the use of your photo to mark your attendance.');
    if (typeof photoPath !== 'string') throw httpError(400, 'The attendance photo is missing.');

    return transaction(async (client) => {
      // Shared, so that people do not wait for each other. Stopping and closing the session still wait for them.
      const { rows: [session] } = await client.query(`
        SELECT s.meeting_id, s.status = 'OPEN' AND s.expires_at > now() AND m.status <> 'CANCELLED' AS is_open
        FROM public.meeting_attendance_sessions s JOIN public.meetings m ON m.id = s.meeting_id
        WHERE s.id = $1 FOR SHARE OF s`, [sessionId]);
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

  /** Everyone the window was opened for. Before that: everyone expected now or already recorded. */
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
        WHERE m.id = $1 AND (a.id IS NOT NULL OR (${IS_EXPECTED}
          AND NOT EXISTS (SELECT 1 FROM public.meeting_attendance_sessions s WHERE s.meeting_id = m.id)))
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
        // Somebody reset while the window is open can answer it, also when they were marked before it started.
        const { rows: [saved] } = await client.query(`
          INSERT INTO public.meeting_attendance (meeting_id, user_id, status, marked_by, marked_at, correction_note, submission_method)
          VALUES ($1, $2, $3, $4, now(), $5, 'ON_BEHALF')
          ON CONFLICT (meeting_id, user_id) DO UPDATE SET status = EXCLUDED.status, marked_by = EXCLUDED.marked_by,
            marked_at = now(), correction_note = EXCLUDED.correction_note, submission_method = EXCLUDED.submission_method, updated_at = now(),
            attendance_session_id = COALESCE(meeting_attendance.attendance_session_id, CASE WHEN EXCLUDED.status = 'UNMARKED' THEN (
              SELECT s.id FROM public.meeting_attendance_sessions s WHERE s.meeting_id = $1 AND s.status = 'OPEN' AND s.expires_at > now()) END)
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
        a.submission_method AS method, a.correction_note AS note, marker.full_name AS "markedBy"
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

/**
 * Background work: a photo is kept for a month, the attendance stays. The database queues the file
 * (migration 037), and the app of the Founder removes it. The privacy notice promises this.
 */
export const removeOldPhotos = async (client) => (await client.query(`
  UPDATE public.meeting_attendance SET photo_path = NULL
  WHERE photo_path IS NOT NULL AND submitted_at < now() - interval '1 month'`)).rowCount;
