import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { useTestDatabase } from './helpers/testDatabase.js';
import { startTestApi } from './helpers/testApi.js';
import { runJobs } from '../server/services/jobService.js';

describe('Tickets from other systems', () => {
  const realKey = process.env.TEAMSYNC_API_KEY;
  let t, api;
  before(async () => {
    process.env.TEAMSYNC_API_KEY = 'test-only-api-key';
    t = await useTestDatabase();
    api = await startTestApi();
  });
  after(async () => {
    await api.close();
    if (realKey === undefined) delete process.env.TEAMSYNC_API_KEY;
    else process.env.TEAMSYNC_API_KEY = realKey;
  });
  const send = async (method, path, body) => {
    const response = await fetch(`${api.baseUrl}/api/v1/tickets${path}`, {
      method, headers: { 'x-api-key': 'test-only-api-key', ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body)
    });
    return { status: response.status, body: await response.json() };
  };

  it('answers what is wrong with a request instead of failing', async () => {
    const { body: { ticketNumber } } = await send('POST', '', { type: 'BUG', title: 'Broken button', description: 'It does nothing when I press it.', source: 'PORTAL', reporter: { name: 'Pat', email: 'pat@example.com' } });
    assert.ok(ticketNumber);
    const cases = [
      ['POST', ''], ['PATCH', `/${ticketNumber}/status`], ['PATCH', `/${ticketNumber}/priority`], ['POST', `/${ticketNumber}/comments`],
      ['PATCH', `/${ticketNumber}/priority`, { priority: 5 }], ['GET', '?createdFrom=yesterday'], ['GET', '?createdTo=2026-99-99'], ['GET', '?status=OPEN&status=CLOSED'], ['GET', '?search=a&search=b']
    ];
    for (const [method, path, body] of cases) assert.equal((await send(method, path, body)).status, 400, `${method} ${path} ${JSON.stringify(body)}`);
    assert.equal((await send('GET', '?status=open&search=button')).body.tickets.length, 1);
  });

  const report = { type: 'BUG', title: 'Lost picture', description: 'The picture is gone after saving.', source: 'PORTAL', reporter: { name: 'Pat', email: 'pat@example.com' } };

  it('saves a ticket together with its first history entry, or not at all', async () => {
    await t.query(`CREATE FUNCTION public.fail_activity() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'disk full'; END $$;`);
    await t.query('CREATE TRIGGER fail_activity BEFORE INSERT ON public.ticket_activities FOR EACH ROW EXECUTE FUNCTION public.fail_activity()');
    const wanted = { ...report, sourceReferenceId: 'lost-1' };
    assert.equal((await send('POST', '', wanted)).status, 500);
    await t.query('DROP TRIGGER fail_activity ON public.ticket_activities');
    const again = await send('POST', '', wanted);
    assert.equal(again.status, 201, 'the second try creates it, instead of finding half a ticket');
    const { rows } = await t.query('SELECT action, to_value FROM public.ticket_activities WHERE ticket_id = $1', [again.body.id]);
    assert.deepEqual(rows, [{ action: 'TICKET_CREATED', to_value: 'OPEN' }]);
  });

  it('sends a message to another system again when that system was down', async () => {
    const settings = { TEAMSYNC_WEBHOOK_URL: 'https://hooks.example.test/in', TEAMSYNC_WEBHOOK_SECRET: 'test-only-secret' };
    const saved = Object.fromEntries(Object.keys(settings).map((name) => [name, process.env[name]]));
    const realFetch = globalThis.fetch;
    Object.assign(process.env, settings);
    const received = [];
    let status = 503;
    globalThis.fetch = async (input, init) => {
      if (String(input) !== settings.TEAMSYNC_WEBHOOK_URL) return realFetch(input, init);
      received.push({ body: init.body, headers: init.headers });
      return new Response('', { status });
    };
    const delivery = async () => (await t.query('SELECT status, attempt_count AS tries, next_retry_at > now() AS later FROM public.webhook_deliveries')).rows[0];
    const makeDue = () => t.query("UPDATE public.webhook_deliveries SET next_retry_at = now() - interval '1 second'");
    try {
      const { body: { ticketNumber } } = await send('POST', '', { ...report, sourceReferenceId: 'hook-1' });
      await t.query('DELETE FROM public.webhook_deliveries');
      received.length = 0;
      await send('PATCH', `/${ticketNumber}/status`, { status: 'IN_PROGRESS' });
      assert.deepEqual([received.length, await delivery()], [1, { status: 'RETRYING', tries: 1, later: true }]);

      await runJobs();
      assert.equal(received.length, 1, 'not before its time');
      await makeDue();
      await runJobs();
      assert.deepEqual([received.length, await delivery()], [2, { status: 'RETRYING', tries: 2, later: true }]);

      status = 200;
      await makeDue();
      await Promise.all([runJobs(), runJobs()]);
      assert.equal(received.length, 3, 'two servers do not send it twice');
      assert.equal((await delivery()).status, 'DELIVERED');
      const [first, , last] = received;
      assert.deepEqual(JSON.parse(last.body), JSON.parse(first.body), 'the same message, so that the receiver recognises it');
      const signature = crypto.createHmac('sha256', settings.TEAMSYNC_WEBHOOK_SECRET).update(`${last.headers['X-TeamSync-Timestamp']}.${last.body}`).digest('hex');
      assert.equal(last.headers['X-TeamSync-Signature'], signature);

      await t.query("UPDATE public.webhook_deliveries SET status = 'RETRYING', attempt_count = 4");
      status = 503;
      await makeDue();
      await runJobs();
      assert.deepEqual(await delivery(), { status: 'FAILED', tries: 5, later: null }, 'it gives up after five tries');
    } finally {
      globalThis.fetch = realFetch;
      for (const [name, value] of Object.entries(saved)) if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });
});
