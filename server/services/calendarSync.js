/**
 * Copies the meetings of TeamSinc into the Google calendars of people who want it, and makes Google Meet links.
 * It goes one way only. An event knows its meeting and a meeting its event, so nothing is created twice or sent back.
 */
import crypto from 'node:crypto';
import { query, transaction } from '../db.js';
import { appUrl } from '../utils/appUrl.js';
import { httpError } from '../utils/httpError.js';
import { readText } from '../utils/fields.js';
import { findConnection, operate } from './connectorService.js';
import { formatTime, getMeetingById, listMeetings, saveMeetingChanges, saveNewMeeting } from './meetingService.js';
import { isManager, record } from './workspaceService.js';

const MAX_CHANGES = 30;
const AHEAD_MS = 90 * 86_400_000;
/** The same meeting always gets the same id in a calendar, so a second try finds the first event. Google allows 0-9 and a-v. */
const eventIdOf = (integrationId, meetingId) => `teamsinc${crypto.createHash('sha256').update(`${integrationId}:${meetingId}`).digest('hex').slice(0, 40)}`;
const contentOf = ({ title, description, startTime, endTime, timezone, meetingLink }) => ({
  title, start: new Date(startTime).toISOString(), end: new Date(endTime).toISOString(), timeZone: timezone,
  description: [description, meetingLink && `Join: ${meetingLink}`, `From TeamSinc: ${appUrl()}/meetings`].filter(Boolean).join('\n\n').slice(0, 8000)
});
const versionOf = (meeting) => crypto.createHash('sha256').update(JSON.stringify(contentOf(meeting))).digest('hex').slice(0, 32);
const isGone = (err) => err.statusCode === 404;

/** Brings one calendar up to date. Returns how many events changed. */
export async function syncCalendar(user, integrationId) {
  const run = (name, input) => operate(user, 'calendar', name, { ...input, isQuiet: true }, { integrationId, isQuiet: true });
  const now = Date.now();
  const meetings = (await listMeetings(user)).filter(({ status, endTime, startTime, myResponse }) => status === 'SCHEDULED' && myResponse !== 'DECLINED' && new Date(endTime) > now && new Date(startTime) < now + AHEAD_MS);
  const { rows: links } = await query('SELECT meeting_id AS "meetingId", event_id AS "eventId", version, is_origin AS "isOrigin", link, created_at AS "createdAt", ends_at AS "endsAt" FROM private.calendar_links WHERE integration_id = $1 AND ends_at > now()', [integrationId]);
  const byMeeting = new Map(links.map((link) => [link.meetingId, link]));
  const byLink = new Map(links.filter(({ link }) => link).map((link) => [link.link, link]));
  const save = (meeting, eventId, version) => query(`INSERT INTO private.calendar_links (integration_id, meeting_id, event_id, version, ends_at) VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (integration_id, event_id) DO UPDATE SET meeting_id = EXCLUDED.meeting_id, version = EXCLUDED.version, ends_at = EXCLUDED.ends_at, link = ''`, [integrationId, meeting.id, eventId, version, meeting.endTime]);
  let changes = 0;
  const kept = new Set();
  for (const meeting of meetings) {
    const version = versionOf(meeting);
    // An event that was made for its Meet link before the meeting was saved belongs to this meeting from now on.
    const link = byMeeting.get(meeting.id) || byLink.get(meeting.meetingLink);
    if (link) kept.add(link.meetingId);
    if (link?.isOrigin || (link && link.version === version && link.meetingId === meeting.id)) continue;
    if (changes >= MAX_CHANGES) break;
    changes += 1;
    if (link) {
      // Somebody who deleted the event from their calendar does not want it back.
      await run('updateEvent', { eventId: link.eventId, meetingId: meeting.id, ...contentOf(meeting) }).catch((err) => { if (!isGone(err)) throw err; });
      await save(meeting, link.eventId, version);
      continue;
    }
    const id = eventIdOf(integrationId, meeting.id);
    try { await run('createEvent', { id, meetingId: meeting.id, ...contentOf(meeting) }); } catch (err) {
      if (err.status !== 409) throw err;
      await run('updateEvent', { eventId: id, meetingId: meeting.id, isRestored: true, ...contentOf(meeting) });
    }
    await save(meeting, id, version);
  }
  // Cancelled, deleted, declined or no longer visible. An unsaved Meet link gets a day.
  const isOver = changes < MAX_CHANGES ? links.filter(({ meetingId, isOrigin, link, createdAt }) => !isOrigin && !kept.has(meetingId) && !meetings.some(({ id }) => id === meetingId) && !(link && new Date(createdAt) > now - 86_400_000)) : [];
  for (const { eventId, meetingId } of isOver.slice(0, MAX_CHANGES)) {
    await run('cancelEvent', { eventId }).catch((err) => { if (!isGone(err)) throw err; });
    await query('DELETE FROM private.calendar_links WHERE integration_id = $1 AND meeting_id = $2', [integrationId, meetingId]);
    changes += 1;
  }
  await query('UPDATE public.integrations SET last_synced_at = now() WHERE id = $1', [integrationId]);
  return changes;
}

