import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { expandRecurrence } from '../server/services/meetingService.js';
import { useTestDatabase } from './helpers/testDatabase.js';
import { startTestApi } from './helpers/testApi.js';

const API = '/api/v1/meetings';
const HOUR = 3_600_000;

describe('Who sees a meeting', () => {
  let t, api, founder, advisor, member, colleague, department;
  const times = (inHours = 48) => ({
    startTime: new Date(Date.now() + inHours * HOUR).toISOString(), endTime: new Date(Date.now() + (inHours + 1) * HOUR).toISOString()
  });
  const schedule = (over) => api.request(founder, 'POST', API, { title: 'Sync', meetingLink: 'https://meet.example.com/abc', ...times(), ...over });
  const canSee = async (user, id) => {
    const { body } = await api.request(user, 'GET', API);
    const single = await api.request(user, 'GET', `${API}/${id}`);
    const isListed = body.meetings.some((meeting) => meeting.id === id);
    assert.equal(single.status, isListed ? 200 : 404, 'the list and the single meeting follow the same rule');
    const notified = await t.query('SELECT 1 FROM public.meeting_notifications WHERE meeting_id = $1 AND recipient_id = $2', [id, user.id]);
    if (user !== founder) assert.equal(notified.rows.length > 0, isListed, 'exactly the people who see it are told');
    const inDatabase = await t.as(user, 'SELECT id FROM public.meetings WHERE id = $1', [id]);
    assert.equal(inDatabase.rows.length > 0, isListed, 'the database follows the same rule');
    return isListed;
  };

  before(async () => {
    t = await useTestDatabase();
    api = await startTestApi();
    [founder, advisor, member, colleague] = await Promise.all([
      t.createUser('Boss', 'FOUNDER'), t.createUser('Advisor', 'FOUNDING_ADVISOR'), t.createUser('Member'), t.createUser('Colleague')
    ]);
    department = (await t.query("INSERT INTO public.departments (name) VALUES ('Design') RETURNING id")).rows[0].id;
    await t.query('INSERT INTO public.department_members (department_id, user_id) VALUES ($1, $2)', [department, member.id]);
  });
  after(() => api.close());

  it('follows the audience that was chosen', async () => {
    const seenBy = async (over) => {
      const { status, body } = await schedule(over);
      assert.equal(status, 201, JSON.stringify(body));
      const people = { founder, advisor, member, colleague };
      const seen = [];
      for (const [name, user] of Object.entries(people)) if (await canSee(user, body.meeting.id)) seen.push(name);
      return seen;
    };
    assert.deepEqual(await seenBy({ visibility: 'ALL' }), ['founder', 'advisor', 'member', 'colleague']);
    assert.deepEqual(await seenBy({ visibility: 'LEADERSHIP_ONLY' }), ['founder', 'advisor']);
    assert.deepEqual(await seenBy({ visibility: 'DEPARTMENT_ONLY', departmentId: department }), ['founder', 'member']);
    assert.deepEqual(await seenBy({ visibility: 'INVITED_ONLY', participantIds: [colleague.id] }), ['founder', 'colleague']);
  });

  it('refuses an audience of nobody', async () => {
    assert.equal((await schedule({ visibility: 'INVITED_ONLY' })).status, 400);
    assert.equal((await schedule({ visibility: 'DEPARTMENT_ONLY' })).status, 400);
  });

  it('saves answers, and does not let anyone answer their way into a meeting', async () => {
    const { body: { meeting } } = await schedule({ visibility: 'INVITED_ONLY', participantIds: [colleague.id] });
    const respond = (user, status) => api.request(user, 'POST', `${API}/${meeting.id}/respond`, { status });
    assert.equal((await respond(member, 'ACCEPTED')).status, 404);
    assert.equal(await canSee(member, meeting.id), false);
    assert.equal((await respond(colleague, 'PERHAPS')).status, 400);

    const { status, body } = await respond(colleague, 'ACCEPTED');
    assert.equal(status, 200);
    assert.equal(body.meeting.myResponse, 'ACCEPTED');
    assert.equal(body.meeting.responses, null, 'only the Founder and Admins get the numbers');
    assert.deepEqual((await api.request(founder, 'GET', `${API}/${meeting.id}`)).body.meeting.responses, { ACCEPTED: 1 });
  });

  it('does not tell members about meetings they cannot see', async () => {
    const { startTime, endTime } = times();
    const path = `${API}/overlap?${new URLSearchParams({ startTime, endTime })}`;
    assert.equal((await api.request(member, 'GET', path)).status, 403);
    assert.equal((await api.request(founder, 'GET', path)).status, 200);
    const total = async (user) => (await api.request(user, 'GET', `${API}/stats?timezone=Asia/Kolkata`)).body.stats.totalMeetings;
    assert.ok(await total(member) < await total(founder));
  });

  it('saves a series completely or not at all, with one notification', async () => {
    const count = async () => (await t.query('SELECT count(*)::int n FROM public.meetings')).rows[0].n;
    const before = await count();
    const series = (sessions) => api.request(founder, 'POST', `${API}/bulk`, { seriesTitle: 'Interviews', meetingLink: 'https://meet.example.com/abc', sessions });
    const failed = await series([{ title: 'One', ...times(60) }, { title: 'Two', startTime: times(70).endTime, endTime: times(70).startTime }]);
    assert.equal(failed.status, 400);
    assert.equal(await count(), before);

    const { status, body } = await series([{ title: 'One', ...times(60) }, { title: 'Two', ...times(70) }]);
    assert.equal(status, 201, JSON.stringify(body));
    assert.equal(await count(), before + 2);
    const told = await t.query('SELECT 1 FROM public.meeting_notifications WHERE recipient_id = $1 AND meeting_id = ANY($2::uuid[])', [member.id, body.meetings.map((m) => m.id)]);
    assert.equal(told.rows.length, 1);
  });

  it('answers malformed ids and time zones with 400', async () => {
    assert.equal((await api.request(founder, 'GET', `${API}/not-an-id`)).status, 400);
    assert.equal((await api.request(founder, 'GET', `${API}/stats?timezone=Mars/Base`)).status, 400);
  });
});

