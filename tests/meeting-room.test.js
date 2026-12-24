import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTestDatabase } from './helpers/testDatabase.js';
import { startTestApi } from './helpers/testApi.js';
import { useTestAi } from './helpers/testAi.js';
import { mergeText } from '../src/utils/textMerge.js';

describe('Joining two changes of one text', () => {
  const base = 'one\ntwo\nthree\nfour';
  it('keeps changes in different places', () => {
    assert.equal(mergeText(base, 'one\ntwo\nthree\nfour\nfive', 'zero\none\ntwo\nthree\nfour'), 'zero\none\ntwo\nthree\nfour\nfive');
    assert.equal(mergeText(base, 'one\nTWO\nthree\nfour', 'one\ntwo\nthree'), 'one\nTWO\nthree');
  });
  it('keeps both versions of the same line, and nothing twice', () => {
    assert.equal(mergeText(base, 'one\nmine\nthree\nfour', 'one\ntheirs\nthree\nfour'), 'one\ntheirs\nmine\nthree\nfour');
    assert.equal(mergeText(base, 'one\nsame\nthree\nfour', 'one\nsame\nthree\nfour'), 'one\nsame\nthree\nfour');
    assert.equal(mergeText('', 'a', 'b'), 'b\na');
    assert.equal(mergeText(base, base, 'new'), 'new');
  });
});

