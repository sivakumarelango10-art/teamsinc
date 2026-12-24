import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTestDatabase } from './helpers/testDatabase.js';
import { startTestApi } from './helpers/testApi.js';
import { addDays, todayIn } from '../server/utils/workdays.js';

describe('Recognition, suggestions and surveys', () => {
  let t, api, founder, admin, asha, ben, cara, dina, eli, department;
  const until = addDays(todayIn('Asia/Kolkata'), 5);
  before(async () => {
    t = await useTestDatabase();
    api = await startTestApi();
    [founder, admin, asha, ben, cara, dina, eli] = await Promise.all([t.createUser('Boss', 'FOUNDER'), t.createUser('Ada', 'ADMIN'), ...['Asha', 'Ben', 'Cara', 'Dina', 'Eli'].map((name) => t.createUser(name))]);
    department = (await t.query("INSERT INTO public.departments (name, manager_id) VALUES ('Design', $1) RETURNING id", [asha.id])).rows[0].id;
    for (const person of [asha, ben, cara, dina, eli]) await t.query('INSERT INTO public.department_members (department_id, user_id) VALUES ($1, $2)', [department, person.id]);
  });
  after(() => api.close());
  const send = (user, method, path, body) => api.request(user, method, `/api/v1/recognition${path}`, body);
  const kudosOf = async (user, query = '') => (await send(user, 'GET', `/kudos${query}`)).body.kudos;

  it('shows a recognition only to the people it is meant for', async () => {
    const give = (values) => send(asha, 'POST', '/kudos', { personIds: [ben.id], ...values });
    assert.equal((await send(asha, 'POST', '/kudos', { personIds: [asha.id], message: 'I am great' })).status, 400);
    for (const [visibility, message] of [['TEAM', 'For all'], ['DEPARTMENT', 'For design'], ['PRIVATE', 'For Ben']]) assert.equal((await give({ visibility, message })).status, 201);
    const seen = async (user) => (await kudosOf(user)).map(({ message }) => message).sort();
    assert.deepEqual(await seen(ben), ['For Ben', 'For all', 'For design']);
    assert.deepEqual(await seen(cara), ['For all', 'For design']);
    assert.deepEqual(await seen(founder), ['For all'], 'private means private, also for the Founder');
    assert.equal((await t.query("SELECT 1 FROM public.collaboration_notifications WHERE type = 'KUDOS_RECEIVED' AND recipient_id = $1", [ben.id])).rows.length, 3);
  });

  it('lets the recipient keep it out of the feed', async () => {
    const [{ id }] = (await kudosOf(ben)).filter(({ message }) => message === 'For all');
    assert.equal((await send(cara, 'PUT', `/kudos/${id}/hidden`, { isHidden: true })).status, 404);
    await send(ben, 'PUT', `/kudos/${id}/hidden`, { isHidden: true });
    assert.equal((await kudosOf(founder)).length, 0);
    assert.equal((await kudosOf(ben)).length, 3);
    assert.equal((await send(founder, 'GET', '/highlights')).body.highlights.departments.length, 0);
    await send(ben, 'PUT', `/kudos/${id}/hidden`, { isHidden: false });
    const { highlights } = (await send(founder, 'GET', '/highlights')).body;
    assert.deepEqual(highlights.departments.map(({ name, count }) => [name, count]), [['Design', 1]]);
    assert.equal((await send(cara, 'DELETE', `/kudos/${id}`)).status, 404);
    assert.equal((await send(admin, 'DELETE', `/kudos/${id}`)).status, 200);
  });

  it('stores an anonymous suggestion without a trace of the person', async () => {
    await send(ben, 'POST', '/suggestions', { body: 'More quiet time please', isAnonymous: true });
    const { rows: [row] } = await t.query('SELECT * FROM public.suggestions');
    assert.equal(row.author_id, null);
    assert.ok(row.visible_from > new Date(Date.now() + 3600_000), 'it appears later, so the moment says nothing');
    assert.ok(!JSON.stringify(row).includes(ben.id));
    assert.equal((await t.query("SELECT 1 FROM public.collaboration_notifications WHERE type = 'SUGGESTION'")).rows.length, 0);
    assert.equal((await t.query('SELECT 1 FROM public.workspace_audit WHERE actor_id = $1', [ben.id])).rows.length, 0);
    assert.equal((await send(admin, 'GET', '/suggestions')).body.suggestions.length, 0);
    await t.query('UPDATE public.suggestions SET visible_from = now()');
    const [suggestion] = (await send(admin, 'GET', '/suggestions')).body.suggestions;
    assert.deepEqual([suggestion.author, suggestion.isAnonymous], [null, true]);
    await assert.rejects(t.query('UPDATE public.suggestions SET author_id = $1', [ben.id]), /check/i);
  });

  it('keeps feedback for the leadership away from others, and answers it', async () => {
    await send(cara, 'POST', '/suggestions', { body: 'My lead is never here', audience: 'LEADERS' });
    const find = async (user) => (await send(user, 'GET', '/suggestions')).body.suggestions.find(({ body }) => body.startsWith('My lead'));
    assert.equal(await find(ben), undefined);
    const { id } = await find(admin);
    assert.equal((await send(ben, 'PUT', `/suggestions/${id}/vote`, { isFor: true })).status, 404);
    assert.equal((await send(cara, 'PUT', `/suggestions/${id}/answer`, { status: 'DONE' })).status, 403);
    assert.equal((await send(admin, 'PUT', `/suggestions/${id}/answer`, { status: 'PLANNED', reply: 'We will talk' })).status, 200);
    await send(admin, 'POST', `/suggestions/${id}/comments`, { body: 'Thank you' });
    const found = await find(cara);
    assert.deepEqual([found.status, found.reply, found.comments.length], ['PLANNED', 'We will talk', 1]);
  });

  const questions = [{ kind: 'SCALE', body: 'How was the month?' }, { kind: 'TEXT', body: 'What should change?' }];
  it('refuses an anonymous survey that could not be anonymous', async () => {
    const create = (user, values) => send(user, 'POST', '/surveys', { title: 'Month', questions, closesOn: until, isAnonymous: true, ...values });
    assert.equal((await create(ben)).status, 403);
    assert.equal((await create(asha)).status, 403, 'a department manager asks the own department only');
    assert.equal((await create(founder, { minAnswers: 2 })).status, 400);
    assert.match((await create(founder, { departmentId: department, minAnswers: 6 })).body.error, /recognised/);
    assert.equal((await create(asha, { departmentId: department, questions: [{ kind: 'CHOICE', body: 'Which?', options: ['a'] }] })).status, 400);
  });

  it('protects who said what in an anonymous survey', async () => {
    const { survey } = (await send(asha, 'POST', '/surveys', { title: 'Month', questions, closesOn: until, isAnonymous: true, departmentId: department })).body;
    const [scale, text] = survey.questions;
    assert.equal((await send(admin, 'POST', `/surveys/${survey.id}/answers`, { answers: { [scale.id]: '5' } })).status, 403, 'not asked');
    assert.equal((await send(ben, 'POST', `/surveys/${survey.id}/answers`, { answers: { [scale.id]: '9' } })).status, 400);
    for (const [index, person] of [asha, ben, cara, dina].entries()) assert.equal((await send(person, 'POST', `/surveys/${survey.id}/answers`, { answers: { [scale.id]: String(index + 1), ...(index < 2 && { [text.id]: `Text of ${person.full_name}` }) } })).status, 201);
    assert.equal((await send(ben, 'POST', `/surveys/${survey.id}/answers`, { answers: { [scale.id]: '1' } })).status, 409);

    const { rows } = await t.query('SELECT * FROM public.survey_answers');
    assert.ok(rows.every((row) => row.profile_id === null));
    assert.deepEqual(Object.keys(rows[0]).sort(), ['id', 'profile_id', 'question_id', 'value']);
    assert.equal(new Set((await t.query('SELECT xmin::text AS x FROM public.survey_answers')).rows.map(({ x }) => x)).size, 1, 'all rows come from the last transaction');
    assert.equal(new Set((await t.query('SELECT xmin::text AS x FROM public.survey_participation')).rows.map(({ x }) => x)).size, 1);
    await assert.rejects(t.query('UPDATE public.survey_answers SET profile_id = $1', [ben.id]), /cannot name a person/);
    await assert.rejects(t.query('UPDATE public.surveys SET is_anonymous = false'), /promised/);
    for (const user of [founder, asha]) {
      assert.equal((await t.as(user, 'SELECT 1 FROM public.survey_answers')).rows.length, 0);
      assert.ok((await t.as(user, 'SELECT profile_id FROM public.survey_participation')).rows.every(({ profile_id: id }) => id === user.id));
    }

    assert.equal((await send(asha, 'GET', `/surveys/${survey.id}`)).body.survey.results.state, 'OPEN', 'nothing before the end');
    const early = (await send(asha, 'POST', `/surveys/${survey.id}/close`)).body.survey;
    assert.deepEqual([early.answered, early.results.state], [4, 'TOO_FEW']);
    await t.query('UPDATE public.surveys SET closed_at = NULL WHERE id = $1', [survey.id]);
    await send(eli, 'POST', `/surveys/${survey.id}/answers`, { answers: { [scale.id]: '5' } });
    await send(asha, 'POST', `/surveys/${survey.id}/close`);
    const { results } = (await send(ben, 'GET', `/surveys/${survey.id}`)).body.survey;
    assert.equal(results.state, 'READY');
    assert.deepEqual([results.questions[0].average, results.questions[0].count], [3, 5]);
    assert.deepEqual(results.questions[1], { id: text.id, count: null }, 'two texts are too few to show');
  });

  it('shows names in a survey that says so', async () => {
    const { survey } = (await send(founder, 'POST', '/surveys', { title: 'Offsite', kind: 'RETROSPECTIVE', questions: [{ kind: 'CHOICE', body: 'Where?', options: ['Sea', 'Hills'] }, questions[1]], closesOn: until, isAnonymous: false, sharesResults: false })).body;
    await send(ben, 'POST', `/surveys/${survey.id}/answers`, { answers: { [survey.questions[0].id]: 'Sea', [survey.questions[1].id]: 'Longer' } });
    await send(founder, 'POST', `/surveys/${survey.id}/close`);
    const { results } = (await send(founder, 'GET', `/surveys/${survey.id}`)).body.survey;
    assert.deepEqual(results.questions[0].counts, [['Sea', 1], ['Hills', 0]]);
    assert.equal(results.questions[1].texts[0].author.full_name, 'Ben');
    assert.equal((await send(ben, 'GET', `/surveys/${survey.id}`)).body.survey.results.state, 'PRIVATE');
  });
});
