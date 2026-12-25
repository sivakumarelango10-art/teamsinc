import { query, transaction } from '../db.js';
import { isTimeZone } from '../../src/utils/schedule.js';
import { httpError } from '../utils/httpError.js';

const MAX_LISTED = 300;
const MAX_SESSIONS = 30;
const STARTING_SOON_MS = 15 * 60 * 1000;
const RESPONSES = ['ACCEPTED', 'DECLINED', 'TENTATIVE'];

/** Whether a person (viewer) may see a meeting (m). private.can_view_meeting is the same rule in the database. */
const IS_VISIBLE = `(
  viewer.role IN ('FOUNDER', 'ADMIN')
  OR m.visibility = 'ALL'
  OR m.created_by = viewer.id
  OR (m.visibility LIKE 'LEADERSHIP%' AND viewer.role = 'FOUNDING_ADVISOR')
  OR (m.visibility LIKE 'DEPARTMENT%' AND EXISTS (
    SELECT 1 FROM public.department_members dm WHERE dm.department_id = m.department_id AND dm.user_id = viewer.id))
  OR EXISTS (SELECT 1 FROM public.meeting_participants mp WHERE mp.meeting_id = m.id AND mp.profile_id = viewer.id)
)`;

/** The meetings the person in $1 may see. Only the Founder and Admins get the number of answers. */
const SELECT_MEETINGS = `
  SELECT m.id, m.series_id AS "seriesId", m.title, m.description, m.agenda, m.start_time AS "startTime", m.end_time AS "endTime",
    m.timezone, m.meeting_link AS "meetingLink", m.meeting_type AS "meetingType", m.is_weekly_meeting AS "isWeeklyMeeting",
    m.status, m.cancellation_reason AS "cancellationReason", m.visibility, m.department_id AS "departmentId",
    json_build_object('id', c.id, 'full_name', c.full_name, 'role', c.role, 'avatar_url', c.avatar_url) AS creator,
    (SELECT mp.status FROM public.meeting_participants mp WHERE mp.meeting_id = m.id AND mp.profile_id = viewer.id) AS "myResponse",
    CASE WHEN viewer.role IN ('FOUNDER', 'ADMIN') THEN (
      SELECT json_object_agg(answers.status, answers.people) FROM (
        SELECT mp.status, count(*)::int AS people FROM public.meeting_participants mp WHERE mp.meeting_id = m.id GROUP BY mp.status
      ) answers) END AS responses
  FROM public.meetings m
  JOIN public.profiles viewer ON viewer.id = $1
  LEFT JOIN public.profiles c ON c.id = m.created_by
  WHERE ${IS_VISIBLE}`;

/** Links open in everyone's browser, so only plain https addresses are accepted. */
export function validateMeetingUrl(url) {
  const link = typeof url === 'string' ? url.trim() : '';
  if (!link) return { valid: false, error: 'Meeting URL is required.' };
  if (!link.startsWith('https://')) return { valid: false, error: 'Meeting URL must begin with secure "https://".' };
  if (!URL.canParse(link) || !new URL(link).hostname.includes('.')) return { valid: false, error: 'The meeting link is not a valid address.' };
  return { valid: true, url: link };
}

export function computeMeetingStatus({ status, start_time, end_time }, now = new Date()) {
  if (status !== 'SCHEDULED') return status;
  const start = new Date(start_time).getTime();
  if (now >= new Date(end_time)) return 'COMPLETED';
  if (now >= start) return 'LIVE';
  return now >= start - STARTING_SOON_MS ? 'STARTING_SOON' : 'SCHEDULED';
}

const withStatus = (meeting) => ({
  ...meeting,
  computedStatus: computeMeetingStatus({ status: meeting.status, start_time: meeting.startTime, end_time: meeting.endTime })
});

export async function checkMeetingOverlap(startTime, endTime, excludeMeetingId = null) {
  const { rows: conflicts } = await query(`
    SELECT id, title, start_time AS "startTime", end_time AS "endTime" FROM public.meetings
    WHERE status <> 'CANCELLED' AND start_time < $2 AND end_time > $1 AND id IS DISTINCT FROM $3::uuid
    ORDER BY start_time LIMIT 5`, [startTime, endTime, excludeMeetingId]);
  return { hasOverlap: conflicts.length > 0, conflicts };
}

