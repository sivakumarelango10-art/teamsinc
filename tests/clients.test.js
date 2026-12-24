import { describe, it, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTestDatabase } from './helpers/testDatabase.js';
import { startTestApi } from './helpers/testApi.js';
import { transaction } from '../server/db.js';
import { remindOfFollowUps } from '../server/services/clientService.js';
import { sumByCurrency, winRate } from '../src/utils/clients.js';

const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

describe('Clients and the portal', () => {
  let t, api, founder, admin, owner, mate, outsider, project;
  before(async () => {
    t = await useTestDatabase();
    api = await startTestApi();
    [founder, admin, owner, mate, outsider] = await Promise.all([t.createUser('Boss', 'FOUNDER'), t.createUser('Ada', 'ADMIN'), t.createUser('Olga Owner'), t.createUser('Mate'), t.createUser('Out Sider')]);
  });
  beforeEach(async () => {
    for (const table of ['clients', 'projects', 'tasks', 'collaboration_notifications', 'workspace_files']) await t.query(`DELETE FROM public.${table}`);
    await t.query('DELETE FROM auth.users WHERE id NOT IN (SELECT auth_user_id FROM public.profiles WHERE auth_user_id IS NOT NULL)');
    project = (await t.query("INSERT INTO public.projects (name, owner_id) VALUES ('Secret codename', $1) RETURNING id", [owner.id])).rows[0].id;
  });
  after(async () => { await api.close(); });

  const send = (user, method, path = '', body = undefined) => api.request(user, method, `/api/v1/clients${path}`, body);
  const ok = async (user, method, path, body) => { const result = await send(user, method, path, body); assert.ok(result.status < 300, `${result.status} ${result.body.error}`); return result.body; };
  const refused = async (status, user, method, path, body) => { const result = await send(user, method, path, body); assert.equal(result.status, status, JSON.stringify(result.body)); return result.body.error; };
  const portal = async (who, method = 'GET', path = '', body = undefined) => api.request(who, method, `/api/v1/portal${path}`, body);
  const noticesOf = async (user, type) => (await t.query('SELECT title FROM public.collaboration_notifications WHERE recipient_id = $1 AND type = $2', [user.id, type])).rows.map(({ title }) => title);
  const add = async (values) => (await ok(owner, 'POST', '', { name: 'Blue Print Shop', contact: { fullName: 'Kim Lee', email: 'Kim@Blue.test' }, ...values })).client;
  const signUp = async (email) => { const id = crypto.randomUUID(); await t.query('INSERT INTO auth.users (id, email) VALUES ($1, $2)', [id, email]); return { auth_user_id: id, email }; };
  /** A client with a contact who has signed in. */
  const withPortal = async (values) => {
    const client = await add(values);
    const contact = client.contacts[0];
    await ok(admin, 'PUT', `/${client.id}/contacts/${contact.id}/access`, { isActive: true });
    return { client, contact, kim: await signUp(contact.email) };
  };
  const share = (id, values) => ok(owner, 'PUT', `/${id}/projects/${project}`, { title: 'Your new website', summary: 'Everything on track', isShared: true, ...values });

  it('never adds amounts of different currencies and counts only decided deals', () => {
    assert.deepEqual(sumByCurrency([{ value: 5, currency: 'EUR' }, { value: 7, currency: 'INR' }, { value: 4, currency: 'INR' }, { value: null, currency: 'USD' }]), [['INR', 11], ['EUR', 5]]);
    assert.equal(winRate([{ stage: 'ENQUIRY' }]), null);
    assert.equal(winRate([{ stage: 'WON' }, { stage: 'LOST' }, { stage: 'LOST' }]), 33);
  });

  // ─── Inside the workspace ─────────────────────────────────────────────────
  it('shows a client only to the owner, the team, the Founder and Admins', async () => {
    const { id } = await add();
    for (const user of [owner, admin, founder]) assert.equal((await ok(user, 'GET', `/${id}`)).client.name, 'Blue Print Shop');
    await refused(404, mate, 'GET', `/${id}`);
    assert.deepEqual((await ok(mate, 'GET', '')).clients, []);
    await refused(403, mate, 'DELETE', `/${id}`);
    await ok(owner, 'PUT', `/${id}/team`, { ownerId: owner.id, memberIds: [mate.id] });
    assert.equal((await ok(mate, 'GET', `/${id}`)).client.canShare, false);
    assert.deepEqual(await noticesOf(mate, 'CLIENT_ASSIGNED'), ['A client for you']);
    await refused(403, mate, 'PUT', `/${id}/team`, { ownerId: mate.id, memberIds: [] });
    await refused(403, owner, 'DELETE', `/${id}`);
    await ok(admin, 'DELETE', `/${id}`);
    await refused(404, owner, 'GET', `/${id}`);
  });

  it('refuses a second client with the same name and an unsafe website', async () => {
    await add();
    assert.match(await refused(409, mate, 'POST', '', { name: 'blue print shop' }), /already a client/);
    await refused(400, mate, 'POST', '', { name: 'Other', website: 'javascript:alert(1)' });
    await refused(400, mate, 'POST', '', { name: 'X' });
  });

  it('moves a deal through the stages and needs a reason when it is lost', async () => {
    const client = await add({ deal: { title: 'Website', value: 50000 } });
    const [deal] = client.deals;
    assert.deepEqual([deal.stage, deal.currency, deal.value, deal.owner.id], ['ENQUIRY', 'INR', 50000, owner.id]);
    await refused(400, owner, 'PUT', `/${client.id}/deals/${deal.id}/stage`, { stage: 'LOST' });
    let after = (await ok(owner, 'PUT', `/${client.id}/deals/${deal.id}/stage`, { stage: 'LOST', lostReason: 'Too expensive' })).client;
    assert.ok(after.deals[0].closedAt);
    after = (await ok(owner, 'PUT', `/${client.id}/deals/${deal.id}/stage`, { stage: 'WON' })).client;
    assert.deepEqual([after.deals[0].stage, after.deals[0].lostReason, after.status], ['WON', '', 'ACTIVE']);
    after = (await ok(owner, 'PUT', `/${client.id}/deals/${deal.id}/stage`, { stage: 'PROPOSAL' })).client;
    assert.equal(after.deals[0].closedAt, null);
    const board = await ok(owner, 'GET', '');
    assert.equal(board.deals[0].clientName, 'Blue Print Shop');
    assert.equal(board.clients[0].openDeals, 1);
    await refused(404, mate, 'PUT', `/${client.id}/deals/${deal.id}/stage`, { stage: 'WON' });
  });

  it('refuses records of another client', async () => {
    const first = await add({ deal: { title: 'Website' } });
    const second = await add({ name: 'Other Shop' });
    await refused(404, owner, 'POST', `/${second.id}/notes`, { body: 'x', dealId: first.deals[0].id });
    await refused(404, owner, 'POST', `/${second.id}/deals`, { title: 'Two', contactId: first.contacts[0].id });
    await refused(404, owner, 'PUT', `/${second.id}/contacts/${first.contacts[0].id}`, { fullName: 'Kim' });
    await refused(404, owner, 'PUT', `/${second.id}/deals/${first.deals[0].id}`, { title: 'Two' });
  });

  it('keeps the history and reminds once of a follow-up', async () => {
    const client = await add();
    await refused(400, owner, 'POST', `/${client.id}/notes`, { body: 'Later', happenedAt: new Date(Date.now() + 864e5).toISOString() });
    await refused(400, owner, 'POST', `/${client.id}/notes`, { body: 'Call', followUpOn: day(0), followUpBy: outsider.id });
    const { client: { entries: [note] } } = await ok(owner, 'POST', `/${client.id}/notes`, { kind: 'CALL', body: 'Wants a quote', followUpOn: day(-1) });
    assert.equal(note.followUpBy.id, owner.id);
    assert.equal((await ok(owner, 'GET', `/${client.id}`)).client.notes, '', 'the notes about the client are something else');
    assert.equal(await transaction(remindOfFollowUps), 1);
    assert.equal(await transaction(remindOfFollowUps), 0);
    assert.deepEqual(await noticesOf(owner, 'CLIENT_FOLLOW_UP'), ['Follow up with Blue Print Shop']);
    assert.equal((await ok(owner, 'GET', '')).followUps.length, 1);
    await ok(owner, 'PUT', `/${client.id}/notes/${note.id}/follow-up`, { isDone: true });
    assert.equal((await ok(owner, 'GET', '')).followUps.length, 0);
    await ok(owner, 'PUT', `/${client.id}/team`, { ownerId: owner.id, memberIds: [mate.id] });
    await refused(403, mate, 'DELETE', `/${client.id}/notes/${note.id}`);
  });

  // ─── Letting a client in ──────────────────────────────────────────────────
  it('lets only an Admin open the portal, and only for an address that is no member', async () => {
    const client = await add();
    const path = `/${client.id}/contacts/${client.contacts[0].id}`;
    await refused(403, owner, 'PUT', `${path}/access`, { isActive: true });
    await assert.rejects(signUp('kim@blue.test'), /not registered/);
    await ok(admin, 'PUT', `${path}/access`, { isActive: true });
    await refused(409, owner, 'PUT', path, { fullName: 'Kim Lee', email: 'other@blue.test' });
    const kim = await signUp('kim@blue.test');
    assert.equal((await portal(kim)).body.portal.me.clientName, 'Blue Print Shop');
    assert.equal((await t.query("SELECT 1 FROM public.profiles WHERE lower(email) = 'kim@blue.test'")).rows.length, 0, 'no member account');
    await assert.rejects(t.query("INSERT INTO public.profiles (full_name, email) VALUES ('Kim', 'Kim@blue.test')"), /portal account of a client/);
    const own = await add({ name: 'Second', contact: { fullName: 'Mate', email: mate.email } });
    await refused(409, admin, 'PUT', `/${own.id}/contacts/${own.contacts[0].id}/access`, { isActive: true });
    await assert.rejects(t.query('INSERT INTO public.client_accounts (contact_id, client_id, email) VALUES ($1, $2, $3)', [own.contacts[0].id, own.id, mate.email]), /member of the workspace/);
  });

  it('shuts the portal at once and ends the sessions', async () => {
    const { client, contact, kim } = await withPortal();
    await t.query('INSERT INTO auth.sessions (user_id) VALUES ($1)', [kim.auth_user_id]);
    await ok(admin, 'PUT', `/${client.id}/contacts/${contact.id}/access`, { isActive: false });
    assert.equal((await portal(kim)).status, 403);
    assert.equal((await t.query('SELECT 1 FROM auth.sessions WHERE user_id = $1', [kim.auth_user_id])).rows.length, 0);
    // Invited again: the Google account exists already and is connected by the database.
    await ok(admin, 'PUT', `/${client.id}/contacts/${contact.id}/access`, { isActive: true });
    assert.equal((await portal(kim)).status, 200);
  });

  // ─── What a client can reach ──────────────────────────────────────────────
  it('gives a client nothing from the tables, functions and routes of the workspace', async () => {
    const { client, kim } = await withPortal({ deal: { title: 'Website', value: 9 }, notes: 'Difficult to work with' });
    await share(client.id);
    const { rows: tables } = await t.query("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1");
    assert.ok(tables.length > 80);
    for (const { name } of tables) {
      const seen = await t.as(kim, `SELECT count(*)::int AS n FROM public."${name}"`).then(({ rows }) => rows[0].n, (err) => { assert.match(err.message, /permission denied/, name); return 0; });
      assert.equal(seen, 0, `${name} shows rows to a client`);
    }
    for (const call of ['get_project_overview(current_date)', 'get_my_chat_groups()', 'get_my_spaces()', 'get_pending_file_deletions()', `get_profile('${owner.id}')`, 'get_availability(current_date, current_date)', 'check_unused_storage(false)']) {
      const rows = await t.as(kim, `SELECT * FROM public.${call} AS result`).then((result) => result.rows, () => []);
      assert.ok(rows.every((row) => Object.values(row).every((value) => value === null || JSON.stringify(value) === '[]')), `${call} answers a client: ${JSON.stringify(rows[0])}`);
    }
    await assert.rejects(t.as(kim, "SELECT public.create_chat_group('Mine', '', NULL, ARRAY[]::uuid[])"));
    await assert.rejects(t.as(kim, "INSERT INTO storage.objects (bucket_id, name) VALUES ('workspace-files', $1)", [`${kim.auth_user_id}/x.pdf`]), /row-level security/);
    await assert.rejects(t.as(kim, "UPDATE public.client_accounts SET is_active = true RETURNING 1").then(({ rows }) => assert.ok(rows.length, 'nothing to change')));
    for (const path of ['/clients', `/clients/${client.id}`, `/clients/${client.id}/portal`, '/requests', '/knowledge/spaces', '/lifecycle', '/time', '/search?q=web', '/integrations', '/automations', '/workspace/settings', '/leave']) {
      assert.equal((await api.request(kim, 'GET', `/api/v1${path}`)).status, 403, path);
    }
    assert.equal((await api.request(kim, 'POST', '/api/v1/ai/chat', { message: 'hi' })).status, 403);
    for (const user of [owner, admin, founder]) assert.equal((await portal(user)).status, 403, 'members have no portal');
    assert.equal((await portal(null)).status, 401);
  });

  it('shows a client only what was shared, without internal names', async () => {
    const { client, kim } = await withPortal({ deal: { title: 'Budget 50k', value: 50000 }, notes: 'Difficult to work with' });
    await t.query("INSERT INTO public.tasks (title, assigned_to, assigned_by, deadline, project_id) VALUES ('Fix the shaky demo', $1, $2, now(), $3)", [owner.id, admin.id, project]);
    await share(client.id, { isShared: false });
    await ok(owner, 'POST', `/${client.id}/items`, { projectId: project, kind: 'UPDATE', title: 'Halfway', percent: 50 });
    assert.deepEqual([(await portal(kim)).body.portal.projects, (await portal(kim)).body.portal.items], [[], []], 'nothing before it is shared');
    await share(client.id);
    const seen = (await portal(kim)).body.portal;
    assert.deepEqual([seen.projects[0].title, seen.items[0].title, seen.items[0].percent], ['Your new website', 'Halfway', 50]);
    assert.deepEqual(seen.people, [{ name: 'Olga Owner', isOwner: true }]);
    assert.doesNotMatch(JSON.stringify(seen), /Secret codename|Budget|50000|Difficult|shaky|@example/);
    assert.deepEqual((await ok(owner, 'GET', `/${client.id}/portal`)).portal.items, seen.items, 'the preview is the same');
    await refused(404, mate, 'GET', `/${client.id}/portal`);
  });

  it('keeps clients apart', async () => {
    const { client, kim } = await withPortal();
    const other = await withPortal({ name: 'Red Shop', contact: { fullName: 'Ray', email: 'ray@red.test' } });
    await share(client.id);
    const { client: { items: [item] } } = await ok(owner, 'POST', `/${client.id}/items`, { projectId: project, kind: 'DELIVERABLE', title: 'Logo', asksReview: true });
    const { body: { portal: { requests: [request] } } } = await portal(kim, 'POST', '/requests', { title: 'A new page', projectId: project });
    const seen = (await portal(other.kim)).body.portal;
    assert.deepEqual([seen.projects, seen.items, seen.requests, seen.messages], [[], [], [], []]);
    assert.equal((await portal(other.kim, 'POST', `/items/${item.id}/review`, { review: 'ACCEPTED' })).status, 404);
    assert.equal((await portal(other.kim, 'POST', '/messages', { body: 'Hi', requestId: request.id })).status, 404);
    assert.equal((await portal(other.kim, 'POST', '/requests', { title: 'Peek', projectId: project })).status, 404);
  });

  it('opens a shared file for its client only, and only while it is shared', async () => {
    const { client, kim } = await withPortal();
    const other = await withPortal({ name: 'Red Shop', contact: { fullName: 'Ray', email: 'ray@red.test' } });
    await share(client.id);
    const path = `${owner.auth_user_id}/logo.pdf`;
    const inner = `${owner.auth_user_id}/inner.pdf`;
    for (const name of [path, inner]) await t.query("INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('workspace-files', $1, '{\"size\": 5}')", [name]);
    await ok(owner, 'POST', `/${client.id}/items`, { projectId: project, kind: 'DOCUMENT', title: 'Logo', files: [{ path, name: 'logo.pdf' }] });
    const reads = async (who) => (await t.as(who, "SELECT name FROM storage.objects WHERE bucket_id = 'workspace-files' ORDER BY name")).rows.map(({ name }) => name);
    assert.deepEqual(await reads(kim), [path]);
    assert.deepEqual(await reads(other.kim), []);
    const file = (await portal(kim)).body.portal.items[0].files[0];
    assert.deepEqual([file.name, file.ownerId], ['logo.pdf', undefined]);
    await share(client.id, { isShared: false });
    assert.deepEqual(await reads(kim), []);
    await share(client.id);
    await ok(admin, 'PUT', `/${client.id}/contacts/${client.contacts[0].id}/access`, { isActive: false });
    assert.deepEqual(await reads(kim), []);
    await ok(admin, 'DELETE', `/${client.id}`);
    assert.equal((await t.query('SELECT 1 FROM private.storage_cleanup_queue WHERE name = $1', [path])).rows.length, 1, 'the file goes with the client');
  });

  // ─── Working together ─────────────────────────────────────────────────────
  it('takes one answer, and asks again after a change', async () => {
    const { client, kim } = await withPortal();
    await share(client.id);
    await refused(400, owner, 'POST', `/${client.id}/items`, { projectId: project, kind: 'DOCUMENT', title: 'Terms', asksReview: true });
    const { client: { items: [item] } } = await ok(owner, 'POST', `/${client.id}/items`, { projectId: project, kind: 'MILESTONE', title: 'First version', asksReview: true });
    assert.equal((await portal(kim, 'POST', `/items/${item.id}/review`, { review: 'CHANGES' })).status, 400, 'needs words');
    const answers = await Promise.all(['ACCEPTED', 'ACCEPTED'].map((review) => portal(kim, 'POST', `/items/${item.id}/review`, { review })));
    assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 409]);
    assert.deepEqual(await noticesOf(owner, 'CLIENT_REVIEW'), ['Blue Print Shop accepted "First version"']);
    let changed = (await ok(owner, 'PUT', `/${client.id}/items/${item.id}`, { title: 'First version, corrected' })).client;
    assert.equal(changed.items[0].review, 'ASKED', 'the acceptance was for something else');
    await portal(kim, 'POST', `/items/${item.id}/review`, { review: 'CHANGES', feedback: 'The colour' });
    changed = (await ok(owner, 'GET', `/${client.id}`)).client;
    assert.deepEqual([changed.items[0].review, changed.items[0].feedback, changed.items[0].reviewedBy], ['CHANGES', 'The colour', 'Kim Lee']);
    assert.equal(changed.history.find(({ action }) => action === 'client.accepted').actorKind, 'CLIENT');
  });

  it('turns a request of the client into a task and answers in the conversation', async () => {
    const { client, kim } = await withPortal();
    await share(client.id);
    const { body: { portal: sent } } = await portal(kim, 'POST', '/requests', { title: 'A new page', description: 'About us', projectId: project });
    const [request] = sent.requests;
    assert.deepEqual(await noticesOf(owner, 'CLIENT_REQUEST'), ['Blue Print Shop: new request']);
    await refused(403, owner, 'PUT', `/${client.id}/requests/${request.id}`, { task: { personId: owner.id, deadline: day(3) } });
    const { client: seen } = await ok(admin, 'PUT', `/${client.id}/requests/${request.id}`, { task: { personId: owner.id, deadline: day(3) } });
    assert.equal(seen.requests[0].status, 'IN_PROGRESS');
    const { rows: [task] } = await t.query('SELECT title, project_id FROM public.tasks WHERE id = $1', [seen.requests[0].taskId]);
    assert.deepEqual(task, { title: 'A new page', project_id: project });
    await refused(409, admin, 'PUT', `/${client.id}/requests/${request.id}`, { task: { personId: owner.id, deadline: day(3) } });
    await ok(owner, 'POST', `/${client.id}/messages`, { body: 'We start on Monday', requestId: request.id });
    const { body: { portal: answered } } = await portal(kim, 'POST', '/messages', { body: 'Thank you', requestId: request.id });
    assert.deepEqual(answered.messages.map(({ name, body }) => [name, body]), [['Olga Owner', 'We start on Monday'], ['Kim Lee', 'Thank you']]);
    assert.equal(answered.requests[0].status, 'IN_PROGRESS');
    assert.equal('taskId' in answered.requests[0], false);
    assert.equal((await noticesOf(owner, 'CLIENT_MESSAGE')).length, 1);
  });

  it('shares only projects of the person, and takes the entries along when a project goes', async () => {
    const client = (await ok(mate, 'POST', '', { name: 'Green Shop' })).client;
    await refused(403, mate, 'PUT', `/${client.id}/projects/${project}`, { title: 'Peek', isShared: true });
    await refused(400, mate, 'POST', `/${client.id}/items`, { projectId: project, kind: 'UPDATE', title: 'Peek' });
    const mine = await add();
    await share(mine.id);
    await ok(owner, 'POST', `/${mine.id}/items`, { projectId: project, kind: 'UPDATE', title: 'Halfway', percent: 50 });
    const { client: after } = await ok(owner, 'DELETE', `/${mine.id}/projects/${project}`);
    assert.deepEqual([after.projects, after.items], [[], []]);
    assert.equal((await t.query('SELECT 1 FROM public.projects WHERE id = $1', [project])).rows.length, 1, 'the project stays');
  });
});