/** Somebody presses "Synchronise now". */
export async function syncNow(user, id) {
  const connection = await findConnection(user, 'calendar', 'write', { integrationId: id });
  if (connection.ownerId !== user.id) throw httpError(403, 'Only who connected this calendar can synchronise it.');
  if (!connection.settings.syncMeetings) throw httpError(409, 'Switch on the synchronisation first.');
  return syncCalendar(user, id);
}

const requireManager = (user) => { if (!isManager(user)) throw httpError(403, 'Only the Founder and Admins can manage meetings.'); };
/** Google sometimes makes the link a moment after the event. */
async function withMeetLink(user, integrationId, event) {
  for (let tries = 0; !event.meetLink && tries < 4; tries += 1) {
    await new Promise((resolve) => { setTimeout(resolve, 700); });
    event = await operate(user, 'calendar', 'event', { eventId: event.id }, { integrationId, isQuiet: true });
  }
  if (!event.meetLink) throw httpError(409, 'Google made no Meet link. Your account may not be allowed to create video calls.');
  return event;
}
/** A Google Meet link for the form of a new meeting. The event in the calendar joins the meeting as soon as it is saved. */
export async function createMeetLink(user, input) {
  requireManager(user);
  const connection = await findConnection(user, 'calendar', 'write');
  const event = await withMeetLink(user, connection.id, await operate(user, 'calendar', 'createEvent', { title: input.title || 'Meeting', start: input.start, end: input.end, timeZone: input.timeZone, withMeet: true }, { integrationId: connection.id }));
  await query('INSERT INTO private.calendar_links (integration_id, meeting_id, event_id, link, ends_at) VALUES ($1, $2, $3, $4, $5)', [connection.id, crypto.randomUUID(), event.id, event.meetLink, event.end]);
  return { link: event.meetLink, eventLink: event.link };
}
/** Gives an existing meeting a Google Meet link. The invited people get the usual notice about the new link. */
export async function addMeetLink(user, meetingId) {
  requireManager(user);
  const meeting = await getMeetingById(meetingId, user);
  if (meeting.status !== 'SCHEDULED') throw httpError(409, 'This meeting is over or was cancelled.');
  const { link } = await createMeetLink(user, { title: meeting.title, start: new Date(meeting.startTime).toISOString(), end: new Date(meeting.endTime).toISOString(), timeZone: meeting.timezone });
  await transaction((client) => saveMeetingChanges(client, meeting, { meetingLink: link }, user));
  return { link };
}
/** Makes a meeting of TeamSinc from an event of the calendar. The event stays as it is and is never written back. */
export async function importEvent(user, { integrationId, calendarId, eventId, visibility, departmentId, participantIds, meetingLink }) {
  requireManager(user);
  const connection = await findConnection(user, 'calendar', 'read', { integrationId });
  const event = await operate(user, 'calendar', 'event', { calendarId, eventId }, { integrationId: connection.id });
  if (event.meetingId) throw httpError(409, 'This event came from TeamSinc, so its meeting exists already.');
  if (event.isAllDay) throw httpError(409, 'An event for a whole day has no time for a meeting.');
  if (new Date(event.end) <= new Date()) throw httpError(409, 'This event is over.');
  const link = readText(meetingLink, 'The link', { max: 2000 }) || event.meetLink;
  if (!link) throw httpError(409, 'This event has no video link. Enter one.');
  return transaction(async (client) => {
    const { rows: [claimed] } = await client.query('INSERT INTO private.calendar_links (integration_id, meeting_id, event_id, is_origin, ends_at) VALUES ($1, $2, $3, true, $4) ON CONFLICT DO NOTHING RETURNING meeting_id', [connection.id, crypto.randomUUID(), event.id, event.end]);
    if (!claimed) throw httpError(409, 'This event is a meeting of TeamSinc already.');
    const id = await saveNewMeeting(client, { title: event.title, description: event.description.slice(0, 4000), startTime: event.start, endTime: event.end, timezone: 'UTC', meetingLink: link, visibility: visibility || 'INVITED', departmentId, participantIds }, user);
    await client.query('UPDATE private.calendar_links SET meeting_id = $3 WHERE integration_id = $1 AND event_id = $2', [connection.id, event.id, id]);
    await record(client, user, 'meeting.imported', 'meeting', id, { from: 'calendar' });
    return { id, when: formatTime({ startTime: event.start, timezone: 'UTC' }) };
  });
}
