import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTestDatabase } from './helpers/testDatabase.js';
import { startTestApi } from './helpers/testApi.js';
import { addDays, todayIn } from '../server/utils/workdays.js';

const API = '/api/v1/requests';

describe('Approval Centre', () => {
  let t, api, founder, admin, advisor, lead, member, outsider, departmentId, otherDepartmentId, projectId;
  const categories = {};

  before(async () => {
    t = await useTestDatabase();
    api = await startTestApi();
    [founder, admin, advisor, lead, member, outsider] = await Promise.all([
      t.createUser('Boss', 'FOUNDER'), t.createUser('Asha', 'ADMIN'), t.createUser('Leela', 'FOUNDING_ADVISOR'), t.createUser('Lead'), t.createUser('Member'), t.createUser('Outsider')]);
    departmentId = (await t.query("INSERT INTO public.departments (name, manager_id) VALUES ('Design', $1) RETURNING id", [lead.id])).rows[0].id;
    otherDepartmentId = (await t.query("INSERT INTO public.departments (name) VALUES ('Sales') RETURNING id")).rows[0].id;
    for (const person of [lead, member]) await t.query('INSERT INTO public.department_members (department_id, user_id) VALUES ($1, $2)', [departmentId, person.id]);
    projectId = (await t.query("INSERT INTO public.projects (name, owner_id) VALUES ('Website', $1) RETURNING id", [admin.id])).rows[0].id;
    for (const { key, id } of (await t.query('SELECT key, id FROM public.request_categories')).rows) categories[key] = id;
  });
  after(() => api.close());

  const send = (user, method, path, body) => api.request(user, method, API + path, body);
  const create = async (user, input) => {
    const { status, body } = await send(user, 'POST', '/', { title: 'New laptop', categoryId: categories.equipment, ...input });
    assert.equal(status, 201, JSON.stringify(body));
    return body.request;
  };
  const decide = (user, request, decision, note, stageId = request.stageId) => send(user, 'POST', `/${request.id}/decision`, { decision, note, stageId });
  const inbox = async (user) => (await send(user, 'GET', '/?box=inbox')).body.requests.map(({ id }) => id);
  const notices = async (user) => (await t.query('SELECT type FROM public.collaboration_notifications WHERE recipient_id = $1 ORDER BY created_at DESC', [user.id])).rows.map(({ type }) => type);

  it('goes through the manager and then an Admin', async () => {
    const request = await create(member, { description: 'The old one is broken', priority: 'HIGH' });
    assert.match(request.reference, /^REQ-\d{4}$/);
    assert.deepEqual(request.stages.map(({ status, approver, approverRole }) => [status, approver?.id, approverRole]), [['CURRENT', lead.id, null], ['WAITING', undefined, 'ADMIN']]);
    assert.ok((await inbox(lead)).includes(request.id));
    assert.ok(!(await inbox(admin)).includes(request.id), 'not yet their turn');
    assert.equal((await notices(lead))[0], 'REQUEST_TO_DECIDE');

    for (const user of [outsider, advisor]) assert.equal((await decide(user, request, 'APPROVE')).status, 404, 'they do not even see it');
    assert.equal((await decide(member, request, 'APPROVE')).status, 403, 'nobody approves their own request');
    assert.equal((await decide(admin, request, 'APPROVE')).status, 403, 'an Admin waits for the manager');

    const first = await decide(lead, request, 'APPROVE');
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.request.status, 'PENDING');
    assert.equal((await decide(lead, request, 'APPROVE')).status, 409, 'the same step twice');
    assert.ok((await inbox(admin)).includes(request.id));

    const { body } = await decide(admin, first.body.request, 'APPROVE', 'Fine');
    assert.equal(body.request.status, 'APPROVED');
    assert.ok(body.request.decidedAt);
    assert.equal((await notices(member))[0], 'REQUEST_APPROVED');
    assert.deepEqual(body.request.history.map(({ action, actor }) => [action, actor.id]), [['request.created', member.id], ['request.approved', lead.id], ['request.approved', admin.id]]);
  });

  it('counts only one of two decisions sent at the same time', async () => {
    const request = await create(outsider, { categoryId: categories.other });
    const answers = await Promise.all([decide(admin, request, 'APPROVE'), decide(founder, request, 'REJECT', 'No')]);
    assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 409]);
  });

  it('needs a reason for a refusal and closes the other steps', async () => {
    const request = await create(member);
    assert.equal((await decide(lead, request, 'REJECT')).status, 400);
    const { body } = await decide(lead, request, 'REJECT', 'No budget');
    assert.equal(body.request.status, 'REJECTED');
    assert.deepEqual(body.request.stages.map(({ status }) => status), ['REJECTED', 'CLOSED']);
  });

  it('can ask for changes and gets the corrected request back at the same step', async () => {
    const request = await create(member);
    const { body } = await decide(lead, request, 'REQUEST_CHANGES', 'Which model?');
    assert.equal(body.request.status, 'CHANGES_REQUESTED');
    assert.equal((await send(lead, 'POST', `/${request.id}/resubmit`, { description: 'x' })).status, 403);
    const again = await send(member, 'POST', `/${request.id}/resubmit`, { description: 'Model B' });
    assert.equal(again.body.request.status, 'PENDING');
    assert.equal(again.body.request.description, 'Model B');
    assert.equal(again.body.request.approver.id, lead.id);
    assert.equal((await send(member, 'POST', `/${request.id}/resubmit`, {})).status, 409);
  });

  it('is forwarded only to people who may approve, never to the requester', async () => {
    const request = await create(member);
    const forward = (user, personId) => send(user, 'POST', `/${request.id}/forward`, { personId, stageId: request.stageId });
    assert.equal((await forward(lead, outsider.id)).status, 400);
    assert.equal((await forward(lead, member.id)).status, 400);
    assert.equal((await forward(member, admin.id)).status, 403);
    assert.equal((await forward(lead, founder.id)).status, 200);
    assert.ok((await inbox(founder)).includes(request.id));
    assert.equal((await decide(lead, request, 'APPROVE')).status, 404, 'it is no longer theirs');
  });

  it('shows a request only to the people involved and to the Founder and Admins', async () => {
    const request = await create(member, { title: 'Private matter' });
    const seen = async (user) => (await send(user, 'GET', `/${request.id}`)).status;
    assert.deepEqual([await seen(member), await seen(lead), await seen(admin), await seen(founder)], [200, 200, 200, 200]);
    assert.deepEqual([await seen(outsider), await seen(advisor)], [404, 404]);
    for (const user of [outsider, advisor]) {
      for (const table of ['requests WHERE id', 'request_stages WHERE request_id']) assert.equal((await t.as(user, `SELECT 1 FROM public.${table} = $1`, [request.id])).rows.length, 0);
      assert.equal((await send(user, 'POST', `/${request.id}/comments`, { body: 'Hello' })).status, 404);
    }
    assert.equal((await send(outsider, 'GET', '/?box=all&search=Private')).body.requests.length, 0);
    assert.equal((await send(member, 'GET', '/?box=mine&search=Private')).body.requests.length, 1);
  });

  it('cannot be written around the server', async () => {
    const request = await create(member);
    for (const sql of [`UPDATE public.requests SET status = 'APPROVED' WHERE id = '${request.id}'`, `DELETE FROM public.requests WHERE id = '${request.id}'`,
      `UPDATE public.request_stages SET status = 'APPROVED' WHERE request_id = '${request.id}'`, `INSERT INTO public.request_comments (request_id, author_id, body) VALUES ('${request.id}', '${founder.id}', 'Yes')`,
      `INSERT INTO public.workspace_audit (action, entity_type, entity_id) VALUES ('x', 'request', '${request.id}')`]) {
      await assert.rejects(t.as(member, sql), /permission denied/);
    }
    assert.equal((await t.as(member, 'SELECT 1 FROM public.workspace_audit')).rows.length, 0);
    await assert.rejects(t.as(founder, 'SELECT secret FROM private.background_runner'), /permission denied/);
  });

  it('adds an approved person to the project and moves them to the new department', async () => {
    const access = await create(outsider, { title: 'Join the website', categoryId: categories['project-access'], projectId });
    assert.equal(access.approver.id, admin.id);
    await decide(admin, access, 'APPROVE');
    assert.equal((await t.query('SELECT 1 FROM public.project_members WHERE project_id = $1 AND user_id = $2', [projectId, outsider.id])).rows.length, 1);
    assert.equal((await send(outsider, 'POST', '/', { title: 'Again', categoryId: categories['project-access'], projectId })).status, 409);

    const mover = await t.createUser('Mover');
    await t.query('INSERT INTO public.department_members (department_id, user_id) VALUES ($1, $2)', [departmentId, mover.id]);
    const move = await create(mover, { title: 'To sales', categoryId: categories['department-transfer'], departmentId: otherDepartmentId, fromDepartmentId: departmentId });
    const { body } = await decide(lead, move, 'APPROVE');
    await decide(admin, body.request, 'APPROVE');
    assert.deepEqual((await t.query('SELECT department_id AS id FROM public.department_members WHERE user_id = $1', [mover.id])).rows, [{ id: otherDepartmentId }]);
  });

  it('goes to an Admin when the requester manages the department or nobody does', async () => {
    const own = await create(lead);
    assert.deepEqual(own.stages.map(({ approverRole }) => approverRole), ['ADMIN'], 'two equal steps become one');
    assert.equal((await decide(admin, await create(admin), 'APPROVE')).status, 403, 'an Admin needs another Admin or the Founder');
  });

  it('lets only the Founder allow approving your own requests', async () => {
    const input = { name: 'Small expenses', stages: [{ approver: 'ADMIN' }], dueDays: 2 };
    assert.equal((await send(member, 'POST', '/categories', input)).status, 403);
    assert.equal((await send(admin, 'POST', '/categories', { ...input, allowSelfApproval: true })).status, 403);
    const { body, status } = await send(founder, 'POST', '/categories', { ...input, allowSelfApproval: true });
    assert.equal(status, 201);
    const request = await create(admin, { categoryId: body.id });
    assert.equal((await decide(admin, request, 'APPROVE')).body.request.status, 'APPROVED');
    await send(admin, 'PUT', `/categories/${body.id}`, { ...input, allowSelfApproval: true, isActive: false });
    assert.equal((await send(member, 'POST', '/', { title: 'Tea', categoryId: body.id })).status, 409, 'switched off');
  });

  it('is cancelled by the requester until it is decided', async () => {
    const request = await create(member);
    assert.equal((await send(lead, 'POST', `/${request.id}/cancel`)).status, 403);
    assert.equal((await send(member, 'POST', `/${request.id}/cancel`)).body.request.status, 'CANCELLED');
    assert.equal((await send(member, 'POST', `/${request.id}/cancel`)).status, 409);
    assert.equal((await decide(lead, request, 'APPROVE')).status, 409);
  });

  it('attaches only files that the person uploaded, visible to who sees the request', async () => {
    const upload = async (user, name) => {
      const path = `${user.auth_user_id}/${crypto.randomUUID()}-${name}`;
      await t.as(user, "INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('workspace-files', $1, $2, $3)", [path, user.auth_user_id, JSON.stringify({ size: 12, mimetype: 'application/pdf' })]);
      return path;
    };
    const path = await upload(member, 'offer.pdf');
    const taken = await send(outsider, 'POST', '/', { title: 'Mine now', categoryId: categories.other, files: [{ path, name: 'offer.pdf' }] });
    assert.equal(taken.status, 400);
    const request = await create(member, { files: [{ path, name: 'offer.pdf' }] });
    assert.equal(request.files[0].name, 'offer.pdf');
    const sees = async (user) => (await t.as(user, 'SELECT 1 FROM storage.objects WHERE name = $1', [path])).rows.length;
    assert.deepEqual([await sees(member), await sees(lead), await sees(admin), await sees(outsider)], [1, 1, 1, 0]);
    await assert.rejects(t.as(outsider, "INSERT INTO storage.objects (bucket_id, name) VALUES ('workspace-files', $1)", [`${member.auth_user_id}/x.pdf`]), /row-level security/);
    assert.equal((await t.as(member, 'DELETE FROM storage.objects WHERE name = $1 RETURNING 1', [path])).rows.length, 0, 'a file of a request stays');
    await t.query('DELETE FROM public.requests WHERE id = $1', [request.id]);
    assert.equal((await t.query('SELECT 1 FROM private.storage_cleanup_queue WHERE name = $1', [path])).rows.length, 1);
  });

  it('tells the approver once when a request is late, and only with the secret', async () => {
    const request = await create(member);
    await t.query("UPDATE public.requests SET due_at = now() - interval '1 hour' WHERE id = $1", [request.id]);
    assert.ok((await send(lead, 'GET', '/?box=overdue')).body.requests.some(({ id }) => id === request.id));
    const { secret } = (await t.query('SELECT secret FROM private.background_runner')).rows[0];
    const run = (given) => fetch(`${api.baseUrl}/api/v1/jobs/run`, { method: 'POST', headers: given ? { 'X-Job-Secret': given } : {} });
    assert.equal((await run()).status, 401);
    assert.equal((await run('wrong')).status, 401);
    for (let i = 0; i < 2; i += 1) assert.equal((await run(secret)).status, 200);
    assert.equal((await notices(lead)).filter((type) => type === 'REQUEST_OVERDUE').length, 1);
  });

  it('does not notify people who turned requests off', async () => {
    const save = await api.request(lead, 'PUT', '/api/v1/workspace/notification-preferences', { requests: false, unknown: false });
    assert.deepEqual(save.body.preferences, { requests: false });
    const before = (await notices(lead)).length;
    await create(member);
    assert.equal((await notices(lead)).length, before);
    await api.request(lead, 'PUT', '/api/v1/workspace/notification-preferences', {});
  });

  it('measures "in the past" by the day of the workspace, not the day in Greenwich', async () => {
    // One of the two is always on another day than Greenwich: Kiritimati is 14 hours ahead, Pago Pago 11 behind.
    const greenwich = todayIn('UTC');
    const timeZone = ['Pacific/Kiritimati', 'Pacific/Pago_Pago'].find((zone) => todayIn(zone) !== greenwich);
    const { rows: [before] } = await t.query('SELECT timezone FROM public.workspace_settings');
    await t.query('UPDATE public.workspace_settings SET timezone = $1', [timeZone]);
    try {
      const status = async (dueOn) => (await send(member, 'POST', '/', { title: 'New laptop', categoryId: categories.equipment, dueOn })).status;
      const today = todayIn(timeZone);
      assert.deepEqual([await status(addDays(today, -1)), await status(today)], [400, 201]);
    } finally {
      await t.query('UPDATE public.workspace_settings SET timezone = $1', [before.timezone]);
    }
  });

  it('refuses wrong input with a message', async () => {
    for (const input of [{ title: '' }, { title: 'x' }, { categoryId: 'nope' }, { categoryId: crypto.randomUUID() }, { priority: 'NOW' }, { dueOn: '2026-02-31' }, { dueOn: '2020-01-01' }, { categoryId: categories.leave }, { categoryId: categories['project-access'] }]) {
      const { status, body } = await send(member, 'POST', '/', { title: 'New laptop', categoryId: categories.equipment, ...input });
      assert.ok([400, 404].includes(status) && body.error, JSON.stringify([input, status]));
    }
    assert.equal((await send(member, 'GET', '/not-an-id')).status, 404);
    assert.equal((await send(null, 'GET', '/')).status, 401);
  });
});
