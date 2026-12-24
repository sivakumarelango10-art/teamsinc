import { describe, it, before, beforeEach, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { useTestDatabase } from './helpers/testDatabase.js';
import { startTestApi } from './helpers/testApi.js';
import { runAutomations } from '../server/services/workflowEngine.js';
import { setTestTransport } from '../server/utils/safeFetch.js';
import { addDays, todayIn } from '../server/utils/workdays.js';

const today = todayIn('Asia/Kolkata');
const tell = (id, text, next = {}, people = ['ref:person']) => ({ id, kind: 'ACTION', type: 'notify', config: { people, title: 'Note', text }, next });
const rule = (field, operator, value) => ({ match: 'ALL', groups: [{ match: 'ALL', rules: [{ field, operator, value }] }] });

describe('Workflow studio', () => {
  let t, api, founder, admin, lead, asha, ben, department;
  before(async () => {
    t = await useTestDatabase();
    api = await startTestApi();
    [founder, admin, lead, asha, ben] = await Promise.all([t.createUser('Boss', 'FOUNDER'), t.createUser('Ada', 'ADMIN'), t.createUser('Lead'), t.createUser('Asha'), t.createUser('Ben')]);
    department = (await t.query("INSERT INTO public.departments (name, manager_id) VALUES ('Backend', $1) RETURNING id", [lead.id])).rows[0].id;
    await t.query('INSERT INTO public.department_members (department_id, user_id) VALUES ($1, $2), ($1, $3)', [department, asha.id, lead.id]);
  });
  beforeEach(async () => { for (const table of ['workflows', 'workflow_events', 'collaboration_notifications', 'tasks', 'requests']) await t.query(`DELETE FROM public.${table}`); });
  afterEach(() => setTestTransport());
  after(() => api.close());
  const send = (user, method, path = '', body = undefined) => api.request(user, method, `/api/v1/automations${path}`, body);
  const create = async (values, user = admin) => { const { status, body } = await send(user, 'POST', '', { name: 'Test automation', trigger: 'TASK_CREATED', ...values }); assert.equal(status, 201, body.error); return body.workflow; };
  const publish = (id, user = admin) => send(user, 'PUT', `/${id}/status`, { status: 'ACTIVE' });
  const switchOn = async (values, user = admin) => { const { id } = await create(values, user); const { status, body } = await publish(id, user); assert.equal(status, 200, body.error); return body.workflow; };
  const addTask = async (values = {}) => {
    const task = { title: 'Fix login', status: 'TODO', priority: 'HIGH', assigned_to: asha.id, assigned_by: admin.id, deadline: addDays(today, 3), department_id: department, ...values };
    return (await t.query(`INSERT INTO public.tasks (${Object.keys(task).join(', ')}) VALUES (${Object.keys(task).map((_, index) => `$${index + 1}`).join(', ')}) RETURNING id`, Object.values(task))).rows[0].id;
  };
  const told = async (user, type = 'WORKFLOW') => (await t.query('SELECT message FROM public.collaboration_notifications WHERE recipient_id = $1 AND type = $2 ORDER BY created_at', [user.id, type])).rows.map(({ message }) => message);
  const runs = async () => (await t.query('SELECT * FROM public.workflow_runs ORDER BY created_at, event_id')).rows;
  const pretend = (status, body, seen = []) => setTestTransport({ request: (url, options, answer) => { const request = new EventEmitter(); request.write = (text) => seen.push(text); request.end = () => queueMicrotask(() => answer(Object.assign(Readable.from([Buffer.from(body)]), { statusCode: status, headers: {} }))); return request; } });

  it('takes the first way that fits, joins the ways again and leaves the others out', async () => {
    await switchOn({ start: ['q'], steps: [
      { id: 'q', kind: 'BRANCH', ways: [{ id: 'w1', name: 'Urgent', conditions: rule('priority', 'is', 'URGENT') }, { id: 'w2', name: 'High', conditions: rule('priority', 'is', 'HIGH') }], next: { w1: ['a'], w2: ['b'], else: ['c'] } },
      tell('a', 'urgent', { then: ['z'] }), tell('b', 'high', { then: ['z'] }), tell('c', 'other'), tell('z', 'end')
    ] });
    await addTask();
    await addTask({ priority: 'LOW' });
    await runAutomations();
    assert.deepEqual(await told(asha), ['high', 'end', 'other']);
    const { run } = (await send(admin, 'GET', `/runs/${(await runs())[0].id}`)).body;
    assert.deepEqual([run.states.q.way, run.states.a], ['w2', undefined]);
    assert.match(run.steps[1].detail, /Urgent:\nNo: .*\nHigh:\nYes/);
  });

  it('waits on one way while the other goes on, and an approval decides the next step', async () => {
    await switchOn({ start: ['d', 'p'], steps: [{ id: 'd', kind: 'DELAY', config: { amount: 2, unit: 'DAYS' }, next: { then: ['later'] } }, tell('later', 'two days later'), { id: 'p', kind: 'APPROVAL', config: { approver: 'FOUNDER', text: 'Please look' }, next: { approved: ['yes'], rejected: ['no'] } }, tell('yes', 'approved'), tell('no', 'rejected')] });
    await addTask();
    await runAutomations();
    let [run] = await runs();
    assert.equal(run.status, 'WAITING');
    assert.ok(run.try_at > new Date(Date.now() + 47 * 3_600_000), 'it sleeps until the wait is over');
    const decide = (user) => api.request(user, 'POST', `/api/v1/requests/${run.steps.p.requestId}/decision`, { decision: 'REJECT', note: 'no' });
    assert.equal((await decide(asha)).status, 404);
    assert.equal((await decide(founder)).status, 200);
    await runAutomations();
    assert.deepEqual(await told(asha), ['rejected']);
    [run] = await runs();
    assert.equal(run.status, 'WAITING');
    await t.query(`UPDATE public.workflow_runs SET try_at = now(), steps = jsonb_set(steps, '{d,until}', '"2020-01-01T00:00:00Z"')`);
    await runAutomations();
    assert.deepEqual([await told(asha), (await runs())[0].status], [['rejected', 'two days later'], 'SUCCEEDED']);
  });

  it('goes the way "If it fails" instead of ending the run', async () => {
    await t.as(founder, 'UPDATE public.profiles SET is_active = false WHERE id = $1', [ben.id]);
    await switchOn({ start: ['a'], steps: [{ ...tell('a', 'hi', { then: ['b'], failed: ['c'] }), type: 'send_message', config: { people: ['ref:person'], text: 'hi' } }, tell('b', 'sent', {}, ['ref:creator']), tell('c', '{{name}} was not told', {}, ['ref:creator'])] });
    await addTask({ assigned_to: ben.id });
    await runAutomations();
    await t.as(founder, 'UPDATE public.profiles SET is_active = true WHERE id = $1', [ben.id]);
    assert.deepEqual([await told(admin), (await runs())[0].status], [['Fix login was not told'], 'SUCCEEDED']);
    assert.equal((await t.query("SELECT category FROM public.workflow_run_steps WHERE status = 'FAILED'")).rows[0].category, 'RECORD');
  });

  it('lets a member automate their own work, and nothing else', async () => {
    const mine = await switchOn({ scope: 'PERSONAL', conditions: rule('person', 'is', 'me'), actions: [{ type: 'notify', config: { people: ['me'], title: 'New', text: '{{name}}' } }] }, asha);
    assert.equal(mine.scope, 'PERSONAL');
    for (const other of [ben, admin, founder]) {
      assert.equal((await send(other, 'GET', `/${mine.id}`)).status, 404, 'not even the Founder looks into a personal automation');
      assert.equal((await t.as(other, 'SELECT 1 FROM public.workflows WHERE id = $1', [mine.id])).rows.length, 0);
    }
    await addTask();
    await addTask({ title: 'Secret of Ben', assigned_to: ben.id, department_id: null });
    await runAutomations();
    assert.deepEqual(await told(asha), ['Fix login']);
    const { runs: seen } = (await send(asha, 'GET', '/runs')).body;
    assert.ok(!JSON.stringify(seen).includes('Secret'), 'a record the member cannot see leaves no trace');
    const refused = async (values, message) => { const { id } = await create({ scope: 'PERSONAL', ...values }, asha); const { status, body } = await publish(id, asha); assert.equal(status, 400); assert.match(body.error, message); };
    await refused({ actions: [{ type: 'create_task', config: { title: 'x', person: ben.id, days: 1 } }] }, /only for the Founder and Admins/);
    await refused({ actions: [{ type: 'http_request', config: { link: 'https://example.com', method: 'GET' } }] }, /only for the Founder and Admins/);
    await refused({ actions: [{ type: 'notify', config: { people: [ben.id], title: 'x', text: 'y' } }] }, /only to you/);
    await refused({ actions: [{ type: 'notify', config: { people: ['me'], title: 'x', text: 'y' } }], settings: { hourlyLimit: 90 } }, /At most 30 runs/);
    assert.equal((await send(asha, 'POST', '', { name: 'For all', scope: 'DEPARTMENT', departmentId: department, trigger: 'TASK_CREATED', actions: [] })).status, 403);
  });

  it('refuses at the moment of running what the owner may not do', async () => {
    const { id } = await switchOn({ scope: 'PERSONAL', actions: [{ type: 'notify', config: { people: ['me'], title: 'x', text: 'y' } }] }, asha);
    // As if somebody had got past the checks of the page.
    await t.query(`UPDATE public.workflows SET live = jsonb_set(live, '{steps,0,config,people}', $2::jsonb) WHERE id = $1`, [id, JSON.stringify(['role:FOUNDER'])]);
    await addTask();
    await runAutomations();
    const [run] = await runs();
    assert.match(run.error, /only to its owner/);
    assert.equal((await told(founder)).length, 0);
    await t.query(`UPDATE public.workflows SET live = jsonb_set(live, '{steps,0}', $2::jsonb) WHERE id = $1`, [id, JSON.stringify({ id: 's1', kind: 'ACTION', type: 'create_task', config: { title: 'x', person: ben.id, days: 1 }, next: {} })]);
    await addTask();
    await runAutomations();
    assert.match((await runs())[1].error, /may not do this/);
  });

  it('gives a department to its manager', async () => {
    const make = { scope: 'DEPARTMENT', departmentId: department, trigger: 'LEAVE_SUBMITTED' };
    const askForLeave = (user, day) => t.query("INSERT INTO public.leaves (profile_id, category_id, starts_on, ends_on, days, basis) SELECT $1, id, $2, $2, 1, '{}' FROM public.leave_categories LIMIT 1", [user.id, addDays(today, day)]);
    const { id } = await switchOn({ ...make, actions: [{ type: 'notify', config: { people: ['ref:person'], title: 'x', text: 'Thank you, {{person}}' } }] }, lead);
    await switchOn({ ...make, name: 'Tells somebody else', actions: [{ type: 'notify', config: { people: [ben.id], title: 'x', text: 'y' } }] }, lead);
    assert.equal((await send(admin, 'GET', `/${id}`)).status, 200);
    assert.equal((await send(asha, 'GET', `/${id}`)).status, 404);
    await askForLeave(asha, 20);
    await runAutomations();
    assert.deepEqual([await told(asha), await told(ben)], [['Thank you, Asha'], []]);
    assert.match((await runs()).find(({ status }) => status === 'FAILED').error, /people of this department/);
    await t.query('UPDATE public.departments SET manager_id = NULL WHERE id = $1', [department]);
    await askForLeave(asha, 40);
    await runAutomations();
    await t.query('UPDATE public.departments SET manager_id = $2 WHERE id = $1', [department, lead.id]);
    assert.equal((await send(admin, 'GET', `/${id}`)).body.workflow.status, 'PAUSED', 'who no longer leads cannot go on acting for the department');
  });

  it('starts by a secret address, once for each key, and uses what was sent as data', async () => {
    const { id } = await create({ trigger: 'WEBHOOK', start: ['q'], steps: [{ id: 'q', kind: 'BRANCH', ways: [{ id: 'yes', name: 'Yes', conditions: rule('data.order.total', 'gt', '100') }], next: { yes: ['a'] } }, tell('a', 'Order {{data.order.id}} by {{data.order.by}} {{data.constructor.name}}', {}, ['role:FOUNDER'])] });
    const call = async (path, body, headers = {}) => fetch(`${api.baseUrl}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const { path } = (await send(admin, 'POST', `/${id}/hook`)).body.hook;
    assert.equal((await t.query('SELECT token_hash FROM private.workflow_hooks')).rows[0].token_hash.length, 64);
    assert.equal((await call(path, {})).status, 409, 'it is not on yet');
    await publish(id);
    assert.equal((await call(`/api/v1/hooks/${'x'.repeat(43)}`, {})).status, 404);
    const order = { order: { id: 7, total: 250, by: '{{name}}' } };
    assert.equal((await call(path, order, { 'Idempotency-Key': 'one' })).status, 202);
    assert.equal((await (await call(path, order, { 'Idempotency-Key': 'one' })).json()).isRepeated, true);
    assert.equal((await call(path, { order: { total: 'a lot' } })).status, 202);
    assert.equal((await call(path, { big: 'x'.repeat(70_000) })).status, 413);
    await runAutomations();
    assert.deepEqual(await told(founder), ['Order 7 by {{name}} (not set)']);
    assert.deepEqual((await runs()).map(({ status, data }) => [status, data]), [['SUCCEEDED', {}], ['SKIPPED', {}]], 'what was sent is not kept');
    assert.equal((await t.query("SELECT data FROM public.workflow_events LIMIT 1")).rows[0].data.data, undefined);
    const renewed = (await send(admin, 'POST', `/${id}/hook`)).body.hook.path;
    assert.equal((await call(path, order)).status, 404, 'the old address is gone');
    assert.equal((await call(renewed, order)).status, 202);
  });

  it('calls another service, hands its answer on and keeps no copy', async () => {
    const seen = [];
    pretend(200, '{"data":{"id":"A-9"}}', seen);
    await switchOn({ start: ['a'], steps: [{ id: 'a', kind: 'ACTION', type: 'http_request', config: { link: 'https://api.example.com/v1', method: 'POST', text: '{"title":"{{name}}"}', path: 'data.id' }, next: { then: ['u'] } }, { id: 'u', kind: 'ACTION', type: 'make_text', config: { text: 'no. {{a.text}}', change: 'UPPER' }, next: { then: ['b'] } }, tell('b', 'Got {{u.text}}')] });
    await addTask();
    await runAutomations();
    assert.deepEqual([seen, await told(asha)], [['{"title":"Fix login"}'], ['Got NO. A-9']]);
    const [run] = await runs();
    assert.ok(!JSON.stringify(run.steps).includes('A-9'));
    assert.ok(!JSON.stringify((await t.query('SELECT title, detail FROM public.workflow_run_steps')).rows).includes('A-9'));
    pretend(503, '');
    await addTask();
    await runAutomations();
    const [, second] = await runs();
    assert.deepEqual([second.status, second.steps.a.tries], ['QUEUED', 1]);
    assert.equal((await t.query("SELECT category FROM public.workflow_run_steps WHERE status = 'RETRY'")).rows[0].category, 'SERVICE');
  });

  it('finds a decision that arrives while another server works on the run', async () => {
    await switchOn({ start: ['p', 'x'], steps: [{ id: 'p', kind: 'APPROVAL', config: { approver: 'FOUNDER' }, next: { approved: ['yes'] } }, tell('yes', 'approved'), tell('x', 'meanwhile')] });
    await addTask();
    await runAutomations();
    const [run] = await runs();
    await t.query("UPDATE public.workflow_runs SET status = 'RUNNING', locked_until = now() - interval '1 second', try_at = now()");
    assert.equal((await api.request(founder, 'POST', `/api/v1/requests/${run.steps.p.requestId}/decision`, { decision: 'APPROVE' })).status, 200);
    await runAutomations();
    assert.deepEqual([(await told(asha)).sort(), (await runs())[0].status], [['approved', 'meanwhile'], 'SUCCEEDED']);
  });

  it('takes open requests back when a run is cancelled', async () => {
    await switchOn({ needsApproval: true, actions: [tell('a', 'x')] });
    await addTask();
    await runAutomations();
    const [run] = await runs();
    assert.equal((await send(admin, 'POST', `/runs/${run.id}/cancel`)).status, 200);
    assert.equal((await t.query('SELECT status FROM public.requests WHERE id = $1', [run.steps.approval.requestId])).rows[0].status, 'CANCELLED');
    await runAutomations();
    assert.equal((await runs())[0].status, 'CANCELLED');
  });

  it('offers members only what they can use', async () => {
    const { options } = (await send(asha, 'GET', '/options')).body;
    assert.deepEqual([options.scopes, options.templates.every(({ isPersonal }) => isPersonal)], [['PERSONAL'], true]);
    assert.deepEqual((await send(lead, 'GET', '/options')).body.options.scopes, ['PERSONAL', 'DEPARTMENT']);
  });
});
