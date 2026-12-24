import { describe, it, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTestDatabase } from './helpers/testDatabase.js';
import { startTestApi } from './helpers/testApi.js';
import { useTestServices } from './helpers/testServices.js';
import { operate } from '../server/services/connectorService.js';
import { textOfHtml, writeMail } from '../server/services/connectors/google.js';
import { syncCalendar } from '../server/services/calendarSync.js';
import { runServices } from '../server/services/serviceJobs.js';
import { runAutomations } from '../server/services/workflowEngine.js';
import { readAs } from '../server/db.js';

const HOUR = 3_600_000;
describe('Connections with other services', () => {
  let t, api, world, founder, admin, lead, asha, ben, department;
  before(async () => {
    t = await useTestDatabase();
    api = await startTestApi();
    [founder, admin, lead, asha, ben] = await Promise.all([t.createUser('Boss', 'FOUNDER'), t.createUser('Ada', 'ADMIN'), t.createUser('Lead'), t.createUser('Asha'), t.createUser('Ben')]);
    department = (await t.query("INSERT INTO public.departments (name, manager_id) VALUES ('Backend', $1) RETURNING id", [lead.id])).rows[0].id;
    await t.query('INSERT INTO public.department_members (department_id, user_id) VALUES ($1, $2), ($1, $3)', [department, asha.id, lead.id]);
  });
  beforeEach(async () => {
    world?.close();
    world = useTestServices();
    for (const table of ['public.integrations', 'private.external_calls', 'private.oauth_states', 'public.meetings', 'public.workflows', 'public.workflow_events', 'public.collaboration_notifications', 'public.tasks', 'public.kb_spaces']) await t.query(`DELETE FROM ${table}`);
  });
  after(async () => { world.close(); await api.close(); });

  const call = (user, method, path = '', body = undefined) => api.request(user, method, `/api/v1/integrations${path}`, body);
  const use = (user, service, operation, input = {}, connectionId = undefined) => call(user, 'POST', `/use/${service}/${operation}`, { input, connectionId });
  const start = async (user, wish) => { const { status, body } = await call(user, 'POST', '/sign-in', wish); assert.equal(status, 200, body.error); const url = new URL(body.url); world.wantedScope = url.searchParams.get('scope') || ''; return url; };
  const connect = async (user, provider = 'gmail', values = {}) => {
    const url = await start(user, { provider, rights: provider === 'drive' ? ['read'] : ['read', 'write'], ...values });
    const { status, body } = await call(user, 'POST', '/sign-in/finish', { state: url.searchParams.get('state'), code: 'code-1' });
    assert.equal(status, 201, body.error);
    return body.connection.id;
  };
  const meeting = async (values = {}) => {
    const row = { title: 'Planning', start_time: new Date(Date.now() + 24 * HOUR), end_time: new Date(Date.now() + 25 * HOUR), meeting_link: 'https://example.com/room', timezone: 'UTC', visibility: 'ALL', created_by: admin.id, ...values };
    return (await t.query(`INSERT INTO public.meetings (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map((_, index) => `$${index + 1}`).join(', ')}) RETURNING id`, Object.values(row))).rows[0].id;
  };
  const userOf = async ({ id }) => (await t.query('SELECT * FROM public.profiles WHERE id = $1', [id])).rows[0];

  // ─── Signing in ───────────────────────────────────────────────────────────
  it('asks only for the chosen rights and keeps the access encrypted', async () => {
    const url = await start(asha, { provider: 'gmail', rights: ['read'] });
    assert.equal(url.searchParams.get('scope'), 'openid email https://www.googleapis.com/auth/gmail.readonly');
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(url.searchParams.get('redirect_uri'), 'https://team.sincommunity.in/integrations/callback');
    const { rows: [state] } = await t.query('SELECT * FROM private.oauth_states');
    assert.ok(!JSON.stringify(state).includes(url.searchParams.get('state')), 'the state is only kept as a hash');
    const { body } = await call(asha, 'POST', '/sign-in/finish', { state: url.searchParams.get('state'), code: 'abc' });
    assert.equal(world.lastTokenRequest.get('code'), 'abc');
    assert.ok(world.lastTokenRequest.get('code_verifier').length >= 43);
    const { rows: [secret] } = await t.query('SELECT tokens FROM private.integration_secrets WHERE integration_id = $1', [body.connection.id]);
    assert.ok(secret.tokens.startsWith('v1.') && !secret.tokens.includes('access'));
    const list = await call(asha, 'GET');
    assert.deepEqual([list.body.connections[0].account, list.body.connections[0].myRights], ['me@example.com', ['read']]);
    assert.ok(!/access-|refresh-|google-secret|verifier/.test(JSON.stringify([body, list.body])), 'no secret reaches the browser');
  });
  it('lets only the person who started a sign-in finish it, once and in time', async () => {
    const url = await start(asha, { provider: 'gmail', rights: ['read'] });
    const finish = (user, values = {}) => call(user, 'POST', '/sign-in/finish', { state: url.searchParams.get('state'), code: 'x', ...values });
    assert.equal((await finish(ben)).status, 400, 'somebody else cannot take it over');
    assert.equal((await finish(asha, { state: 'wrong' })).status, 400);
    assert.equal((await finish(asha)).status, 201);
    assert.equal((await finish(asha)).status, 400, 'it works once');
    const late = await start(asha, { provider: 'drive', rights: ['read'] });
    await t.query("UPDATE private.oauth_states SET expires_at = now() - interval '1 second'");
    assert.equal((await call(asha, 'POST', '/sign-in/finish', { state: late.searchParams.get('state'), code: 'x' })).status, 400);
    const refused = await start(asha, { provider: 'drive', rights: ['read'] });
    const answer = await call(asha, 'POST', '/sign-in/finish', { state: refused.searchParams.get('state'), error: 'access_denied' });
    assert.match(answer.body.error, /did not allow/);
  });
  it('takes only the rights that were given at Google', async () => {
    const url = await start(asha, { provider: 'gmail', rights: ['read', 'write'] });
    world.granted = 'openid https://www.googleapis.com/auth/gmail.readonly';
    const { body } = await call(asha, 'POST', '/sign-in/finish', { state: url.searchParams.get('state'), code: 'x' });
    assert.deepEqual(body.connection.missing, ['Write emails']);
    assert.match((await use(asha, 'gmail', 'send', { to: 'a@example.com', subject: 'Hi', text: 'x' })).body.error, /does not allow this: write emails/);
    world.granted = 'openid';
    const none = await start(ben, { provider: 'gmail', rights: ['read'] });
    assert.equal((await call(ben, 'POST', '/sign-in/finish', { state: none.searchParams.get('state'), code: 'x' })).status, 409);
    assert.equal(world.revoked, 1);
  });
  it('says what is missing when the server has no Google client', async () => {
    delete process.env.GOOGLE_CLIENT_SECRET;
    const { status, body } = await call(asha, 'POST', '/sign-in', { provider: 'gmail', rights: ['read'] });
    assert.equal(status, 503);
    assert.match(body.error, /GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET/);
    assert.equal((await call(asha, 'GET')).body.setup.providers.gmail.isSetUp, false);
  });
  it('refuses visitors, unknown services and rights that do not exist', async () => {
    assert.equal((await call(null, 'GET')).status, 401);
    for (const wish of [{ provider: 'constructor', rights: ['read'] }, { provider: 'gmail', rights: [] }, { provider: 'gmail', rights: ['admin'] }, { provider: 'drive', rights: ['write'] }, { provider: 'gmail', rights: ['read'], scope: 'ROOT' }, { provider: 'gmail', rights: ['read'], scope: 'WORKSPACE', sharedRights: ['write'] }]) assert.ok((await call(admin, 'POST', '/sign-in', wish)).status >= 400, JSON.stringify(wish));
    assert.equal((await use(asha, 'gmail', 'constructor')).status, 404);
    assert.equal((await use(asha, 'gmail', 'search')).status, 409);
  });

  // ─── Whose connection ─────────────────────────────────────────────────────
  it('keeps a personal connection to its owner, also from the Founder', async () => {
    const id = await connect(asha);
    for (const user of [founder, admin, ben]) {
      assert.deepEqual((await call(user, 'GET')).body.connections, []);
      assert.equal((await use(user, 'gmail', 'search', {}, id)).status, 409);
      assert.equal((await call(user, 'DELETE', `/${id}`)).status, 404);
      assert.equal((await call(user, 'PUT', `/${id}`, { sharedRights: ['read'] })).status, 404);
      assert.deepEqual(await readAs(await userOf(user), (run) => run('SELECT id FROM public.integration_log')), []);
    }
    await assert.rejects(readAs(await userOf(asha), (run) => run('SELECT * FROM private.integration_secrets')), /permission denied/);
    assert.equal((await call(asha, 'PUT', `/${id}`, { sharedRights: ['read'] })).status, 400, 'a personal one cannot be shared');
  });
  it('shares a connection of a department only as far as it was allowed', async () => {
    assert.equal((await call(asha, 'POST', '/sign-in', { provider: 'gmail', rights: ['read'], scope: 'DEPARTMENT', departmentId: department })).status, 403);
    assert.equal((await call(lead, 'POST', '/sign-in', { provider: 'gmail', rights: ['read'], scope: 'WORKSPACE' })).status, 403);
    const id = await connect(lead, 'gmail', { scope: 'DEPARTMENT', departmentId: department, sharedRights: ['read'] });
    world.addEmail({ id: 'm1', from: 'Kim <kim@example.com>', subject: 'Hello', text: 'Hi team' });
    assert.equal((await use(asha, 'gmail', 'search')).body.result[0].subject, 'Hello');
    assert.equal((await use(asha, 'gmail', 'send', { to: 'a@example.com', subject: 'x', text: 'y' })).status, 409, 'the others may only read');
    assert.equal((await use(ben, 'gmail', 'search')).status, 409, 'he is in no department');
    assert.equal((await call(asha, 'DELETE', `/${id}`)).status, 403);
    await t.as(founder, 'UPDATE public.profiles SET is_active = false WHERE id = $1', [lead.id]);
    assert.equal((await use(asha, 'gmail', 'search')).status, 409, 'it stops with the account of its owner');
    await t.as(founder, 'UPDATE public.profiles SET is_active = true WHERE id = $1', [lead.id]);
    assert.equal((await call(admin, 'DELETE', `/${id}`)).status, 200);
  });
  it('withdraws the access at Google when nothing else uses the account', async () => {
    const [mail, drive] = [await connect(asha, 'gmail'), await connect(asha, 'drive')];
    assert.deepEqual((await call(asha, 'DELETE', `/${mail}`)).body.result, { isRevoked: false, reason: 'shared' });
    assert.equal((await call(asha, 'DELETE', `/${drive}`)).body.result.isRevoked, true);
    assert.equal((await t.query('SELECT 1 FROM private.integration_secrets')).rows.length, 0);
  });

  // ─── Access that runs out ─────────────────────────────────────────────────
  it('gets a new access when the old one is over or refused, and asks to connect again when it is lost', async () => {
    const id = await connect(asha);
    await t.query("UPDATE private.integration_secrets SET expires_at = now() - interval '1 minute'");
    assert.equal((await use(asha, 'gmail', 'search')).status, 200);
    assert.equal(world.lastTokenRequest.get('refresh_token'), 'refresh-1');
    world.refused.add('Bearer access-2');
    assert.equal((await use(asha, 'gmail', 'search')).status, 200, 'a refused access is replaced once');
    assert.equal(world.tokens, 3);
    world.isRevoked = true;
    world.refused.add('Bearer access-3');
    assert.match((await use(asha, 'gmail', 'search')).body.error, /Connect it again/);
    const [connection] = (await call(asha, 'GET')).body.connections;
    assert.deepEqual([connection.id, connection.status], [id, 'EXPIRED']);
    assert.match((await use(asha, 'gmail', 'search')).body.error, /connected again/);
    assert.equal((await t.query("SELECT 1 FROM public.collaboration_notifications WHERE recipient_id = $1 AND type = 'INTEGRATION_EXPIRED'", [asha.id])).rows.length, 1);
    world.isRevoked = false;
    assert.equal(await connect(asha), id, 'connecting again keeps the connection');
  });

  // ─── Gmail ────────────────────────────────────────────────────────────────
  it('reads emails as plain text with their files', async () => {
    await connect(asha);
    world.addEmail({ id: 'm1', from: 'Kim <kim@example.com>', subject: 'Offer', html: '<style>x{}</style><p>Hello &amp; welcome</p><script>alert(1)</script><img src=x onerror=alert(1)>', file: 'offer.pdf' });
    const { result } = (await use(asha, 'gmail', 'thread', { threadId: 't-m1' })).body;
    assert.deepEqual([result.messages[0].text, result.messages[0].files], ['Hello & welcome', [{ name: 'offer.pdf', type: 'application/pdf', size: 1234 }]]);
    assert.equal((await use(asha, 'gmail', 'thread', { threadId: '../../settings' })).status, 400, 'an id cannot leave its place in the address');
    assert.equal(textOfHtml('&lt;b&gt;'), '<b>');
  });
  it('sends an email, answers in the conversation, and lets no line break add a header', async () => {
    await connect(asha);
    assert.equal((await use(asha, 'gmail', 'send', { to: 'kim@example.com, lee@example.com', subject: 'Hi\r\nBcc: spy@example.com', text: 'Grüße' })).status, 200);
    const [mail] = world.sent;
    assert.ok(!/^Bcc/m.test(mail.head));
    assert.equal(mail.text, 'Grüße');
    for (const to of ['', 'nobody', 'a@example.com\r\nBcc: b@example.com', 'x'.repeat(300) + '@example.com']) assert.equal((await use(asha, 'gmail', 'send', { to, subject: 's', text: 't' })).status, 400, to);
    world.addEmail({ id: 'm1', from: 'Kim <kim@example.com>', to: 'me@example.com, Lee <lee@example.com>', subject: 'Offer', text: 'x' });
    await use(asha, 'gmail', 'reply', { messageId: 'm1', text: 'Thanks', all: true });
    assert.match(world.sent[1].head, /To: kim@example.com\r\nCc: lee@example.com\r\nSubject: Re: Offer\r\nIn-Reply-To: <m1@mail>/);
    assert.equal(world.sent[1].threadId, 't-m1');
    assert.match(Buffer.from(writeMail({ to: ['a@b.co'], subject: 'Grüße', text: 'x' }), 'base64url').toString(), /=\?UTF-8\?B\?/);
    const log = (await call(asha, 'GET', '/activity')).body.activity;
    assert.ok(log.some(({ operation, isOk }) => operation === 'Sent an email' && isOk) && !JSON.stringify(log).includes('Grüße'), 'the log has no content');
  });
  it('does something outside only once for a key, also when it is not known whether it arrived', async () => {
    await connect(asha);
    const user = await userOf(asha);
    const send = () => operate(user, 'gmail', 'send', { to: 'kim@example.com', subject: 'a', text: 'b' }, { key: 'k1' });
    assert.deepEqual(await send(), await send());
    assert.equal(world.sent.length, 1);
    world.down = true;
    await assert.rejects(operate(user, 'gmail', 'send', { to: 'kim@example.com', subject: 'a', text: 'b' }, { key: 'k2' }), /too much to do/);
    world.down = false;
    await assert.rejects(operate(user, 'gmail', 'send', { to: 'kim@example.com', subject: 'a', text: 'b' }, { key: 'k2' }), /not known whether it arrived/);
    assert.equal(world.sent.length, 1);
  });
  it('limits how much one person asks for', async () => {
    const id = await connect(asha);
    await t.query("INSERT INTO public.integration_log (integration_id, actor_id, operation, is_ok) SELECT $1, $2, 'x', true FROM generate_series(1, 60)", [id, asha.id]);
    assert.equal((await use(asha, 'gmail', 'search')).status, 429);
  });

  // ─── Calendar and Meet ────────────────────────────────────────────────────
  it('copies meetings into the calendar once, follows changes and never sends them back', async () => {
    const id = await connect(asha, 'calendar');
    const user = await userOf(asha);
    const first = await meeting();
    await meeting({ title: 'Secret', visibility: 'INVITED' });
    assert.equal((await call(asha, 'PUT', `/${id}`, { syncMeetings: true })).status, 200);
    assert.equal(await syncCalendar(user, id), 1, 'only what she may see');
    assert.equal(await syncCalendar(user, id), 0, 'nothing changed');
    const [event] = world.events.values();
    assert.equal(event.extendedProperties.private.teamsinc, first);
    await t.query('DELETE FROM private.calendar_links');
    await syncCalendar(user, id);
    assert.equal(world.events.size, 1, 'a lost note creates no second event');
    await t.query("UPDATE public.meetings SET title = 'Planning 2' WHERE id = $1", [first]);
    assert.equal(await syncCalendar(user, id), 1);
    assert.equal([...world.events.values()][0].summary, 'Planning 2');
    assert.equal((await call(admin, 'POST', '/calendar/import', { eventId: event.id })).status, 409, 'he has no calendar');
    await t.query('DELETE FROM public.meetings WHERE id = $1', [first]);
    assert.equal(await syncCalendar(user, id), 1);
    assert.equal([...world.events.values()][0].status, 'cancelled');
    assert.equal(await syncCalendar(user, id), 0);
  });
  it('synchronises only the calendars that want it, in the background', async () => {
    const id = await connect(asha, 'calendar');
    await meeting();
    await runServices();
    assert.equal(world.events.size, 0);
    await call(asha, 'PUT', `/${id}`, { syncMeetings: true });
    assert.equal((await runServices()).calendars, 1);
    assert.equal((await runServices()).calendars, 0, 'not again within ten minutes');
  });
  it('makes a Google Meet link whose event joins the meeting', async () => {
    const id = await connect(admin, 'calendar');
    const [start, end] = [new Date(Date.now() + 48 * HOUR).toISOString(), new Date(Date.now() + 49 * HOUR).toISOString()];
    assert.equal((await call(asha, 'POST', '/meet', { title: 'x', start, end })).status, 403);
    const { meet } = (await call(admin, 'POST', '/meet', { title: 'Review', start, end, timeZone: 'UTC' })).body;
    assert.match(meet.link, /^https:\/\/meet\.google\.com\//);
    const saved = await meeting({ title: 'Review', start_time: start, end_time: end, meeting_link: meet.link });
    await syncCalendar(await userOf(admin), id);
    assert.equal(world.events.size, 1, 'no second event');
    assert.equal([...world.events.values()][0].extendedProperties.private.teamsinc, saved);
    const other = await meeting({ title: 'Later' });
    const added = await call(admin, 'POST', `/meet/${other}`);
    assert.equal(added.status, 201, added.body.error);
    assert.match((await t.query('SELECT meeting_link FROM public.meetings WHERE id = $1', [other])).rows[0].meeting_link, /meet\.google/);
  });
  it('makes a meeting from an event once', async () => {
    const id = await connect(admin, 'calendar');
    const [start, end] = [new Date(Date.now() + 48 * HOUR).toISOString(), new Date(Date.now() + 49 * HOUR).toISOString()];
    const { result: event } = (await use(admin, 'calendar', 'createEvent', { title: 'Client call', start, end, withMeet: true })).body;
    const make = () => call(admin, 'POST', '/calendar/import', { eventId: event.id, visibility: 'ALL' });
    assert.equal((await make()).status, 201);
    assert.equal((await make()).status, 409);
    await syncCalendar(await userOf(admin), id);
    assert.equal(world.events.size, 1, 'it is not copied back');
  });

  // ─── Drive and GitHub ─────────────────────────────────────────────────────
  it('imports a document only into a space where the person may write', async () => {
    await connect(asha, 'drive');
    world.files = [{ id: 'f1', name: 'Handbook', mimeType: 'application/vnd.google-apps.document', webViewLink: 'https://docs.google.com/f1', text: '# Welcome\n\nRead this.' }, { id: 'f2', name: 'Photo', mimeType: 'image/png' }];
    const space = async (creator) => (await t.query("WITH s AS (INSERT INTO public.kb_spaces (name, access, created_by) VALUES ('Space ' || gen_random_uuid(), 'WORKSPACE', $1) RETURNING id) INSERT INTO public.kb_space_members (space_id, profile_id, can_edit) SELECT id, $1, true FROM s RETURNING space_id AS id", [creator.id])).rows[0].id;
    const [own, foreign] = [await space(asha), await space(founder)];
    const { status, body } = await call(asha, 'POST', '/drive/import', { fileId: 'f1', spaceId: own });
    assert.equal(status, 201, body.error);
    const { rows: [draft] } = await t.query('SELECT title, body FROM public.kb_drafts WHERE article_id = $1', [body.article.id]);
    assert.deepEqual(draft, { title: 'Handbook', body: '# Welcome\n\nRead this.' });
    assert.equal((await call(asha, 'POST', '/drive/import', { fileId: 'f1', spaceId: foreign })).status, 403);
    assert.equal((await call(asha, 'POST', '/drive/import', { fileId: 'f2', spaceId: own })).status, 400);
    await use(asha, 'drive', 'search', { query: "x' or name contains '" });
    assert.match(new URL(world.calls.at(-1).url).searchParams.get('q'), /name contains 'x\\' or name contains \\''/);
  });
  it('works with GitHub and tells about failed runs once', async () => {
    const id = await connect(asha, 'github');
    assert.equal((await use(asha, 'github', 'repositories')).body.result[0].name, 'sinc/app');
    assert.equal((await use(asha, 'github', 'createIssue', { repo: 'sinc/app', title: 'Bug' })).body.result.number, 1);
    assert.deepEqual((await use(asha, 'github', 'issues', { repo: 'sinc/app' })).body.result.map(({ title }) => title), ['Bug']);
    assert.deepEqual((await use(asha, 'github', 'commits', { repo: 'sinc/app' })).body.result[0], { id: 'abcdef1', title: 'Fix the ticket page', by: 'Kim', at: '2026-01-02T00:00:00Z', link: 'https://github.com/sinc/app/commit/abcdef1', checks: 'success' });
    assert.equal((await use(asha, 'github', 'deployments', { repo: 'sinc/app' })).body.result[0].state, 'success');
    for (const repo of ['sinc/../..', 'sinc', '../x/y', 'sinc/app?x=1']) assert.equal((await use(asha, 'github', 'runs', { repo })).status, 400, repo);
    await use(asha, 'github', 'issues', { repo: 'sinc/app', query: 'bug repo:other/private' });
    assert.ok(!decodeURIComponent(world.calls.at(-1).url).includes('other/private'));
    world.runs = [{ id: 7, name: 'CI', display_title: 'Fix', head_branch: 'main', head_sha: 'abcdef123', status: 'completed', conclusion: 'failure', created_at: new Date().toISOString(), html_url: 'https://github.com/x' }];
    assert.equal((await call(asha, 'PUT', `/${id}`, { watchRepositories: ['sinc/app'] })).status, 200);
    await runServices();
    await t.query("UPDATE public.integrations SET last_synced_at = now() - interval '1 hour'");
    await runServices();
    assert.equal((await t.query("SELECT 1 FROM public.collaboration_notifications WHERE recipient_id = $1 AND type = 'GITHUB_RUN_FAILED'", [asha.id])).rows.length, 1);
  });

  // ─── Automations ──────────────────────────────────────────────────────────
  it('starts an automation for each new email, once', async () => {
    const automation = { name: 'Mail to me', scope: 'PERSONAL', trigger: 'GMAIL_RECEIVED', triggerConfig: { query: 'label:todo' }, actions: [{ type: 'notify', config: { people: ['me'], title: '{{data.subject}}', text: '{{data.from}}: {{data.text}}' } }, { type: 'gmail_send', config: { emails: 'kim@example.com', title: 'Got {{data.subject}}', text: 'Thanks' } }] };
    const save = (await api.request(asha, 'POST', '/api/v1/automations', automation)).body.workflow;
    const turnOn = () => api.request(asha, 'PUT', `/api/v1/automations/${save.id}/status`, { status: 'ACTIVE' });
    assert.match((await turnOn()).body.error, /Gmail is not connected/);
    await connect(asha);
    assert.equal((await turnOn()).status, 200);
    world.addEmail({ id: 'old', from: 'Old', subject: 'Old', text: 'before', at: Date.now() - HOUR });
    world.addEmail({ id: 'new', from: 'Kim <kim@example.com>', subject: 'Offer {{link}}', text: 'Please look', at: Date.now() + 1000 });
    await runServices();
    await t.query("UPDATE private.workflow_watches SET checked_at = now() - interval '1 hour'");
    await runServices();
    await runAutomations();
    const { rows } = await t.query("SELECT title, message FROM public.collaboration_notifications WHERE recipient_id = $1 AND type = 'WORKFLOW'", [asha.id]);
    assert.deepEqual(rows, [{ title: 'Offer {{link}}', message: 'Kim <kim@example.com>: Please look' }]);
    assert.equal(world.sent.length, 1);
    const { rows: [run] } = await t.query('SELECT status, data FROM public.workflow_runs');
    assert.deepEqual([run.status, run.data], ['SUCCEEDED', {}], 'the email is not kept');
  });
  it('pauses an automation whose connection is gone', async () => {
    const id = await connect(asha);
    const { workflow } = (await api.request(asha, 'POST', '/api/v1/automations', { name: 'Mail to me', scope: 'PERSONAL', trigger: 'GMAIL_RECEIVED', triggerConfig: { query: 'x' }, actions: [{ type: 'notify', config: { people: ['me'], title: 'a', text: 'b' } }] })).body;
    await api.request(asha, 'PUT', `/api/v1/automations/${workflow.id}/status`, { status: 'ACTIVE' });
    await call(asha, 'DELETE', `/${id}`);
    await runServices();
    const { rows: [row] } = await t.query('SELECT status, paused_reason FROM public.workflows WHERE id = $1', [workflow.id]);
    assert.equal(row.status, 'PAUSED');
    assert.match(row.paused_reason, /not connected/);
  });
});
