import { before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { query } from '../server/db.js';
import { attendanceRate, attendanceService } from '../server/services/attendanceService.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const VERIFIED = { verifiedAt: new Date().toISOString(), method: 'SUPABASE_TOTP_MFA' };
const fails = (promise, statusCode, message) => assert.rejects(promise, (error) => {
  assert.equal(error.statusCode, statusCode, error.message);
  assert.match(error.message, message);
  return true;
});

describe('Attendance', () => {
  let t, founder, admin, ann, ben;

  before(async () => {
    t = await useTestDatabase();
    const { rows } = await query('SELECT id, auth_user_id, full_name, email, role FROM public.profiles WHERE is_active ORDER BY full_name');
    [founder, admin] = ['FOUNDER', 'ADMIN'].map((role) => rows.find((p) => p.role === role));
    [ann, ben] = rows.filter((p) => p.role === 'MEMBER');
  });
  beforeEach(() => query('DELETE FROM public.meetings'));

  const addMeeting = async ({ title = 'Design review', starts = '0 minutes', visibility = 'ALL', status = 'SCHEDULED' } = {}) => {
    const { rows: [meeting] } = await query(`
      INSERT INTO public.meetings (title, start_time, end_time, meeting_link, visibility, status, created_by)
      VALUES ($1, now() + $2::interval, now() + $2::interval + interval '1 hour', 'https://x.test', $3, $4, $5) RETURNING id`,
    [title, starts, visibility, status, founder.id]);
    return meeting.id;
  };
  const upload = async (user, { meetingId, session }, metadata = { mimetype: 'image/jpeg', size: 5000 }, name = 'photo.jpg') => {
    const path = `${user.auth_user_id}/${meetingId}/${session.id}/${name}`;
    await query("INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('weekly-attendance-photos', $1, $2)", [path, metadata]);
    return path;
  };
  const expire = (session) => query(`
    UPDATE public.meeting_attendance_sessions SET started_at = started_at - interval '6 minutes', expires_at = expires_at - interval '6 minutes' WHERE id = $1`, [session.id]);
  const statusOf = async (meetingId, person) => (await attendanceService.getMeetingAttendance(meetingId, founder)).people.find((p) => p.id === person.id);

  it('starts for any meeting, once, and only by a verified Founder while it is on', async () => {
    const id = await addMeeting();
    await fails(attendanceService.startSession(id, admin, VERIFIED), 403, /Only the Founder/);
    await fails(attendanceService.startSession(id, founder, {}), 403, /verification/);
    await fails(attendanceService.startSession(await addMeeting({ starts: '2 hours' }), founder, VERIFIED), 409, /15 minutes/);
    await fails(attendanceService.startSession(await addMeeting({ starts: '-2 hours' }), founder, VERIFIED), 409, /until it ends/);
    await fails(attendanceService.startSession(await addMeeting({ status: 'CANCELLED' }), founder, VERIFIED), 409, /cancelled/);

    const started = await attendanceService.startSession(id, founder, VERIFIED);
    const { counts, people, session } = await attendanceService.getMeetingAttendance(id, founder);
    assert.equal(started.waiting, counts.total);
    assert.equal(session.status, 'OPEN');
    assert.ok(people.every((p) => ['ADMIN', 'MEMBER'].includes(p.role)));
    await fails(attendanceService.startSession(id, founder, VERIFIED), 409, /already taken/);
  });

  it('records an unplanned discussion and opens attendance for it', async () => {
    await fails(attendanceService.startDiscussion({ title: '  ' }, founder, VERIFIED), 400, /title/);
    const { rows: [department] } = await query("INSERT INTO public.departments (name) VALUES ('Attendance test') RETURNING id");
    await query('INSERT INTO public.department_members (department_id, user_id) VALUES ($1, $2)', [department.id, ann.id]);

    const { meetingId } = await attendanceService.startDiscussion({ title: 'Launch plan', audience: { type: 'DEPARTMENTS', ids: [department.id] } }, founder, VERIFIED);
    const { people, meeting } = await attendanceService.getMeetingAttendance(meetingId, founder);
    assert.equal(meeting.title, 'Launch plan');
    assert.deepEqual(people.map((p) => p.id), [ann.id]);
    assert.equal((await attendanceService.getActiveSession(ann)).meetingId, meetingId);
    assert.equal(await attendanceService.getActiveSession(ben), null);
  });

  it('leaves nothing behind when nobody can attend', async () => {
    const { rows: [department] } = await query("INSERT INTO public.departments (name) VALUES ('Empty') RETURNING id");
    await fails(attendanceService.startDiscussion({ title: 'Alone', audience: { type: 'DEPARTMENTS', ids: [department.id] } }, founder, VERIFIED), 409, /Nobody/);
    assert.equal((await query('SELECT 1 FROM public.meetings')).rows.length, 0);
  });

  it('marks a person present with their own photo and consent', async () => {
    const started = await attendanceService.startSession(await addMeeting(), founder, VERIFIED);
    const { session, meetingId } = started;
    const photoPath = await upload(ann, started);
    const submit = (user, body) => attendanceService.submitPhoto(session.id, user, { consent: true, photoPath, ...body });

    await fails(submit(ann, { consent: false }), 400, /Agree/);
    await fails(submit(ben), 403, /does not belong/);
    await fails(submit(ann, { photoPath: photoPath.replace('photo', '../photo') }), 403, /does not belong/);
    await fails(submit(ann, { photoPath: photoPath.replace('photo', 'missing') }), 400, /not uploaded/);
    await fails(submit(ann, { photoPath: await upload(ann, started, { mimetype: 'image/jpeg', size: 9e6 }, 'big.jpg') }), 400, /2 MB/);

    await submit(ann);
    await fails(submit(ann), 409, /already recorded/);
    const record = await statusOf(meetingId, ann);
    assert.deepEqual([record.status, record.method, record.photoPath], ['PRESENT', 'CAMERA_CAPTURE', photoPath]);
    const { rows: [{ photo_consent_at: consentAt }] } = await query('SELECT photo_consent_at FROM public.meeting_attendance WHERE photo_path = $1', [photoPath]);
    assert.ok(consentAt);

    // The photo is for the Founder, and its owner cannot take it back once it counts.
    const { people } = await attendanceService.getMeetingAttendance(meetingId, admin);
    assert.ok(people.every((p) => !p.photoPath));
    const remove = (name) => t.as(ann, 'DELETE FROM storage.objects WHERE name = $1 RETURNING id', [name]).then((r) => r.rows.length);
    assert.equal(await remove(photoPath), 0);
    assert.equal(await remove(photoPath.replace('photo', 'big')), 1);
  });

  it('closes after five minutes and marks everyone else absent', async () => {
    const started = await attendanceService.startSession(await addMeeting(), founder, VERIFIED);
    await attendanceService.submitPhoto(started.session.id, ann, { consent: true, photoPath: await upload(ann, started) });
    await expire(started.session);

    assert.equal(await attendanceService.getActiveSession(ben), null);
    await fails(attendanceService.submitPhoto(started.session.id, ben, { consent: true, photoPath: await upload(ben, started) }), 410, /closed/);
    const { session, counts } = await attendanceService.getMeetingAttendance(started.meetingId, founder);
    assert.equal(session.status, 'CLOSED');
    assert.deepEqual([counts.present, counts.absent, counts.unmarked], [1, counts.total - 1, 0]);
  });

  it('lets the Founder and Admins mark others, during and after the window, with a history', async () => {
    const { session, meetingId } = await attendanceService.startSession(await addMeeting(), founder, VERIFIED);
    const mark = (actor, person, status, note) => attendanceService.markAttendance(meetingId, [{ userId: person.id, status, note }], actor);

    await mark(admin, ann, 'PRESENT', ' Phone was broken ');
    const record = await statusOf(meetingId, ann);
    assert.deepEqual([record.status, record.method, record.note, record.markedBy], ['PRESENT', 'ON_BEHALF', 'Phone was broken', admin.full_name]);

    await expire(session);
    await mark(admin, ben, 'PRESENT');
    await mark(founder, ben, 'ABSENT');
    const { rows } = await query('SELECT previous_status, new_status FROM public.meeting_attendance_history WHERE user_id = $1 ORDER BY created_at', [ben.id]);
    assert.deepEqual(rows.map((r) => `${r.previous_status}>${r.new_status}`), ['UNMARKED>ABSENT', 'ABSENT>PRESENT', 'PRESENT>ABSENT']);

    await fails(mark(admin, admin, 'PRESENT'), 403, /your own attendance/);
    await fails(mark(ann, ben, 'PRESENT'), 403, /Only the Founder and Admins/);
    await fails(mark(admin, founder, 'PRESENT'), 400, /not expected/);
    await fails(mark(admin, ben, 'LATE'), 400, /Present, Absent/);
    await fails(attendanceService.markAttendance(meetingId, [], admin), 400, /at least one/);
  });

  it('keeps earlier marks when a session starts later', async () => {
    const id = await addMeeting();
    await attendanceService.markAttendance(id, [{ userId: ann.id, status: 'ABSENT' }], admin);
    await attendanceService.startSession(id, founder, VERIFIED);
    assert.equal((await statusOf(id, ann)).status, 'ABSENT');
    assert.equal(await attendanceService.getActiveSession(ann), null);
  });

  it('reports exact totals per meeting and person, within the chosen dates', async () => {
    const [today, lastWeek] = [await addMeeting({ title: 'Today' }), await addMeeting({ title: 'Last week', starts: '-7 days' })];
    const mark = (id, a, b) => attendanceService.markAttendance(id, [{ userId: ann.id, status: a }, { userId: ben.id, status: b }], founder);
    await mark(today, 'PRESENT', 'ABSENT');
    await mark(lastWeek, 'PRESENT', 'PRESENT');

    const all = await attendanceService.getReports({}, admin);
    assert.deepEqual([all.totals.sessions, all.totals.meetings, all.totals.present, all.totals.absent, all.totals.rate], [0, 2, 3, 1, 75]);
    assert.deepEqual(all.meetings.map((m) => [m.title, m.present, m.absent]), [['Today', 1, 1], ['Last week', 2, 0]]);
    assert.equal(all.people.find((p) => p.userId === ben.id).rate, 50);

    const from = new Date(Date.now() - 86_400_000).toISOString();
    const recent = await attendanceService.getReports({ from }, founder);
    assert.deepEqual(recent.meetings.map((m) => m.title), ['Today']);
    assert.equal(recent.records.length, 2);
    assert.deepEqual((await attendanceService.getReports({ to: from }, founder)).meetings.map((m) => m.title), ['Last week']);
    await fails(attendanceService.getReports({ from: 'yesterday' }, founder), 400, /valid date/);
    await fails(attendanceService.getReports({}, ann), 403, /Only the Founder and Admins/);
  });

  it('shows people their own record only', async () => {
    await attendanceService.markAttendance(await addMeeting(), [{ userId: ann.id, status: 'PRESENT' }, { userId: ben.id, status: 'ABSENT' }], founder);
    const mine = await attendanceService.getMyAttendance(ann);
    assert.deepEqual([mine.history.length, mine.counts.present, mine.counts.rate], [1, 1, 100]);
  });

  it('leaves people without a result out of the rate', () => {
    assert.equal(attendanceRate(0, 0), 0);
    assert.equal(attendanceRate(2, 1), 66.7);
  });
});
