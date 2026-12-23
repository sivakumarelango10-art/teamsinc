import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { query } from '../server/db.js';
import { startTestApi } from './helpers/testApi.js';
import { useTestDatabase } from './helpers/testDatabase.js';

describe('Error answers of the API', () => {
  let api, member;
  before(async () => {
    await useTestDatabase();
    api = await startTestApi();
    ({ rows: [member] } = await query("SELECT id, auth_user_id FROM public.profiles WHERE role = 'MEMBER' AND is_active LIMIT 1"));
  });
  after(() => api.close());

  const get = async (path, headers) => {
    const res = await fetch(api.baseUrl + path, { headers });
    return { status: res.status, headers: res.headers, body: await res.json() };
  };

  it('name the kind of problem and a reference that is also in the header', async () => {
    for (const [path, status, category] of [['/api/v1/nothing', 404, 'not_found'], ['/api/v1/attendance/mine', 401, 'sign_in_required']]) {
      const { headers, body, ...answer } = await get(path);
      assert.deepEqual([answer.status, body.category, body.success], [status, category, false]);
      assert.match(body.requestId, /^[0-9a-f]{12}$/);
      assert.equal(headers.get('x-request-id'), body.requestId);
      assert.equal(body.retry, undefined);
    }
    assert.equal((await api.request(member, 'GET', '/api/v1/attendance/reports')).body.category, 'not_allowed');
  });

  it('give every request its own reference and take none from the caller', async () => {
    const [one, two] = [await get('/api/health', { 'X-Request-Id': 'chosen' }), await get('/api/health')];
    assert.notEqual(one.headers.get('x-request-id'), two.headers.get('x-request-id'));
    assert.notEqual(one.headers.get('x-request-id'), 'chosen');
    assert.equal(one.body.requestId, undefined); // only on failures
  });

  it('hide what broke, but record it under the reference', async (t) => {
    const mode = process.env.NODE_ENV;
    const lines = [];
    t.mock.method(console, 'error', (...args) => lines.push(args.join(' ')));
    process.env.NODE_ENV = 'production';
    await query('ALTER TABLE public.meeting_attendance RENAME TO moved_away');
    try {
      const { status, body } = await api.request(member, 'GET', '/api/v1/attendance/mine');
      assert.deepEqual([status, body.category, body.retry], [500, 'server_error', true]);
      assert.doesNotMatch(JSON.stringify(body), /meeting_attendance|relation|SELECT|node_modules/);
      const { rows } = await query('SELECT source FROM public.system_issues WHERE last_request_id = $1', [body.requestId]);
      assert.deepEqual(rows, [{ source: 'GET /api/v1/attendance/mine' }]);
      const logged = JSON.parse(lines.find((line) => line.includes(body.requestId)));
      assert.deepEqual([logged.status, logged.method, logged.path], [500, 'GET', '/api/v1/attendance/mine']);
    } finally {
      await query('ALTER TABLE public.moved_away RENAME TO meeting_attendance');
      if (mode === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = mode;
    }
  });

  it('answer 503 for everything but the health check during maintenance', async () => {
    process.env.VITE_MAINTENANCE = '1';
    try {
      const { status, headers, body } = await get('/api/v1/attendance/mine');
      assert.deepEqual([status, body.code, body.category, body.retry], [503, 'MAINTENANCE', 'unavailable', true]);
      assert.ok(Number(headers.get('retry-after')) > 0);
      assert.equal((await get('/api/health')).status, 200);
    } finally {
      delete process.env.VITE_MAINTENANCE;
    }
  });
});
