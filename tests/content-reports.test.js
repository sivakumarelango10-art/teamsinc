import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { removeOldReports } from '../server/services/contentReportService.js';
import { transaction } from '../server/db.js';
import { startTestApi } from './helpers/testApi.js';
import { useTestDatabase } from './helpers/testDatabase.js';

describe('Reports of messages, profiles and Copilot answers', () => {
  let t, api, founder, admin, advisor, asha, ben, cara, inGroup, direct, leadership;
  before(async () => {
    t = await useTestDatabase();
    api = await startTestApi();
    [founder, admin, advisor, asha, ben, cara] = await Promise.all([['Boss', 'FOUNDER'], ['Ada', 'ADMIN'], ['Vera', 'FOUNDING_ADVISOR'], ['Asha'], ['Ben'], ['Cara']].map(([name, role]) => t.createUser(name, role)));
    const one = async (sql, values) => (await t.query(sql, values)).rows[0].id;
    const group = await one("INSERT INTO public.chat_groups (name, created_by) VALUES ('Winter meetup', $1) RETURNING id", [asha.id]);
    for (const person of [asha, ben]) await t.query("INSERT INTO public.chat_group_members (group_id, user_id, role) VALUES ($1, $2, 'MEMBER') ON CONFLICT DO NOTHING", [group, person.id]);
    const message = (from, channel, content, groupId = null) => one('INSERT INTO public.messages (sender_id, sender_name, sender_email, sender_role, channel, content, group_id) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id', [from.id, from.full_name, from.email, from.role, channel, content, groupId]);
    inGroup = await message(ben, 'group', 'You are all useless', group);
    leadership = await message(admin, 'leadership', 'Only for leaders');
    const [first, second] = [asha.id, ben.id].sort();
    const conversation = await one('INSERT INTO public.direct_conversations (participant_one_id, participant_two_id) VALUES ($1, $2) RETURNING id', [first, second]);
    direct = await one("INSERT INTO public.direct_messages (conversation_id, sender_id, recipient_id, content, file_name) VALUES ($1, $2, $3, 'Look at this', 'picture.png') RETURNING id", [conversation, ben.id, asha.id]);
  });
  after(() => api.close());
  const send = (user, method, path = '', body) => api.request(user, method, `/api/v1/content-reports${path}`, body);
  const report = (user, values) => send(user, 'POST', '', { reason: 'HARASSMENT', ...values });
  const reportsOf = async (user, status = '') => (await send(user, 'GET')).body.reports.filter((entry) => !status || entry.status === status);
  const told = async (user, type) => (await t.query('SELECT title, message FROM public.collaboration_notifications WHERE recipient_id = $1 AND type = $2', [user.id, type])).rows;

  it('keeps a copy of one message for the Founder and Admins, and tells nobody else', async () => {
    assert.equal((await report(asha, { kind: 'MESSAGE', subjectId: inGroup, note: 'Second time this week' })).status, 201);
    for (const reviewer of [founder, admin]) {
      const [found] = await reportsOf(reviewer);
      assert.deepEqual([found.kind, found.content, found.place, found.reason, found.note, found.status], ['MESSAGE', 'You are all useless', 'Winter meetup', 'HARASSMENT', 'Second time this week', 'OPEN']);
      assert.deepEqual([found.reporter.id, found.reported.id, found.canDecide], [asha.id, ben.id, true]);
      const [notice] = await told(reviewer, 'CONTENT_REPORT');
      assert.ok(!/useless|Asha|Ben/.test(`${notice.title} ${notice.message}`), 'a push message on a locked screen says nothing about it');
    }
    for (const other of [advisor, ben, cara]) {
      assert.deepEqual(await reportsOf(other), []);
      assert.deepEqual(await told(other, 'CONTENT_REPORT'), []);
      assert.deepEqual((await t.as(other, 'SELECT id FROM public.content_reports')).rows, []);
    }
    const [own] = await reportsOf(asha);
    assert.equal(own.canDecide, false);
  });

  it('cannot be used to read or test for what somebody has no access to', async () => {
    for (const [user, kind, subjectId] of [[cara, 'MESSAGE', inGroup], [cara, 'DIRECT_MESSAGE', direct], [founder, 'DIRECT_MESSAGE', direct], [asha, 'MESSAGE', leadership], [asha, 'MESSAGE', crypto.randomUUID()], [asha, 'PROFILE', crypto.randomUUID()]]) {
      assert.equal((await report(user, { kind, subjectId, note: 'x' })).status, 404, `${user.full_name} ${kind}`);
    }
  });

  it('refuses wrong, repeated and own reports', async () => {
    for (const values of [{ kind: 'TASK', subjectId: inGroup }, { kind: 'MESSAGE' }, { kind: 'MESSAGE', subjectId: 'x' }, { kind: 'MESSAGE', subjectId: inGroup, reason: 'BORING' }, { kind: 'PROFILE', subjectId: ben.id }, { kind: 'MESSAGE', subjectId: direct, reason: 'OTHER' }, { kind: 'AI_ANSWER' }]) {
      assert.equal((await report(asha, values)).status, 400, JSON.stringify(values));
    }
    assert.equal((await report(asha, { kind: 'MESSAGE', subjectId: inGroup })).status, 409);
    assert.equal((await report(ben, { kind: 'MESSAGE', subjectId: inGroup })).status, 400);
    assert.equal((await send(null, 'GET')).status, 401);
    await assert.rejects(t.as(asha, "INSERT INTO public.content_reports (kind, reason, reporter_id, content) VALUES ('AI_ANSWER', 'OTHER', $1, 'x')", [asha.id]), /permission denied/);
  });

  it('names a file, a profile and a Copilot answer', async () => {
    assert.equal((await report(asha, { kind: 'DIRECT_MESSAGE', subjectId: direct })).status, 201);
    assert.equal((await report(asha, { kind: 'PROFILE', subjectId: ben.id, note: 'The picture is not of him' })).status, 201);
    assert.equal((await report(cara, { kind: 'AI_ANSWER', content: 'Bad advice', model: 'Workspace AI, test-model', reason: 'WRONG' })).status, 201);
    const reports = await reportsOf(founder);
    const of = (kind) => reports.find((entry) => entry.kind === kind);
    assert.deepEqual([of('DIRECT_MESSAGE').content, of('DIRECT_MESSAGE').fileName, of('DIRECT_MESSAGE').place], ['Look at this', 'picture.png', 'Direct message']);
    assert.deepEqual([of('PROFILE').reported.id, of('PROFILE').content], [ben.id, '']);
    assert.deepEqual([of('AI_ANSWER').reported, of('AI_ANSWER').content, of('AI_ANSWER').place], [null, 'Bad advice', 'Workspace AI, test-model']);
  });

  it('is hidden from a reviewer it is about, who cannot decide it either', async () => {
    assert.equal((await report(cara, { kind: 'PROFILE', subjectId: admin.id, note: 'Shouts at people' })).status, 201);
    const [found] = (await reportsOf(founder)).filter(({ reported }) => reported?.id === admin.id);
    assert.ok(found);
    assert.ok((await reportsOf(admin)).every(({ id }) => id !== found.id));
    assert.deepEqual((await t.as(admin, 'SELECT id FROM public.content_reports WHERE id = $1', [found.id])).rows, []);
    assert.equal((await send(admin, 'PUT', `/${found.id}`, { status: 'DISMISSED' })).status, 404);
    assert.ok((await told(admin, 'CONTENT_REPORT')).length < (await told(founder, 'CONTENT_REPORT')).length);
  });

  it('is decided once by a reviewer, and the person who sent it hears the answer', async () => {
    const [{ id }] = (await reportsOf(founder, 'OPEN')).filter(({ kind }) => kind === 'MESSAGE');
    assert.equal((await send(cara, 'PUT', `/${id}`, { status: 'ACTED' })).status, 404);
    assert.equal((await send(asha, 'PUT', `/${id}`, { status: 'ACTED' })).status, 403);
    assert.equal((await send(admin, 'PUT', `/${id}`, { status: 'OPEN' })).status, 400);
    assert.equal((await send(admin, 'PUT', `/${id}`, { status: 'ACTED', answer: 'We talked to him.' })).status, 200);
    assert.equal((await send(founder, 'PUT', `/${id}`, { status: 'DISMISSED' })).status, 409);
    const [own] = (await reportsOf(asha)).filter((entry) => entry.id === id);
    assert.deepEqual([own.status, own.answer, own.decidedBy.id], ['ACTED', 'We talked to him.', admin.id]);
    assert.equal((await told(asha, 'CONTENT_REPORT_DECIDED')).length, 1);
    assert.deepEqual(await told(ben, 'CONTENT_REPORT_DECIDED'), []);
    const { rows: [trace] } = await t.query("SELECT actor_id, detail FROM public.workspace_audit WHERE action = 'content_report.decided'");
    assert.deepEqual([trace.actor_id, trace.detail], [admin.id, { status: 'ACTED' }]);
    assert.ok((await reportsOf(founder, 'OPEN')).every((entry) => entry.id !== id));
  });

  it('keeps the copy when the message is deleted, and removes decided reports after 90 days', async () => {
    await t.query('DELETE FROM public.messages WHERE id = $1', [inGroup]);
    assert.ok((await reportsOf(founder)).some(({ content }) => content === 'You are all useless'));
    const count = (await reportsOf(founder)).length;
    assert.equal(await transaction(removeOldReports), 0);
    await t.query("UPDATE public.content_reports SET decided_at = now() - interval '91 days' WHERE status = 'ACTED'");
    await t.query("UPDATE public.content_reports SET created_at = now() - interval '200 days' WHERE status = 'OPEN'");
    assert.equal(await transaction(removeOldReports), 1);
    assert.equal((await reportsOf(founder)).length, count - 1);
  });

  it('does not take a report that nobody could review, and limits how many one person sends', async () => {
    await t.as(founder, "UPDATE public.profiles SET is_active = false WHERE role IN ('FOUNDER', 'ADMIN') AND id <> $1", [founder.id]);
    assert.equal((await report(cara, { kind: 'PROFILE', subjectId: founder.id, note: 'x' })).status, 409);
    await t.as(founder, "UPDATE public.profiles SET is_active = true WHERE role IN ('FOUNDER', 'ADMIN') AND id <> $1", [founder.id]);
    await t.query("INSERT INTO public.content_reports (kind, reason, reporter_id, content) SELECT 'AI_ANSWER', 'WRONG', $1, 'x' FROM generate_series(1, 30)", [ben.id]);
    assert.equal((await report(ben, { kind: 'AI_ANSWER', content: 'y' })).status, 429);
  });
});
