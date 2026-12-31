import { before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { query } from '../server/db.js';
import { attendanceRate, attendanceService, removeOldPhotos } from '../server/services/attendanceService.js';
import { cancelMeeting } from '../server/services/meetingService.js';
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
    await query("INSERT INTO storage.objects (bucket_id, name, metadata, owner_id) VALUES ('weekly-attendance-photos', $1, $2, $3)", [path, metadata, user.auth_user_id]);
    return path;
  };
  const expire = (session) => query(`
    UPDATE public.meeting_attendance_sessions SET started_at = started_at - interval '6 minutes', expires_at = expires_at - interval '6 minutes' WHERE id = $1`, [session.id]);
  const submit = async (user, started, name) => {
    const photoPath = await upload(user, started, undefined, name);
    await attendanceService.submitPhoto(started.session.id, user, { consent: true, photoPath });
    return photoPath;
  };
  const sees = async (user, name) => (await t.as(user, 'SELECT 1 FROM storage.objects WHERE name = $1', [name])).rows.length === 1;
  const waitingForRemoval = async (user) => (await t.as(user, 'SELECT name FROM public.get_pending_file_deletions()')).rows.map((file) => file.name);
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

  it('shows a photo to the Founder only, once it is marked', async () => {
    const started = await attendanceService.startSession(await addMeeting(), founder, VERIFIED);
    const photoPath = await upload(ann, started);
    assert.equal(await sees(ann, photoPath), true); // needed to take back a photo that was not used
    assert.deepEqual([await sees(ben, photoPath), await sees(admin, photoPath)], [false, false]);

    await attendanceService.submitPhoto(started.session.id, ann, { consent: true, photoPath });
    assert.deepEqual([await sees(founder, photoPath), await sees(ann, photoPath), await sees(ben, photoPath), await sees(admin, photoPath)], [true, false, false, false]);
    const { history: [mine] } = await attendanceService.getMyAttendance(ann);
    assert.deepEqual([mine.status, 'photoPath' in mine], ['PRESENT', false]);

    const former = await t.createUser('Former Founder', 'FOUNDER');
    assert.equal(await sees(former, photoPath), true);
    await t.as(founder, 'UPDATE public.profiles SET is_active = false WHERE id = $1', [former.id]);
    assert.equal(await sees(former, photoPath), false);
  });

  it('keeps the photos of a deleted meeting from the Admin who deleted it, and lets the Founder remove them', async () => {
    const started = await attendanceService.startSession(await addMeeting(), founder, VERIFIED);
    const photoPath = await submit(ann, started);
    await t.as(admin, 'DELETE FROM public.meetings WHERE id = $1', [started.meetingId]);
    assert.deepEqual([await sees(admin, photoPath), await sees(ann, photoPath), (await waitingForRemoval(admin)).includes(photoPath)], [false, false, false]);
    assert.ok((await waitingForRemoval(founder)).includes(photoPath));
    assert.equal((await t.as(founder, 'DELETE FROM storage.objects WHERE name = $1 RETURNING id', [photoPath])).rows.length, 1);
  });

  it('removes the first photo when somebody is reset and answers again', async () => {
    const started = await attendanceService.startSession(await addMeeting(), founder, VERIFIED);
    const first = await submit(ann, started);
    await attendanceService.markAttendance(started.meetingId, [{ userId: ann.id, status: 'UNMARKED' }], admin);
    const second = await submit(ann, started, 'second.jpg');
    assert.equal((await statusOf(started.meetingId, ann)).photoPath, second);
    const waiting = await waitingForRemoval(founder);
    assert.deepEqual([waiting.includes(first), waiting.includes(second), await sees(ann, first)], [true, false, false]);
  });

  it('gives up a photo after a month and keeps the attendance', async () => {
    const started = await attendanceService.startSession(await addMeeting(), founder, VERIFIED);
    const old = await submit(ann, started);
    const recent = await submit(ben, started);
    const age = (person, days) => query("UPDATE public.meeting_attendance SET submitted_at = now() - $2 * interval '1 day' WHERE user_id = $1 AND meeting_id = $3", [person.id, days, started.meetingId]);
    await age(ann, 32);
    await age(ben, 27);
    assert.equal(await removeOldPhotos({ query }), 1);
    const [annsRecord, bensRecord] = [await statusOf(started.meetingId, ann), await statusOf(started.meetingId, ben)];
    assert.deepEqual([annsRecord.status, annsRecord.photoPath, bensRecord.photoPath], ['PRESENT', null, recent]);
    const waiting = await waitingForRemoval(founder);
    assert.deepEqual([waiting.includes(old), waiting.includes(recent), await sees(ann, old), await sees(admin, old)], [true, false, false, false]);
    assert.equal(await removeOldPhotos({ query }), 0);
  });

  it('lets somebody answer who was marked before the start and then reset', async () => {
    const id = await addMeeting();
    const mark = (status) => attendanceService.markAttendance(id, [{ userId: ann.id, status }], admin);
    await mark('ABSENT');
    const { session } = await attendanceService.startSession(id, founder, VERIFIED);
    await mark('UNMARKED');
    assert.equal((await attendanceService.getActiveSession(ann))?.id, session.id);
    await submit(ann, { meetingId: id, session });
    assert.equal((await statusOf(id, ann)).status, 'PRESENT');
  });

  it('asks for the attendance that ends first, so a second one does not take its place', async () => {
    const first = await attendanceService.startSession(await addMeeting({ title: 'First' }), founder, VERIFIED);
    await query("UPDATE public.meeting_attendance_sessions SET started_at = started_at - interval '1 minute', expires_at = expires_at - interval '1 minute' WHERE id = $1", [first.session.id]);
    const second = await attendanceService.startSession(await addMeeting({ title: 'Second' }), founder, VERIFIED);
    assert.equal((await attendanceService.getActiveSession(ann)).id, first.session.id);
    await submit(ann, first);
    assert.equal((await attendanceService.getActiveSession(ann)).id, second.session.id);
  });

  it('ends without marking anybody absent when the meeting is cancelled', async () => {
    const started = await attendanceService.startSession(await addMeeting(), founder, VERIFIED);
    await submit(ann, started);
    await cancelMeeting(started.meetingId, '', founder);
    assert.equal(await attendanceService.getActiveSession(ben), null);
    await expire(started.session);
    const { session, people } = await attendanceService.getMeetingAttendance(started.meetingId, founder);
    const status = (user) => people.find((p) => p.id === user.id).status;
    assert.deepEqual([session.status, status(ann), status(ben)], ['CLOSED', 'PRESENT', 'UNMARKED']);
  });

  it('shows the camera as others see you, not as a mirror', () => {
    assert.doesNotMatch(readFileSync('src/components/meetings/AttendanceCaptureModal.jsx', 'utf8'), /scale-x|scaleX/);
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
