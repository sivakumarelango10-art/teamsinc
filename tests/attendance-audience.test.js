import { before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { query } from '../server/db.js';
import { attendanceService } from '../server/services/attendanceService.js';
import { choosePeople } from '../src/utils/attendanceAudience.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const VERIFIED = { verifiedAt: new Date().toISOString(), method: 'SUPABASE_TOTP_MFA' };
const fails = (promise, statusCode, message) => assert.rejects(promise, (error) => {
  assert.equal(error.statusCode, statusCode, error.message);
  assert.match(error.message, message);
  return true;
});

describe('Who attendance is taken for', () => {
  let t, founder, admin, ann, ben, inactive, design, engineering, empty;

  before(async () => {
    t = await useTestDatabase();
    await query('ALTER TABLE public.profiles DISABLE TRIGGER USER');
    const { rows } = await query('SELECT id, auth_user_id, full_name, role FROM public.profiles WHERE is_active ORDER BY full_name');
    [founder, admin] = ['FOUNDER', 'ADMIN'].map((role) => rows.find((p) => p.role === role));
    [ann, ben, inactive] = rows.filter((p) => p.role === 'MEMBER');
    await query('UPDATE public.profiles SET is_active = false WHERE id = $1', [inactive.id]);
    const add = async (name, people) => {
      const { rows: [{ id }] } = await query('INSERT INTO public.departments (name) VALUES ($1) RETURNING id', [name]);
      for (const person of people) await query('INSERT INTO public.department_members (department_id, user_id) VALUES ($1, $2)', [id, person.id]);
      return id;
    };
    design = await add('Test design', [ann, ben, inactive, founder]);
    engineering = await add('Test engineering', [ben, admin]);
    empty = await add('Test empty', [inactive]);
  });
  beforeEach(() => query('DELETE FROM public.meetings'));

  const start = (audience, title = 'Launch plan', by = founder) => attendanceService.startDiscussion({ title, audience }, by, VERIFIED);
  const listed = async (meetingId) => (await attendanceService.getMeetingAttendance(meetingId, founder)).people.map((p) => p.id).sort();
  const ids = (...people) => people.map((p) => p.id).sort();
  const members = (...people) => ({ type: 'MEMBERS', ids: people.map((p) => p.id) });
  const departments = (...list) => ({ type: 'DEPARTMENTS', ids: list });
  const addMeeting = async (visibility = 'ALL') => (await query(`
    INSERT INTO public.meetings (title, start_time, end_time, visibility, created_by) VALUES ('Review', now(), now() + interval '1 hour', $1, $2) RETURNING id`, [visibility, founder.id])).rows[0].id;
  const nothingSaved = async () => assert.equal((await query('SELECT 1 FROM public.meetings')).rows.length, 0);

  it('takes everyone, chosen people, one department or several', async () => {
    assert.deepEqual(await listed((await start({ type: 'ALL' }, 'A')).meetingId), ids(admin, ann, ben));
    assert.deepEqual(await listed((await start(members(ann, admin), 'B')).meetingId), ids(admin, ann));
    assert.deepEqual(await listed((await start(departments(design), 'C')).meetingId), ids(ann, ben));
    const both = await start(departments(design, engineering), 'D');
    assert.deepEqual(await listed(both.meetingId), ids(admin, ann, ben));
    assert.equal(both.waiting, 3); // Ben is in both departments and counts once
  });

  it('counts a person chosen twice once', async () => {
    const { waiting, meetingId } = await start(members(ann, ann, ben));
    assert.equal(waiting, 2);
    assert.equal((await query("SELECT count(*)::int AS n FROM public.meeting_notifications WHERE meeting_id = $1 AND type = 'ATTENDANCE_OPENED'", [meetingId])).rows[0].n, 2);
  });

  it('shows the chosen people the attendance, and nobody else', async () => {
    const { meetingId } = await start(members(ann));
    assert.equal((await attendanceService.getActiveSession(ann)).meetingId, meetingId);
    assert.equal(await attendanceService.getActiveSession(ben), null);
    const visible = async (user) => (await t.as(user, 'SELECT id FROM public.meetings WHERE id = $1', [meetingId])).rows.length;
    assert.deepEqual([await visible(ann), await visible(ben)], [1, 0]);
  });

  it('refuses people who cannot be marked, unknown ids and an empty choice, and saves nothing', async () => {
    await fails(start(members(ann, inactive)), 400, new RegExp(inactive.full_name));
    await fails(start(members(ann, founder)), 400, new RegExp(founder.full_name));
    await fails(start(members({ id: '00000000-0000-4000-8000-000000000000' })), 400, /no longer/);
    await fails(start(departments('00000000-0000-4000-8000-000000000000')), 400, /department/i);
    await fails(start(departments(design, empty.replace(/^./, 'z'))), 400, /Choose/);
    await fails(start(members()), 400, /Choose at least one person/);
    await fails(start(departments()), 400, /Choose at least one department/);
    await fails(start(departments(empty)), 409, /Nobody/);
    for (const audience of [undefined, null, {}, { type: 'MEMBERS' }, { type: 'MEMBERS', ids: 'x' }, { type: 'OTHER', ids: [ann.id] }, { type: 'MEMBERS', ids: [{}] }]) {
      await fails(start(audience), 400, /Choose/);
    }
    await nothingSaved();
  });

  it('lets only the Founder choose, whatever is sent', async () => {
    for (const person of [admin, ann]) {
      await fails(start(members(ben), 'X', person), 403, /Only the Founder/);
      const { session } = await start(members(ann), `For ${person.full_name}`);
      await fails(attendanceService.changePeople(session.id, { add: [ben.id] }, person), 403, /Only the Founder/);
      await fails(attendanceService.stopSession(session.id, person), 403, /Only the Founder/);
    }
  });

  it('does not start the same discussion twice', async () => {
    const results = await Promise.allSettled([start(members(ann)), start(members(ann))]);
    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    assert.match(results.find((r) => r.reason).reason.message, /already open/);
    assert.equal((await query('SELECT 1 FROM public.meeting_attendance')).rows.length, 1);
  });

  it('takes a planned meeting for its own people, or for others the Founder chooses', async () => {
    const planned = await addMeeting();
    await attendanceService.startSession(planned, founder, VERIFIED);
    assert.deepEqual(await listed(planned), ids(admin, ann, ben));

    const invited = await addMeeting('INVITED');
    await query('INSERT INTO public.meeting_participants (meeting_id, profile_id) VALUES ($1, $2)', [invited, ann.id]);
    await attendanceService.startSession(invited, founder, VERIFIED, departments(engineering));
    assert.deepEqual(await listed(invited), ids(admin, ben));
    assert.equal((await t.as(ben, 'SELECT id FROM public.meetings WHERE id = $1', [invited])).rows.length, 1); // can open what they are marked for
  });

  it('keeps the list as it was when departments or accounts change later', async () => {
    const { meetingId, session } = await start(departments(engineering));
    const other = await start({ type: 'ALL' }, 'Everyone');
    await query('DELETE FROM public.department_members WHERE department_id = $1 AND user_id = $2', [engineering, ben.id]);
    await query('INSERT INTO public.department_members (department_id, user_id) VALUES ($1, $2)', [engineering, ann.id]);
    await query('UPDATE public.profiles SET is_active = true WHERE id = $1', [inactive.id]);
    try {
      assert.deepEqual(await listed(meetingId), ids(admin, ben));
      assert.deepEqual(await listed(other.meetingId), ids(admin, ann, ben));
      await attendanceService.stopSession(session.id, founder);
      await fails(attendanceService.markAttendance(meetingId, [{ userId: ann.id, status: 'PRESENT' }], admin), 400, /not expected/);
      assert.deepEqual((await attendanceService.getReports({}, founder)).records.filter((r) => r.meetingId === meetingId).map((r) => r.userId).sort(), ids(admin, ben));
    } finally {
      await query('UPDATE public.profiles SET is_active = false WHERE id = $1', [inactive.id]);
      await query('DELETE FROM public.department_members WHERE department_id = $1 AND user_id = $2', [engineering, ann.id]);
      await query('INSERT INTO public.department_members (department_id, user_id) VALUES ($1, $2)', [engineering, ben.id]);
    }
  });

  it('adds and removes people while attendance is open, but never someone with a result', async () => {
    const { session, meetingId } = await start(members(ann));
    const change = (body) => attendanceService.changePeople(session.id, body, founder);
    await change({ add: [ben.id, ben.id] });
    assert.equal((await attendanceService.getActiveSession(ben)).id, session.id);
    await change({ add: [ben.id] }); // again: no second row or message
    assert.equal((await query("SELECT count(*)::int AS n FROM public.meeting_notifications WHERE recipient_id = $1 AND meeting_id = $2", [ben.id, meetingId])).rows[0].n, 1);
    assert.deepEqual(await listed(meetingId), ids(ann, ben));

    await fails(change({ add: [inactive.id] }), 400, new RegExp(inactive.full_name));
    await fails(change({}), 400, /Choose/);
    await change({ remove: [ben.id] });
    assert.deepEqual(await listed(meetingId), ids(ann));
    assert.equal(await attendanceService.getActiveSession(ben), null);
    await fails(change({ remove: [ann.id] }), 409, /At least one person/);

    await change({ add: [ben.id] });
    await attendanceService.markAttendance(meetingId, [{ userId: ann.id, status: 'PRESENT' }], admin);
    await fails(change({ remove: [ann.id] }), 409, /already has a result/);
    await attendanceService.stopSession(session.id, founder);
    await fails(change({ add: [admin.id] }), 409, /closed/);
  });

  it('closes early when the Founder stops it, with the reason in the history', async () => {
    const { session, meetingId } = await start(members(ann, ben));
    await attendanceService.markAttendance(meetingId, [{ userId: ann.id, status: 'PRESENT' }], admin);
    const result = await attendanceService.stopSession(session.id, founder);
    assert.equal(result.session.status, 'CLOSED');
    assert.deepEqual([result.counts.present, result.counts.absent, result.counts.unmarked], [1, 1, 0]);
    assert.equal(await attendanceService.getActiveSession(ben), null);
    const { rows } = await query('SELECT new_status, changed_by, correction_note FROM public.meeting_attendance_history WHERE user_id = $1 AND meeting_id = $2', [ben.id, meetingId]);
    assert.deepEqual([rows.length, rows[0].new_status, rows[0].changed_by], [1, 'ABSENT', founder.id]);
    assert.match(rows[0].correction_note, /closed early/);
    await fails(attendanceService.stopSession(session.id, founder), 409, /already closed/);
    await fails(attendanceService.stopSession('00000000-0000-4000-8000-000000000000', founder), 404, /exist/);
  });
});

describe('The people shown before attendance starts', () => {
  const person = (id, role = 'MEMBER', is_active = true) => ({ id, role, is_active, full_name: id });
  const people = [person('ann'), person('ben', 'ADMIN'), person('gone', 'MEMBER', false), person('boss', 'FOUNDER'), person('adviser', 'FOUNDING_ADVISOR')];
  const memberships = { d1: [people[0], people[2]], d2: [people[0], people[1], people[3]] };
  const chosen = (audience) => choosePeople(audience, people, memberships).map((p) => p.id);

  it('are the ones the server will take', () => {
    assert.deepEqual(chosen({ type: 'ALL', ids: [] }), ['ann', 'ben']);
    assert.deepEqual(chosen({ type: 'MEMBERS', ids: ['ben', 'gone', 'boss'] }), ['ben']);
    assert.deepEqual(chosen({ type: 'DEPARTMENTS', ids: ['d1', 'd2'] }), ['ann', 'ben']);
    assert.deepEqual(chosen({ type: 'DEPARTMENTS', ids: ['unknown'] }), []);
  });
});
