import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTestDatabase } from './helpers/testDatabase.js';
import { startTestApi } from './helpers/testApi.js';
import { useTestAi } from './helpers/testAi.js';
import { transaction } from '../server/db.js';
import { detectIncidents, remindOfIncidents } from '../server/services/incidentService.js';

describe('Incidents', () => {
  let t, api, ai, founder, admin, advisor, member, outsider;
  before(async () => {
    t = await useTestDatabase();
    api = await startTestApi();
    ai = useTestAi();
    [founder, admin, advisor, member, outsider] = await Promise.all([t.createUser('Boss', 'FOUNDER'), t.createUser('Asha', 'ADMIN'), t.createUser('Avi', 'FOUNDING_ADVISOR'), t.createUser('Mina'), t.createUser('Otto')]);
  });
  after(() => { ai.close(); return api.close(); });
  const send = (user, method, path = '', body = undefined) => api.request(user, method, `/api/v1/incidents${path}`, body);
  const report = async (user, values) => (await send(user, 'POST', '', { title: 'Login is slow', type: 'PERFORMANCE', severity: 'P1', ...values })).body.incident;
  const noticesOf = async (user, type) => (await t.query('SELECT message FROM public.collaboration_notifications WHERE recipient_id = $1 AND type = $2 ORDER BY created_at', [user.id, type])).rows.map(({ message }) => message);

  it('lets everybody report and only the leadership and the owner manage', async () => {
    const incident = await report(member, { ownerId: outsider.id });
    assert.equal(incident.owner, null, 'a member cannot hand the work to somebody');
    assert.equal(incident.canManage, false);
    assert.equal((await noticesOf(admin, 'INCIDENT_CREATED')).length, 1);
    assert.equal((await send(outsider, 'GET', `/${incident.id}`)).status, 200);
    for (const [user, path, body] of [[member, 'status', { status: 'INVESTIGATING' }], [outsider, 'updates', { kind: 'NOTE', body: 'x' }], [member, 'updates', { kind: 'VERIFIED', body: 'x' }]]) assert.equal((await send(user, 'POST', `/${incident.id}/${path}`, body)).status, 403, path);
    assert.equal((await send(member, 'POST', `/${incident.id}/updates`, { kind: 'NOTE', body: 'Still slow' })).status, 201);
    assert.equal((await send(admin, 'PUT', `/${incident.id}`, { ownerId: outsider.id })).body.incident.owner.id, outsider.id);
    assert.equal((await send(outsider, 'POST', `/${incident.id}/status`, { status: 'INVESTIGATING' })).status, 200, 'the owner manages it now');
  });

  it('hides a security incident from everybody who is not involved, also in notifications', async () => {
    const incident = await report(member, { title: 'Open bucket with salaries', type: 'SECURITY' });
    for (const user of [founder, admin, advisor, member]) assert.equal((await send(user, 'GET', `/${incident.id}`)).status, 200, user.full_name);
    assert.equal((await send(outsider, 'GET', `/${incident.id}`)).status, 404);
    assert.ok(!(await send(outsider, 'GET')).body.incidents.some(({ id }) => id === incident.id));
    assert.equal((await t.as(outsider, 'SELECT 1 FROM public.incident_updates WHERE incident_id = $1', [incident.id])).rows.length, 0);
    assert.ok((await noticesOf(admin, 'INCIDENT_CREATED')).every((message) => !message.includes('salaries')));
  });

  it('follows the lifecycle and needs a resolution', async () => {
    const { id } = await report(admin);
    const move = (status, values) => send(admin, 'POST', `/${id}/status`, { status, ...values });
    assert.equal((await move('CLOSED')).status, 409);
    assert.equal((await move('MITIGATING')).status, 200);
    assert.equal((await move('INVESTIGATING', { note: 'The first cause was wrong' })).status, 200);
    assert.equal((await move('RESOLVED')).status, 400);
    const resolved = (await move('RESOLVED', { resolution: 'Added an index' })).body.incident;
    assert.ok(resolved.resolvedAt);
    const closed = (await move('CLOSED')).body.incident;
    assert.equal(closed.updates.filter(({ kind }) => kind === 'STATUS').length, 5);
    const again = (await move('INVESTIGATING')).body.incident;
    assert.equal(again.resolvedAt, null, 'open again');
    assert.equal((await send(admin, 'DELETE', `/${id}`)).status, 403);
    assert.equal((await send(founder, 'DELETE', `/${id}`)).status, 200);
  });

  it('keeps guesses of the AI apart from facts', async () => {
    const { id } = await report(admin, { service: 'Sign-in' });
    ai.script.push({ causes: [{ cause: 'The pool is full', why: 'Timeouts', check: 'Count connections', remedy: 'Raise the limit' }] });
    const { causes } = (await send(admin, 'POST', `/${id}/assist`, { task: 'causes' })).body;
    assert.equal(causes[0].cause, 'The pool is full');
    assert.match(ai.lastPrompt(), /Never say that a fix was deployed/);
    assert.equal((await send(admin, 'POST', `/${id}/updates`, { kind: 'VERIFIED', body: causes[0].cause, origin: 'AI' })).status, 400);
    const { incident } = (await send(admin, 'POST', `/${id}/updates`, { kind: 'HYPOTHESIS', body: causes[0].cause, origin: 'AI' })).body;
    assert.deepEqual([incident.updates.at(-1).kind, incident.updates.at(-1).origin], ['HYPOTHESIS', 'AI']);
    ai.script.push('## Summary\nNot verified yet');
    assert.match((await send(admin, 'POST', `/${id}/assist`, { task: 'postmortem' })).body.text, /Summary/);
    assert.match(ai.lastPrompt(), /HYPOTHESIS, proposed by an AI/);
    assert.equal((await send(member, 'POST', `/${id}/assist`, { task: 'summary' })).status, 403);
  });

  it('opens one incident for a problem that keeps coming back', async () => {
    await t.query("INSERT INTO public.system_issues (fingerprint, kind, source, message, occurrences) VALUES ('a', 'api_error', 'GET /api/v1/tasks', 'Timeout', 6), ('b', 'api_error', 'GET /api/v1/rare', 'Once', 1)");
    await t.query("INSERT INTO public.system_issues (fingerprint, kind, source, message, occurrences, last_seen) VALUES ('c', 'api_error', 'GET /api/v1/old', 'Long ago', 60, now() - interval '3 days')");
    assert.equal(await transaction(detectIncidents), 1);
    assert.equal(await transaction(detectIncidents), 0);
    const incident = (await send(admin, 'GET', '?search=v1/tasks')).body.incidents[0];
    assert.deepEqual([incident.source, incident.severity, incident.reporter], ['SYSTEM', 'P2', null]);
    await send(admin, 'POST', `/${incident.id}/status`, { status: 'RESOLVED', resolution: 'Restarted' });
    assert.equal(await transaction(detectIncidents), 0, 'not again within a day');
  });

  it('reminds of a forgotten serious incident once a day', async () => {
    await t.query("UPDATE public.incidents SET updated_at = now() - interval '9 hours'");
    const open = (await t.query("SELECT 1 FROM public.incidents WHERE severity IN ('P0', 'P1') AND status NOT IN ('RESOLVED', 'CLOSED')")).rows.length;
    assert.ok(open > 0);
    assert.equal(await transaction(remindOfIncidents), open);
    assert.equal(await transaction(remindOfIncidents), 0);
  });
});