/** Checks a complete meeting and returns its database columns. Only a discussion in the room has no link. */
function toColumns(input, { needsLink = true } = {}) {
  const text = (value) => (typeof value === 'string' ? value.trim() : '');
  const title = text(input.title);
  if (!title) throw httpError(400, 'Meeting title is required.');

  const [start, end] = [input.startTime, input.endTime].map((time) => new Date(time ?? NaN));
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw httpError(400, 'A valid start and end time are required.');
  if (end <= start) throw httpError(400, 'Meeting end time must be later than start time.');

  const link = needsLink || input.meetingLink ? validateMeetingUrl(input.meetingLink) : { valid: true, url: null };
  if (!link.valid) throw httpError(400, link.error);

  const visibility = input.visibility || 'ALL';
  const departmentId = visibility.startsWith('DEPARTMENT') ? input.departmentId || null : null;
  if (visibility.startsWith('DEPARTMENT') && !departmentId) throw httpError(400, 'Choose the department this meeting is for.');

  const meetingType = input.meetingType || 'GENERAL';
  return {
    title,
    description: text(input.description),
    agenda: text(input.agenda),
    start_time: start.toISOString(),
    end_time: end.toISOString(),
    timezone: input.timezone || 'UTC',
    meeting_link: link.url,
    meeting_type: meetingType,
    visibility,
    department_id: departmentId,
    is_weekly_meeting: Boolean(input.isWeeklyMeeting ?? meetingType === 'WEEKLY')
  };
}

