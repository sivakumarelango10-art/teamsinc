import { describe, it, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTestDatabase } from './helpers/testDatabase.js';
import { startTestApi } from './helpers/testApi.js';
import { useTestServices } from './helpers/testServices.js';
import { transaction } from '../server/db.js';
import { remindOfJourneys } from '../server/services/lifecycleService.js';
import { dueDay, missingInProfile, progressOf } from '../src/utils/lifecycle.js';

const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

describe('Joining and leaving', () => {
  let t, api, world, founder, admin, lead, asha, ben, department, other;
  before(async () => {
    t = await useTestDatabase();
    api = await startTestApi();
    world = useTestServices();
    [founder, admin, lead, asha, ben] = await Promise.all([t.createUser('Boss', 'FOUNDER'), t.createUser('Ada', 'ADMIN'), t.createUser('Lead'), t.createUser('Asha Rao'), t.createUser('Ben')]);
    department = (await t.query("INSERT INTO public.departments (name, manager_id) VALUES ('Backend', $1) RETURNING id", [lead.id])).rows[0].id;
    other = (await t.query("INSERT INTO public.departments (name) VALUES ('Design') RETURNING id")).rows[0].id;
  });
  beforeEach(async () => {
    for (const table of ['journeys', 'requests', 'assets', 'collaboration_notifications', 'tasks', 'projects', 'journey_templates WHERE department_id IS NOT NULL', 'department_members', 'kb_spaces', 'integrations', 'workflows']) await t.query(`DELETE FROM public.${table}`);
    await t.query("DELETE FROM public.profiles WHERE id <> ALL($1)", [[founder, admin, lead, asha, ben].map(({ id }) => id)]);
    await t.as(founder, 'UPDATE public.profiles SET is_active = true');
    await t.query('INSERT INTO public.department_members (department_id, user_id) VALUES ($1, $2), ($1, $3)', [department, asha.id, lead.id]);
  });
  after(async () => { world.close(); await api.close(); });

  const send = (user, method, path = '', body = undefined) => api.request(user, method, `/api/v1/lifecycle${path}`, body);
  const ok = async (user, method, path, body) => { const result = await send(user, method, path, body); assert.ok(result.status < 300, `${result.status} ${result.body.error}`); return result.body; };
  const refused = async (status, user, method, path, body) => { const result = await send(user, method, path, body); assert.equal(result.status, status, JSON.stringify(result.body)); return result.body.error; };
  const decide = async (user, requestId, decision = 'APPROVE') => { const { body: { request } } = await api.request(user, 'GET', `/api/v1/requests/${requestId}`); return api.request(user, 'POST', `/api/v1/requests/${requestId}/decision`, { stageId: request.stageId, decision, note: 'Because' }); };
  const nina = (values) => ({ fullName: 'Nina New', email: 'Nina@Example.test', departmentId: department, day: day(3), ...values });
  const noticesOf = async (user, type) => (await t.query('SELECT message FROM public.collaboration_notifications WHERE recipient_id = $1 AND type = $2', [user.id, type])).rows.map(({ message }) => message);
  const profileOf = async (email) => (await t.query('SELECT * FROM public.profiles WHERE email = $1', [email])).rows[0];
  const signIn = async (profile) => { const auth_user_id = crypto.randomUUID(); await t.query('INSERT INTO auth.users (id, email) VALUES ($1, $2)', [auth_user_id, profile.email]); return { ...profile, auth_user_id }; };

  it('counts days forwards from the first and backwards from the last day', () => {
    assert.equal(dueDay('ONBOARDING', '2027-02-27', 2), '2027-03-01');
    assert.equal(dueDay('OFFBOARDING', '2027-03-01', 2), '2027-02-27');
    assert.deepEqual(progressOf([{ state: 'DONE' }, { state: 'SKIPPED' }, { state: 'OPEN' }]), { done: 2, total: 3, percent: 67 });
    assert.deepEqual(missingInProfile({ hasPicture: true, hasPhone: false, hasBio: true }), ['a phone number']);
  });

  // ─── Joining ──────────────────────────────────────────────────────────────
  it('creates the account of a new member only after an Admin approved it', async () => {
    const { journey } = await ok(lead, 'POST', '/members', nina({ note: 'Knows Postgres' }));
    assert.deepEqual([journey.status, journey.person, journey.items.length], ['REQUESTED', null, 0]);
    assert.equal(await profileOf('nina@example.test'), undefined, 'no account before the decision');
    assert.equal((await decide(lead, journey.requestId)).status, 403, 'not their own proposal');
    assert.equal((await decide(admin, journey.requestId)).status, 200);
    const started = (await ok(lead, 'GET', `/${journey.id}`)).journey;
    assert.equal(started.status, 'ACTIVE');
    assert.match(started.welcome, /^Welcome to the team, Nina!/);
    assert.equal(started.items.length, 5);
    assert.equal(started.items[0].dueOn, day(4));
    const profile = await profileOf('nina@example.test');
    assert.deepEqual([profile.role, profile.is_active], ['MEMBER', true]);
    assert.equal((await t.query('SELECT 1 FROM public.department_members WHERE user_id = $1 AND department_id = $2', [profile.id, department])).rows.length, 1);
    assert.equal((await noticesOf(profile, 'WELCOME')).length, 1);
    assert.equal((await noticesOf(lead, 'NEW_MEMBER')).length, 1);
  });

  it('declines a proposal without leaving an account', async () => {
    const { journey } = await ok(lead, 'POST', '/members', nina());
    assert.equal((await decide(admin, journey.requestId, 'REJECT')).status, 200);
    assert.equal((await ok(lead, 'GET', `/${journey.id}`)).journey.status, 'DECLINED');
    assert.equal(await profileOf('nina@example.test'), undefined);
    const again = (await ok(lead, 'POST', '/members', nina())).journey;
    assert.equal((await ok(lead, 'POST', `/${again.id}/cancel`)).journey.status, 'CANCELLED');
    assert.equal((await t.query('SELECT status FROM public.requests WHERE id = $1', [again.requestId])).rows[0].status, 'CANCELLED');
  });

  it('lets nobody propose more than they may', async () => {
    await refused(403, asha, 'POST', '/members', nina());
    await refused(403, lead, 'POST', '/members', nina({ departmentId: other }));
    await refused(400, lead, 'POST', '/members', nina({ departmentId: '' }));
    await refused(403, lead, 'POST', '/members', nina({ role: 'ADMIN' }));
    await refused(403, admin, 'POST', '/members', nina({ role: 'ADMIN' }));
    await refused(400, admin, 'POST', '/members', nina({ role: 'FOUNDER' }));
    await refused(400, admin, 'POST', '/members', nina({ email: 'nina' }));
    await refused(409, admin, 'POST', '/members', nina({ email: asha.email.toUpperCase() }));
    await ok(lead, 'POST', '/members', nina());
    await refused(409, admin, 'POST', '/members', nina());
    assert.equal((await ok(founder, 'POST', '/members', nina({ email: 'adam@example.test', role: 'ADMIN' }))).journey.status, 'ACTIVE', 'the Founder needs no approval');
  });

  it('uses the checklist of the department and finishes what finishes by itself', async () => {
    const space = (await t.query("INSERT INTO public.kb_spaces (name, access, created_by) VALUES ('Company', 'WORKSPACE', $1) RETURNING id", [admin.id])).rows[0].id;
    const article = async (title, category) => (await t.query("INSERT INTO public.kb_articles (space_id, title, body, category, version, published_at) VALUES ($1, $2, 'Text', $3, 1, now()) RETURNING id", [space, title, category])).rows[0].id;
    const [listed, suggested] = [await article('How we work', 'GUIDE'), await article('Your first week', 'ONBOARDING')];
    const items = [
      { kind: 'TASK', title: 'Set up your computer', doer: 'PERSON', days: 1 }, { kind: 'ARTICLE', title: 'Read how we work', doer: 'PERSON', days: 1, articleId: listed }, { kind: 'PROFILE', title: 'Fill in your profile', doer: 'PERSON', days: 1 },
      { kind: 'DOCUMENT', title: 'Signed agreement', doer: 'PERSON', days: 2 }, { kind: 'STEP', title: 'Say hello', doer: 'MENTOR', days: 1 }
    ];
    const save = (user, values) => send(user, 'POST', '/templates', { kind: 'ONBOARDING', departmentId: department, name: 'Backend', welcome: 'Hello {name}, welcome to {department}.', items, ...values });
    assert.equal((await save(lead)).status, 403);
    assert.equal((await save(admin, { items: [{ kind: 'TASK', title: 'Their work', doer: 'ADMIN' }] })).status, 400);
    assert.equal((await save(admin, { items: [{ ...items[1], articleId: crypto.randomUUID() }] })).status, 400);
    assert.equal((await save(admin)).status, 201);
    assert.equal((await save(admin)).status, 409, 'one per department');

    const { journey } = await ok(admin, 'POST', '/members', nina({ mentorId: ben.id }));
    assert.equal(journey.welcome, 'Hello Nina, welcome to Backend.');
    const person = await signIn(await profileOf('nina@example.test'));
    const seen = async (user = person) => (await ok(user, 'GET', `/${journey.id}`)).journey;
    const states = async (user) => (await seen(user)).items.map(({ state }) => state);
    let mine = await seen();
    assert.deepEqual(mine.items.map(({ canDo }) => canDo), [true, true, true, true, false]);
    assert.deepEqual(mine.items[2].missing, ['a picture', 'a phone number', 'a few words about you']);
    assert.deepEqual(mine.articles.map(({ id }) => id), [suggested], 'the listed one is not suggested again');
    for (const item of mine.items.slice(0, 3)) await refused(409, person, 'PUT', `/${journey.id}/items/${item.id}`, { state: 'DONE' });

    const { rows: [task] } = await t.query('SELECT * FROM public.tasks WHERE id = $1', [mine.items[0].taskId]);
    assert.deepEqual([task.title, task.assigned_to, task.department_id], ['Set up your computer', person.id, department]);
    await t.as(person, "UPDATE public.tasks SET status = 'COMPLETED' WHERE id = $1", [task.id]);
    assert.equal((await api.request(person, 'GET', `/api/v1/knowledge/articles/${listed}?countView=true`)).status, 200);
    await t.query("INSERT INTO public.kb_views (profile_id, article_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [person.id, listed]);
    await t.query("UPDATE public.profiles SET avatar_url = 'https://example.test/a.png' WHERE id = $1", [person.id]);
    await t.query("INSERT INTO public.profile_details (profile_id, phone, bio) VALUES ($1, '+919876543210', 'Hello') ON CONFLICT (profile_id) DO UPDATE SET phone = '+919876543210', bio = 'Hello'", [person.id]);
    assert.deepEqual(await states(ben), ['DONE', 'DONE', 'DONE', 'OPEN', 'OPEN'], 'the mentor sees it too');

    // Documents: the person and Admins only.
    mine = await seen();
    const path = `${person.auth_user_id}/agreement.pdf`;
    await t.as(person, "INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('workspace-files', $1, $2, $3)", [path, person.auth_user_id, JSON.stringify({ size: 5, mimetype: 'application/pdf' })]);
    const documents = `/${journey.id}/items/${mine.items[3].id}`;
    await refused(409, person, 'PUT', documents, { state: 'DONE' });
    await refused(403, ben, 'POST', `${documents}/files`, { files: [{ path, name: 'agreement.pdf' }] });
    await ok(person, 'POST', `${documents}/files`, { files: [{ path, name: 'agreement.pdf' }] });
    const canOpen = async (user) => (await t.as(user, 'SELECT 1 FROM storage.objects WHERE name = $1', [path])).rows.length;
    assert.deepEqual([await canOpen(person), await canOpen(admin), await canOpen(ben), await canOpen(lead), await canOpen(asha)], [1, 1, 0, 0, 0]);
    const forMentor = (await seen(ben)).items[3];
    assert.deepEqual([forMentor.files, forMentor.fileCount, forMentor.state], [[], 1, 'DONE']);
    await ok(admin, 'PUT', documents, { state: 'OPEN', note: 'Page 2 is missing' });
    assert.equal((await noticesOf(person, 'STEP_REOPENED')).length, 1);
    await refused(403, ben, 'PUT', documents, { state: 'SKIPPED', note: 'No' });

    // Completing needs every step.
    assert.match(await refused(409, admin, 'POST', `/${journey.id}/complete`), /2 open steps/);
    await refused(400, admin, 'PUT', documents, { state: 'SKIPPED' });
    await ok(admin, 'PUT', documents, { state: 'SKIPPED', note: 'On paper' });
    await refused(403, person, 'PUT', `/${journey.id}/items/${mine.items[4].id}`, { state: 'DONE' });
    await ok(ben, 'PUT', `/${journey.id}/items/${mine.items[4].id}`, { state: 'DONE' });
    await refused(403, ben, 'POST', `/${journey.id}/complete`);
    const done = (await ok(admin, 'POST', `/${journey.id}/complete`)).journey;
    assert.deepEqual([done.status, done.progress.percent, done.report.steps.length], ['DONE', 100, 5]);
    await refused(409, admin, 'PUT', documents, { state: 'OPEN' });
  });

  it('starts the checklist for somebody who has an account already, and moves it with the day', async () => {
    await refused(403, lead, 'POST', '/onboarding', { personId: asha.id, day: day(0) });
    await refused(400, admin, 'POST', '/onboarding', { personId: asha.id, mentorId: asha.id, day: day(0) });
    const { journey } = await ok(admin, 'POST', '/onboarding', { personId: asha.id, mentorId: ben.id, day: day(0) });
    await refused(409, admin, 'POST', '/onboarding', { personId: asha.id, day: day(0) });
    const moved = (await ok(admin, 'PUT', `/${journey.id}`, { day: day(5), mentorId: lead.id })).journey;
    assert.deepEqual([moved.items[0].dueOn, moved.mentor.id], [day(6), lead.id]);
    await refused(403, asha, 'PUT', `/${journey.id}`, { day: day(9) });
    assert.equal((await send(ben, 'GET', `/${journey.id}`)).status, 404, 'no mentor any more');
  });

  // ─── Leaving ──────────────────────────────────────────────────────────────
  it('needs the manager and then an Admin when somebody asks to leave', async () => {
    const { journey } = await ok(asha, 'POST', '/leaving', { day: day(30), reason: 'Moving to Pune' });
    await refused(409, asha, 'POST', '/leaving', { day: day(30) });
    assert.equal((await ok(asha, 'GET')).journeys.length, 1);
    assert.ok(!JSON.stringify((await ok(lead, 'GET', `/${journey.id}`)).journey).includes('Pune'), 'the reason stays with the request');
    assert.equal((await decide(lead, journey.requestId)).status, 200);
    assert.equal((await ok(asha, 'GET', `/${journey.id}`)).journey.status, 'REQUESTED');
    assert.equal((await decide(admin, journey.requestId)).status, 200);
    const running = (await ok(asha, 'GET', `/${journey.id}`)).journey;
    assert.deepEqual([running.status, running.items.length, running.access], ['ACTIVE', 4, null]);
    assert.equal((await profileOf(asha.email)).is_active, true, 'an approval does not end the access');
  });

  it('hides a request about somebody from that person until it is decided', async () => {
    assert.deepEqual((await ok(lead, 'GET')).myPeople.sort(), [asha.id, lead.id].sort());
    await refused(403, lead, 'POST', '/leaving', { personId: ben.id, day: day(3) });
    await refused(403, asha, 'POST', '/leaving', { personId: lead.id, day: day(3) });
    await refused(403, admin, 'POST', '/leaving', { personId: founder.id, day: day(3) });
    await refused(409, founder, 'POST', '/leaving', { day: day(3) });
    const { journey } = await ok(lead, 'POST', '/leaving', { personId: asha.id, day: day(3), reason: 'Private' });
    assert.equal((await send(asha, 'GET', `/${journey.id}`)).status, 404);
    assert.equal((await t.as(asha, 'SELECT 1 FROM public.journeys')).rows.length, 0);
    assert.equal((await t.as(ben, 'SELECT 1 FROM public.journey_items')).rows.length, 0);
    assert.equal((await decide(admin, journey.requestId)).status, 200);
    assert.equal((await send(asha, 'GET', `/${journey.id}`)).status, 200);
  });

  it('hands over the work, ends the access and reports how it ended', async () => {
    const add = async (table, values) => (await t.query(`INSERT INTO public.${table} (${Object.keys(values).join(', ')}) VALUES (${Object.keys(values).map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, Object.values(values))).rows[0].id;
    const [open, second, done] = [await add('tasks', { title: 'Open work', deadline: day(9), assigned_to: asha.id }), await add('tasks', { title: 'More work', deadline: day(9), assigned_to: asha.id }), await add('tasks', { title: 'Old work', deadline: day(-9), assigned_to: asha.id, status: 'COMPLETED' })];
    const project = await add('projects', { name: 'Portal', owner_id: asha.id });
    await add('integrations', { provider: 'gmail', owner_id: asha.id, account: 'asha@example.com' });
    await add('ai_keys', { profile_id: asha.id, provider: 'groq', encrypted_key: 'x', last_four: '1234', model: 'm' });
    const flow = await add('workflows', { name: 'Mine', status: 'ACTIVE', trigger: 'task_created', owner_id: asha.id, scope: 'PERSONAL', draft: '{}', live: '{}' });
    const assets = (await ok(admin, 'POST', '/assets', { name: 'ThinkPad', kind: 'LAPTOP', tag: 'SN-1', holderId: asha.id })).assets;

    const { journey } = await ok(founder, 'POST', '/leaving', { personId: asha.id, day: day(2) });
    assert.equal(journey.status, 'ACTIVE');
    assert.deepEqual([journey.work.tasks.length, journey.work.projects.length, journey.assets.length, journey.access.connections.length, journey.access.aiKeys], [2, 1, 1, 1, 1]);
    assert.equal((await ok(lead, 'GET', `/${journey.id}`)).journey.access, null, 'only Admins see the accesses');

    for (const [path, body] of [['handover', { kind: 'tasks', toId: ben.id }], ['access'], ['complete'], ['cancel']]) await refused(403, lead, 'POST', `/${journey.id}/${path}`, body);
    await refused(400, admin, 'POST', `/${journey.id}/handover`, { kind: 'tasks', toId: asha.id });
    await refused(400, admin, 'POST', `/${journey.id}/handover`, { kind: 'secrets', toId: ben.id });
    await refused(409, admin, 'POST', `/${journey.id}/handover`, { kind: 'tasks', toId: ben.id, ids: [done] });
    await ok(admin, 'POST', `/${journey.id}/handover`, { kind: 'tasks', toId: ben.id, ids: [open] });
    assert.match(await refused(409, admin, 'POST', `/${journey.id}/complete`), /4 open steps, 1 task without a new owner, 1 project without a new owner, 1 piece of equipment not returned, access that has not ended/);
    await ok(admin, 'POST', `/${journey.id}/handover`, { kind: 'tasks', toId: ben.id });
    await ok(admin, 'POST', `/${journey.id}/handover`, { kind: 'projects', toId: lead.id });
    const owners = (await t.query('SELECT id, assigned_to FROM public.tasks')).rows;
    assert.deepEqual([open, second, done].map((id) => owners.find((task) => task.id === id).assigned_to), [ben.id, ben.id, asha.id], 'finished work stays with who did it');
    assert.equal((await t.query('SELECT owner_id FROM public.projects WHERE id = $1', [project])).rows[0].owner_id, lead.id);
    assert.equal((await t.query('SELECT count(*)::int FROM public.task_transfer_history WHERE to_user_id = $1', [ben.id])).rows[0].count, 2);
    assert.equal((await noticesOf(ben, 'WORK_HANDED_OVER')).length, 2);

    const { journey: closed, notWithdrawn } = await ok(admin, 'POST', `/${journey.id}/access`);
    assert.deepEqual([closed.access.isOpen, notWithdrawn], [false, []]);
    assert.equal((await profileOf(asha.email)).is_active, false);
    assert.equal((await t.query('SELECT status FROM public.workflows WHERE id = $1', [flow])).rows[0].status, 'PAUSED');
    assert.equal((await send(asha, 'GET')).status, 403, 'the account is closed');

    await ok(admin, 'PUT', `/assets/${assets[0].id}`, { ...assets[0], holderId: '' });
    for (const item of closed.items) await ok(admin, 'PUT', `/${journey.id}/items/${item.id}`, { state: 'DONE' });
    const { report, status } = (await ok(admin, 'POST', `/${journey.id}/complete`)).journey;
    assert.equal(status, 'DONE');
    assert.deepEqual(report.handedOver.map(({ kind, count, to }) => [kind, count, to]), [['tasks', 1, 'Ben'], ['tasks', 1, 'Ben'], ['projects', 1, 'Lead']]);
    assert.deepEqual([report.returned.map(({ name }) => name), Boolean(report.accessEndedAt), report.steps.length], [['ThinkPad'], true, 4]);
    assert.equal((await t.query('SELECT count(*)::int FROM public.profiles WHERE id = $1', [asha.id])).rows[0].count, 1, 'nothing of the person is deleted');
  });

  it('protects Founders and does not let anybody end their own access', async () => {
    const second = await signIn((await t.query("INSERT INTO public.profiles (full_name, email, role) VALUES ('Second', 'second@example.test', 'FOUNDER') RETURNING *")).rows[0]);
    const { journey } = await ok(founder, 'POST', '/leaving', { personId: second.id, day: day(2) });
    await refused(403, second, 'POST', `/${journey.id}/access`);
    const answer = await send(admin, 'POST', `/${journey.id}/access`);
    assert.equal(answer.status, 403, JSON.stringify(answer.body));
    assert.equal((await profileOf(second.email)).is_active, true);
  });

  // ─── Equipment and reminders ──────────────────────────────────────────────
  it('shows equipment to its holder, their manager and the leadership', async () => {
    await refused(403, lead, 'POST', '/assets', { name: 'Phone', kind: 'PHONE' });
    const { assets: [asset] } = await ok(admin, 'POST', '/assets', { name: 'Phone', kind: 'PHONE', tag: 'P-1', holderId: asha.id });
    await refused(409, admin, 'POST', '/assets', { name: 'Other phone', kind: 'PHONE', tag: 'p-1' });
    const count = async (user) => (await ok(user, 'GET', '/assets')).assets.length;
    assert.deepEqual([await count(asha), await count(lead), await count(founder), await count(ben)], [1, 1, 1, 0]);
    assert.equal((await noticesOf(asha, 'EQUIPMENT_GIVEN')).length, 1);
    await refused(400, admin, 'PUT', `/assets/${asset.id}`, { ...asset, holderId: asha.id, state: 'RETIRED' });
    await refused(409, admin, 'DELETE', `/assets/${asset.id}`);
    await assert.rejects(t.as(asha, 'UPDATE public.assets SET holder_id = NULL'), /permission denied/);
    await ok(admin, 'PUT', `/assets/${asset.id}`, { ...asset, holderId: '' });
    await ok(admin, 'DELETE', `/assets/${asset.id}`);
  });

  it('reminds of late steps and of access that is still open, once', async () => {
    const { journey } = await ok(founder, 'POST', '/leaving', { personId: asha.id, day: day(1) });
    await t.query('UPDATE public.journey_items SET due_on = $2 WHERE journey_id = $1', [journey.id, day(-2)]);
    await t.query('UPDATE public.journeys SET day = $2 WHERE id = $1', [journey.id, day(-2)]);
    assert.equal(await transaction(remindOfJourneys), 5);
    assert.equal(await transaction(remindOfJourneys), 0);
    assert.deepEqual([(await noticesOf(asha, 'STEP_LATE')).length, (await noticesOf(lead, 'STEP_LATE')).length, (await noticesOf(admin, 'STEP_LATE')).length, (await noticesOf(admin, 'ACCESS_STILL_OPEN')).length], [1, 2, 1, 1]);
  });
});