describe('Meeting preparation, notes and follow-up', () => {
  let t, api, ai, founder, member, outsider, meeting, open;
  before(async () => {
    t = await useTestDatabase();
    api = await startTestApi();
    ai = useTestAi();
    [founder, member, outsider] = await Promise.all([t.createUser('Boss Bold', 'FOUNDER'), t.createUser('Mina Moss'), t.createUser('Otto Out')]);
    const create = async (title, visibility, start) => (await t.query("INSERT INTO public.meetings (title, start_time, end_time, visibility, created_by) VALUES ($1, $2, $2::timestamptz + interval '1 hour', $3, $4) RETURNING id", [title, start, visibility, founder.id])).rows[0].id;
    meeting = await create('Planning', 'INVITED_ONLY', '2026-03-02T10:00:00Z');
    open = await create('Planning', 'ALL', '2026-02-23T10:00:00Z');
    await t.query('INSERT INTO public.meeting_participants (meeting_id, profile_id) VALUES ($1, $2)', [meeting, member.id]);
  });
  after(() => { ai.close(); return api.close(); });
  const send = (user, method, path = '', body = undefined, id = meeting) => api.request(user, method, `/api/v1/meeting-rooms/${id}${path}`, body);

  it('opens only for people of the meeting', async () => {
    assert.equal((await send(member, 'GET')).status, 200);
    for (const [method, path, body] of [['GET', ''], ['PUT', '/notes', { base: '', text: 'x', version: 0 }], ['POST', '/items', { kind: 'AGENDA', body: 'x' }], ['POST', '/review']]) assert.equal((await send(outsider, method, path, body)).status, 404, path);
    assert.equal((await t.as(outsider, 'SELECT 1 FROM public.meeting_workspaces')).rows.length, 0);
  });

  it('lets the organiser prepare, and shows what stayed open last time', async () => {
    assert.equal((await send(member, 'PUT', '/frame', { objectives: 'x' })).status, 403);
    await send(founder, 'POST', '/items', { kind: 'ACTION', body: 'Order laptops', ownerId: member.id }, open);
    const { room } = (await send(founder, 'PUT', '/frame', { objectives: 'Agree the plan', previousMeetingId: open })).body;
    assert.equal(room.previous.id, open);
    assert.deepEqual(room.openBefore.map(({ body }) => body), ['Order laptops']);
    assert.equal(room.earlier[0].id, open);
  });

  it('joins the notes of two people who type at the same time', async () => {
    assert.deepEqual((await send(founder, 'PUT', '/notes', { base: '', text: 'Budget\nHiring', version: 0 })).body.version, 1);
    await send(founder, 'PUT', '/notes', { base: 'Budget\nHiring', text: 'Budget is 10\nHiring', version: 1 });
    const saved = (await send(member, 'PUT', '/notes', { base: 'Budget\nHiring', text: 'Budget\nHiring\nOffice', version: 1 })).body;
    assert.equal(saved.notes, 'Budget is 10\nHiring\nOffice');
    assert.equal(saved.version, 3);
  });

  it('protects what others wrote, but anybody can tick it off', async () => {
    const { room } = (await send(founder, 'POST', '/items', { kind: 'PREPARATION', body: 'Read the report' })).body;
    const item = room.items.find(({ body }) => body === 'Read the report');
    assert.equal((await send(member, 'PATCH', `/items/${item.id}`, { body: 'No' })).status, 403);
    assert.equal((await send(member, 'DELETE', `/items/${item.id}`)).status, 403);
    assert.equal((await send(member, 'PATCH', `/items/${item.id}`, { isDone: true })).body.room.items.find(({ id }) => id === item.id).isDone, true);
  });

  it('proposes follow-ups from the notes and saves only what the organiser accepts', async () => {
    ai.script.push({ summary: 'Budget agreed.', decisions: ['The budget is 10'], questions: ['Which office?'], followUp: 'Thanks all', tasks: [
      { title: 'Write the plan', description: '', person: 'Mina', deadline: '2026-03-09', priority: 'HIGH' }, { title: 'Call the bank', person: 'Nobody known', deadline: 'soon', priority: 'NOW' }] });
    const reviewed = await send(founder, 'POST', '/review');
    assert.equal(reviewed.status, 200, reviewed.body.error);
    const { proposal } = reviewed.body;
    assert.equal(proposal.tasks[0].personId, member.id);
    assert.deepEqual([proposal.tasks[1].personId, proposal.tasks[1].deadline, proposal.tasks[1].priority], [null, null, 'MEDIUM'], 'nothing is guessed');
    assert.match(ai.lastPrompt(), /Budget is 10/);
    assert.match(ai.lastPrompt(), /Never say who attended/);
    assert.equal((await t.query('SELECT 1 FROM public.tasks')).rows.length, 0, 'a proposal changes nothing');

    assert.equal((await send(member, 'POST', '/review/accept', { tasks: proposal.tasks })).status, 403);
    const incomplete = await send(founder, 'POST', '/review/accept', { ...proposal });
    assert.equal(incomplete.status, 400);
    assert.equal((await t.query('SELECT 1 FROM public.tasks')).rows.length, 0, 'all or nothing');
    const { room } = (await send(founder, 'POST', '/review/accept', { ...proposal, tasks: [proposal.tasks[0]] })).body;
    assert.equal(room.summary, 'Budget agreed.');
    const action = room.items.find(({ kind }) => kind === 'ACTION');
    assert.deepEqual([action.task.title, action.origin, action.owner.id], ['Write the plan', 'AI', member.id]);
    assert.equal((await t.query('SELECT assigned_by FROM public.tasks')).rows[0].assigned_by, founder.id);
    assert.equal((await t.query('SELECT 1 FROM public.meeting_attendance')).rows.length, 0);
  });

  it('makes a task from an action item once, only for people who may create tasks', async () => {
    const { room } = (await send(member, 'POST', '/items', { kind: 'ACTION', body: 'Book a room' })).body;
    const { id } = room.items.at(-1);
    const values = { personId: member.id, deadline: '2026-03-10' };
    assert.equal((await send(member, 'POST', `/items/${id}/task`, values)).status, 403);
    assert.equal((await send(founder, 'POST', `/items/${id}/task`, values)).status, 201);
    assert.equal((await send(founder, 'POST', `/items/${id}/task`, values)).status, 409);
  });

  it('changes who is invited and keeps the answers', async () => {
    await t.query("UPDATE public.meeting_participants SET status = 'ACCEPTED' WHERE profile_id = $1", [member.id]);
    assert.equal((await send(member, 'PUT', '/participants', { personIds: [outsider.id] })).status, 403);
    const { room } = (await send(founder, 'PUT', '/participants', { personIds: [member.id, outsider.id] })).body;
    assert.deepEqual(room.invited.map(({ person, status }) => [person.full_name, status]), [['Mina Moss', 'ACCEPTED'], ['Otto Out', 'INVITED']]);
    assert.equal((await send(outsider, 'GET')).status, 200);
    assert.equal((await send(founder, 'PUT', '/participants', { personIds: [] })).status, 400);
  });
});
