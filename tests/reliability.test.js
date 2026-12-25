import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { query, serverlessConnection, setTestDatabasePool, transaction } from '../server/db.js';
import { useTestDatabase } from './helpers/testDatabase.js';
import { startTestApi } from './helpers/testApi.js';

process.env.VITE_SUPABASE_URL = 'http://supabase.test';
process.env.VITE_SUPABASE_ANON_KEY = 'test-anon-key';
const { apiRequest } = await import('../src/api/apiRequest.js');

describe('Database connections', () => {
  it('uses the transaction pooler on Vercel, where many short-lived servers share few connections', () => {
    const pooler = 'postgresql://u:5432@aws-0-x.pooler.supabase.com:5432/postgres';
    assert.equal(serverlessConnection(pooler, true), 'postgresql://u:5432@aws-0-x.pooler.supabase.com:6543/postgres');
    assert.equal(serverlessConnection(pooler, false), pooler);
    const direct = 'postgresql://u:p@db.x.supabase.co:5432/postgres';
    assert.equal(serverlessConnection(direct, true), direct);
  });

  it('reports the first error and drops the connection when a transaction cannot be rolled back', async () => {
    const lost = new Error('connection lost');
    let released;
    setTestDatabasePool({
      connect: async () => ({
        query: async (sql) => { if (sql === 'ROLLBACK') throw new Error('not connected'); },
        release: (reason) => { released = reason; }
      })
    });
    await assert.rejects(transaction(async () => { throw lost; }), lost);
    assert.ok(released instanceof Error, 'a broken connection must not go back to the pool');
  });
});

describe('Requests from the page', () => {
  const realFetch = globalThis.fetch;
  after(() => { globalThis.fetch = realFetch; });
  const answerWith = (...answers) => {
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push(init.method);
      const answer = answers[Math.min(calls.length, answers.length) - 1];
      if (answer instanceof Error) throw answer;
      return Response.json(answer.body || {}, { status: answer.status });
    };
    return calls;
  };

  it('repeats a read after a dropped connection or a restarting server', async () => {
    const calls = answerWith(new TypeError('Failed to fetch'), { status: 503 }, { status: 200, body: { ok: 1 } });
    assert.deepEqual(await apiRequest('/x'), { ok: 1 });
    assert.equal(calls.length, 3);
  });

  it('never repeats a write, and does not repeat a refused read', async () => {
    let calls = answerWith({ status: 503 });
    await assert.rejects(apiRequest('/x', { method: 'POST', body: {} }), { status: 503 });
    assert.equal(calls.length, 1);
    calls = answerWith({ status: 403 });
    await assert.rejects(apiRequest('/x'), { status: 403 });
    assert.equal(calls.length, 1);
  });

  it('explains a lost connection in plain words', async () => {
    answerWith(new TypeError('Failed to fetch'));
    await assert.rejects(apiRequest('/x'), /could not be reached/);
  });
});

describe('The sign-in service', () => {
  let database, api, member;
  before(async () => {
    database = await useTestDatabase();
    api = await startTestApi();
    member = await database.createUser('Mia Member');
  });
  after(async () => {
    await api.close();
    await database.close();
  });

  it('is not mistaken for an ended session when it is overloaded', async () => {
    const answered = globalThis.fetch;
    const askWhile = async (status) => {
      globalThis.fetch = async (url, init) => (String(url).includes('/auth/v1/user') ? Response.json({}, { status }) : answered(url, init));
      try {
        return await api.request(member, 'GET', '/api/v1/time/timer');
      } finally {
        globalThis.fetch = answered;
      }
    };
    for (const status of [429, 500, 503]) {
      const { status: ours, body } = await askWhile(status);
      assert.equal(ours, 503, `the service answered ${status}`);
      assert.doesNotMatch(body.error, /expired|sign in again/i);
    }
    for (const status of [401, 403, 404]) assert.equal((await askWhile(status)).status, 401, `the service answered ${status}`);
    assert.equal((await api.request(member, 'GET', '/api/v1/time/timer')).status, 200);
  });

  it('records it when the account cannot be looked up, and does not say that the session ended', async () => {
    const answers = [];
    setTestDatabasePool({
      query: async (sql, values) => {
        if (/FROM public\.profiles WHERE auth_user_id/.test(sql)) throw new Error('connection lost');
        answers.push([sql, values]);
        return { rows: [] };
      }
    });
    const { status, body } = await api.request(member, 'GET', '/api/v1/time/timer');
    assert.equal(status, 500);
    assert.doesNotMatch(body.error, /expired|sign in again/i);
    assert.ok(answers.some(([sql, values]) => /page_errors|system_issues|issues/i.test(sql) && JSON.stringify(values).includes('api_error')), 'the error is recorded for the people who run the workspace');
  });
});

describe('Meeting Hub', () => {
  let api, people;
  before(async () => {
    await useTestDatabase();
    api = await startTestApi();
    const { rows } = await query(`
      INSERT INTO public.profiles (full_name, email, role, auth_user_id)
      SELECT r, lower(r) || '@hub.test', r, gen_random_uuid() FROM unnest(ARRAY['ADMIN', 'MEMBER']) r RETURNING id, role, auth_user_id`);
    people = Object.fromEntries(rows.map((row) => [row.role, row]));
    await query(`INSERT INTO public.meetings (title, start_time, end_time, visibility, created_by)
      SELECT v, now() + interval '1 hour', now() + interval '2 hours', v, $1 FROM unnest(ARRAY['ALL', 'LEADERSHIP']) v`, [people.ADMIN.id]);
  });
  after(() => api.close());

  it('loads meetings, counts and notifications in one request, each limited to what the person may see', async () => {
    const load = async (person) => (await api.request(person, 'GET', '/api/v1/meetings/hub?timezone=Asia/Kolkata')).body;
    const admin = await load(people.ADMIN);
    const member = await load(people.MEMBER);
    const titles = ({ meetings }) => meetings.map((meeting) => meeting.title).filter((title) => ['ALL', 'LEADERSHIP'].includes(title)).sort();
    assert.deepEqual(titles(admin), ['ALL', 'LEADERSHIP']);
    assert.deepEqual(titles(member), ['ALL']);
    assert.equal(member.stats.totalMeetings, member.meetings.length);
    assert.deepEqual(member.notifications, []);
    assert.equal((await api.request(null, 'GET', '/api/v1/meetings/hub')).status, 401);
  });
});

it('knows when the status of a meeting changes next', async () => {
  const { msUntilStatusChange } = await import('../src/utils/meetings.js');
  const now = Date.parse('2027-01-01T10:00:00Z');
  const meeting = (startTime, endTime, status = 'SCHEDULED') => ({ startTime, endTime, status });
  const minute = 60_000;
  assert.equal(msUntilStatusChange([meeting('2027-01-01T11:00:00Z', '2027-01-01T12:00:00Z')], now), 45 * minute);
  assert.equal(msUntilStatusChange([meeting('2027-01-01T10:05:00Z', '2027-01-01T12:00:00Z')], now), 5 * minute);
  assert.equal(msUntilStatusChange([meeting('2027-01-01T09:00:00Z', '2027-01-01T10:20:00Z')], now), 20 * minute);
  assert.equal(msUntilStatusChange([meeting('2027-01-01T10:05:00Z', '2027-01-01T12:00:00Z', 'CANCELLED')], now), null);
});