async function insert(client, table, columns) {
  const names = Object.keys(columns);
  const { rows: [row] } = await client.query(
    `INSERT INTO public.${table} (${names.join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
    Object.values(columns)
  );
  return row.id;
}

async function insertMeeting(client, input, creator, seriesId = null) {
  const columns = toColumns(input);
  const participants = [...new Set(input.participantIds || [])];
  if (columns.visibility.startsWith('INVITED') && !participants.length) throw httpError(400, 'Choose who is invited to this meeting.');

  const id = await insert(client, 'meetings', { ...columns, series_id: seriesId, created_by: creator.id });
  if (participants.length) {
    await client.query(`
      INSERT INTO public.meeting_participants (meeting_id, profile_id)
      SELECT $1, p.id FROM public.profiles p WHERE p.id = ANY($2::uuid[]) AND p.is_active`, [id, participants]);
  }
  return id;
}

/** Tells everyone who can see the meeting, except the person who changed it. */
function notify(client, meetingId, actor, type, title, message) {
  return client.query(`
    INSERT INTO public.meeting_notifications (meeting_id, recipient_id, type, title, message)
    SELECT m.id, viewer.id, $3, $4, $5
    FROM public.meetings m CROSS JOIN public.profiles viewer
    WHERE m.id = $1 AND viewer.is_active AND viewer.id <> $2 AND ${IS_VISIBLE}`, [meetingId, actor.id, type, title, message]);
}

export const formatTime = ({ startTime, timezone }) => new Date(startTime).toLocaleString('en-US', {
  timeZone: timezone || 'UTC', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short'
});

// The three functions with a client are for a transaction of the caller, who has checked the role.
export async function saveNewMeeting(client, input, creator) {
  const id = await insertMeeting(client, input, creator);
  await notify(client, id, creator, 'NEW_MEETING', `New meeting: ${input.title.trim()}`,
    `${creator.full_name} scheduled "${input.title.trim()}" for ${formatTime(input)}.`);
  return id;
}

export async function createMeeting(input, creator) {
  return getMeetingById(await transaction((client) => saveNewMeeting(client, input, creator)), creator);
}

/** Schedules several sessions, or the dates of a recurring meeting. Either all of them are saved or none. */
export async function createMultipleSessions(input, creator) {
  const rule = input.recurrenceRule;
  const seriesTitle = typeof input.seriesTitle === 'string' ? input.seriesTitle.trim() : '';
  if (!seriesTitle) throw httpError(400, 'A title for the series is required.');

  const sessions = rule
    ? expandRecurrence(rule, input.timezone).map((times, i) => ({ ...times, title: `${seriesTitle} (${i + 1})`, meetingLink: rule.meetingLink }))
    : input.sessions || [];
  if (!sessions.length || sessions.length > MAX_SESSIONS) throw httpError(400, `A series needs between 1 and ${MAX_SESSIONS} sessions.`);
  const complete = sessions.map((session) => ({ ...input, ...session }));
  const common = toColumns(complete[0]);

  const { seriesId, ids } = await transaction(async (client) => {
    const id = await insert(client, 'meeting_series', {
      title: seriesTitle,
      description: common.description,
      meeting_link: common.meeting_link,
      meeting_type: common.meeting_type,
      timezone: common.timezone,
      visibility: common.visibility,
      department_id: common.department_id,
      is_weekly_meeting: common.is_weekly_meeting,
      ...(rule && { recurrence_rule: JSON.stringify(rule) }),
      created_by: creator.id
    });
    const meetingIds = [];
    for (const session of complete) meetingIds.push(await insertMeeting(client, session, creator, id));
    await notify(client, meetingIds[0], creator, 'NEW_MEETING', `New meetings: ${seriesTitle}`,
      `${creator.full_name} scheduled ${meetingIds.length} sessions of "${seriesTitle}", starting ${formatTime(complete[0])}.`);
    return { seriesId: id, ids: meetingIds };
  });
  const { rows } = await query(`${SELECT_MEETINGS} AND m.id = ANY($2::uuid[]) ORDER BY m.start_time`, [creator.id, ids]);
  return { series: { id: seriesId, title: seriesTitle }, meetings: rows.map(withStatus), count: rows.length };
}

/** How far a time zone is ahead of UTC at a moment. */
function zoneOffset(date, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric'
  }).formatToParts(date).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - Math.floor(date.getTime() / 1000) * 1000;
}

/** Whether this is a time such as '2026-01-31T16:00' on a day that exists. */
export const isLocalTime = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(`${value}Z`)) && new Date(`${value}Z`).toISOString().startsWith(value);

/** The moment a clock in a time zone shows this time, e.g. '2026-01-31T16:00'. */
export function atLocalTime(local, timeZone) {
  const wall = new Date(`${local}Z`);
  const guess = new Date(wall.getTime() - zoneOffset(wall, timeZone));
  return new Date(wall.getTime() - zoneOffset(guess, timeZone));
}

/** The dates of a recurring meeting. Weekdays and the time of day are those of the meeting's own time zone. */
export function expandRecurrence({ frequency, daysOfWeek, count, initialStartTime, initialEndTime }, timeZone = 'UTC') {
  const [start, end] = [initialStartTime, initialEndTime].map((time) => new Date(time ?? NaN));
  if (!(end > start)) throw httpError(400, 'Meeting end time must be later than start time.');
  if (!isTimeZone(timeZone)) throw httpError(400, 'This time zone does not exist.');
  if (frequency === 'WEEKLY' && daysOfWeek != null && !(Array.isArray(daysOfWeek) && daysOfWeek.every((day) => Number.isInteger(day) && day >= 0 && day <= 6))) {
    throw httpError(400, 'Weekdays are numbers from 0 (Sunday) to 6 (Saturday).');
  }
  const wanted = Math.min(MAX_SESSIONS, Math.max(1, Number(count) || 1));

  // Wall-clock times, kept in the UTC fields of a date.
  const first = new Date(start.getTime() + zoneOffset(start, timeZone));
  const weekdays = { WEEKDAYS: [1, 2, 3, 4, 5], WEEKLY: daysOfWeek?.length ? daysOfWeek : [first.getUTCDay()] }[frequency];
  const matches = (day) => (frequency === 'MONTHLY' ? day.getUTCDate() === first.getUTCDate() : !weekdays || weekdays.includes(day.getUTCDay()));

  const sessions = [];
  for (const day = new Date(first); sessions.length < wanted; day.setUTCDate(day.getUTCDate() + 1)) {
    if (!matches(day)) continue;
    const startTime = atLocalTime(day.toISOString().slice(0, -1), timeZone);
    sessions.push({ startTime: startTime.toISOString(), endTime: new Date(startTime.getTime() + (end - start)).toISOString() });
  }
  return sessions;
}

/** The meeting, or a 404 that does not tell whether it exists. */
export async function getMeetingById(id, viewer, run = query) {
  const { rows: [meeting] } = await run(`${SELECT_MEETINGS} AND m.id = $2`, [viewer.id, id]);
  if (!meeting) throw httpError(404, 'Meeting not found or you lack permission to view it.');
  return withStatus(meeting);
}

/** The newest meetings, in the order they take place. */
export async function listMeetings(viewer) {
  const { rows } = await query(`${SELECT_MEETINGS} ORDER BY m.start_time DESC LIMIT ${MAX_LISTED}`, [viewer.id]);
  return rows.reverse().map(withStatus);
}

/** Counts of the meetings this person can see. "Today" is the day in their own time zone. */
export async function getMeetingStats(viewer, timezone = 'UTC') {
  const { rows: [counts] } = await query(`
    SELECT count(*)::int AS "totalMeetings",
      count(*) FILTER (WHERE active AND (m.start_time AT TIME ZONE $2)::date = (now() AT TIME ZONE $2)::date)::int AS "scheduledToday",
      count(*) FILTER (WHERE m.status = 'SCHEDULED' AND m.start_time > now())::int AS "upcomingMeetings",
      count(*) FILTER (WHERE m.status = 'SCHEDULED' AND m.start_time > now() AND m.start_time <= now() + interval '15 minutes')::int AS "startingSoon",
      count(*) FILTER (WHERE m.status = 'SCHEDULED' AND m.start_time <= now() AND m.end_time > now())::int AS "currentlyLive",
      count(*) FILTER (WHERE m.status = 'COMPLETED' OR (active AND m.end_time <= now()))::int AS "completedMeetings",
      count(*) FILTER (WHERE NOT active)::int AS "cancelledMeetings"
    FROM public.meetings m
    JOIN public.profiles viewer ON viewer.id = $1
    CROSS JOIN LATERAL (SELECT m.status <> 'CANCELLED' AS active) state
    WHERE ${IS_VISIBLE}`, [viewer.id, timezone]);
  const { rows: [next] } = await query(
    `${SELECT_MEETINGS} AND m.status = 'SCHEDULED' AND m.start_time > now() ORDER BY m.start_time LIMIT 1`, [viewer.id]);
  return { ...counts, nextMeeting: next ? withStatus(next) : null };
}

/** Who a meeting is for is settled when it is scheduled. */
export async function saveMeetingChanges(client, current, { visibility: _visibility, departmentId: _departmentId, ...changes }, user) {
  const { id } = current;
  const columns = toColumns({ ...current, ...changes }, { needsLink: Boolean(current.meetingLink) });
  const names = Object.keys(columns);
  await client.query(
    `UPDATE public.meetings SET ${names.map((name, i) => `${name} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`,
    [id, ...Object.values(columns)]
  );
  const moved = [[current.startTime, columns.start_time], [current.endTime, columns.end_time]].some(([a, b]) => new Date(a).getTime() !== new Date(b).getTime());
  if (moved) {
    await notify(client, id, user, 'TIME_CHANGED', `Meeting rescheduled: ${columns.title}`,
      `"${columns.title}" now starts ${formatTime({ startTime: columns.start_time, timezone: columns.timezone })}.`);
  } else if (columns.meeting_link !== current.meetingLink) {
    await notify(client, id, user, 'LINK_CHANGED', `Meeting link updated: ${columns.title}`, `"${columns.title}" has a new meeting link.`);
  }
}

export async function updateMeeting(id, changes, user) {
  const current = await getMeetingById(id, user);
  await transaction((client) => saveMeetingChanges(client, current, changes, user));
  return getMeetingById(id, user);
}

export async function saveCancellation(client, meeting, reason, user) {
  const why = typeof reason === 'string' ? reason.trim() : '';
  await client.query(`
    UPDATE public.meetings SET status = 'CANCELLED', cancellation_reason = $2, cancelled_at = now(), cancelled_by = $3, updated_at = now()
    WHERE id = $1`, [meeting.id, why || null, user.id]);
  // Open attendance ends here. Left to expire, it would record everybody who had not answered as absent.
  await client.query(`
    WITH ended AS (
      UPDATE public.meeting_attendance_sessions SET status = 'CLOSED', closed_at = now() WHERE meeting_id = $1 AND status = 'OPEN' RETURNING id)
    UPDATE public.meeting_attendance a SET updated_at = now() FROM ended WHERE a.attendance_session_id = ended.id`, [meeting.id]); // tells their open pages
  await notify(client, meeting.id, user, 'CANCELLED', `Meeting cancelled: ${meeting.title}`,
    `"${meeting.title}" on ${formatTime(meeting)} was cancelled.${why ? ` Reason: ${why}` : ''}`);
}

export async function cancelMeeting(id, reason, user) {
  const meeting = await getMeetingById(id, user);
  if (meeting.status === 'CANCELLED') return meeting;
  await transaction((client) => saveCancellation(client, meeting, reason, user));
  return getMeetingById(id, user);
}

/** Invitations, notifications and attendance are removed with the meeting. */
export async function deleteMeeting(id) {
  const { rowCount } = await query('DELETE FROM public.meetings WHERE id = $1', [id]);
  if (!rowCount) throw httpError(404, 'Meeting not found.');
}

export async function respondToInvitation(meetingId, user, response, run = query) {
  if (!RESPONSES.includes(response)) throw httpError(400, `The answer must be one of: ${RESPONSES.join(', ')}.`);
  const { status } = await getMeetingById(meetingId, user, run);
  if (status !== 'SCHEDULED') throw httpError(409, 'This meeting is over or was cancelled.');
  await run(`
    INSERT INTO public.meeting_participants (meeting_id, profile_id, status) VALUES ($1, $2, $3)
    ON CONFLICT (meeting_id, profile_id) DO UPDATE SET status = EXCLUDED.status, updated_at = now()`, [meetingId, user.id, response]);
  return getMeetingById(meetingId, user, run);
}

export async function listNotifications(user) {
  const { rows } = await query(`
    SELECT id, title, message, is_read, created_at FROM public.meeting_notifications
    WHERE recipient_id = $1 ORDER BY created_at DESC LIMIT 50`, [user.id]);
  return rows;
}

export async function markNotificationAsRead(id, user) {
  const { rowCount } = await query(
    'UPDATE public.meeting_notifications SET is_read = true, read_at = now() WHERE id = $1 AND recipient_id = $2', [id, user.id]);
  if (!rowCount) throw httpError(404, 'Notification not found.');
}