describe('Dates of a recurring meeting', () => {
  const rule = (over) => ({ initialStartTime: '2026-03-06T14:00:00Z', initialEndTime: '2026-03-06T15:00:00Z', count: 3, ...over });
  const starts = (sessions) => sessions.map((session) => session.startTime);

  it('keeps the time of day when the clocks change', () => {
    // 9:00 in New York on Friday 6 March. Daylight saving time starts on Sunday 8 March.
    assert.deepEqual(starts(expandRecurrence(rule({ frequency: 'WEEKDAYS' }), 'America/New_York')),
      ['2026-03-06T14:00:00.000Z', '2026-03-09T13:00:00.000Z', '2026-03-10T13:00:00.000Z']);
  });

  it('uses the weekdays of the time zone, not of UTC', () => {
    // 01:00 on Saturday in Kolkata is still Friday in UTC.
    const sessions = expandRecurrence(rule({ frequency: 'WEEKLY', daysOfWeek: [6], initialStartTime: '2026-03-06T19:30:00Z', initialEndTime: '2026-03-06T20:30:00Z' }), 'Asia/Kolkata');
    assert.deepEqual(starts(sessions), ['2026-03-06T19:30:00.000Z', '2026-03-13T19:30:00.000Z', '2026-03-20T19:30:00.000Z']);
  });

  it('skips months without that day, and never exceeds 30 meetings', () => {
    const monthly = expandRecurrence(rule({ frequency: 'MONTHLY', initialStartTime: '2026-01-31T10:00:00Z', initialEndTime: '2026-01-31T11:00:00Z' }), 'UTC');
    assert.deepEqual(starts(monthly).map((day) => day.slice(0, 10)), ['2026-01-31', '2026-03-31', '2026-05-31']);
    assert.equal(expandRecurrence(rule({ frequency: 'DAILY', count: 5000 }), 'UTC').length, 30);
  });

  it('refuses weekdays and time zones that do not exist', () => {
    for (const daysOfWeek of [[7], ['1'], [1.5], [null], 'MON', [2, -1]]) {
      assert.throws(() => expandRecurrence(rule({ frequency: 'WEEKLY', daysOfWeek }), 'UTC'), { statusCode: 400 }, JSON.stringify(daysOfWeek));
    }
    assert.throws(() => expandRecurrence(rule({ frequency: 'DAILY' }), 'Mars/Base'), { statusCode: 400 });
  });
});
