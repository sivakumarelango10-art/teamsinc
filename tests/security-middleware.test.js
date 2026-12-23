import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { app } from '../server/app.js';
import { startTestApi } from './helpers/testApi.js';
import { getDatabaseSslConfig, sanitizeDbErrorMessage } from '../server/db.js';

describe('TeamSync API security middleware', () => {
  let server;
  let baseUrl;
  const originalApiKey = process.env.TEAMSYNC_API_KEY;

  before(async () => {
    process.env.TEAMSYNC_API_KEY = 'test-only-api-key';
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    baseUrl = 'http://127.0.0.1:' + server.address().port;
  });

  after(async () => {
    if (originalApiKey === undefined) delete process.env.TEAMSYNC_API_KEY;
    else process.env.TEAMSYNC_API_KEY = originalApiKey;
    if (server) await new Promise((resolve) => server.close(resolve));
  });

  it('allows other sites only when they are configured, also the former address of the app', async () => {
    const preflight = async () => {
      const response = await fetch(baseUrl + '/api/v1/collaboration/polls', {
        method: 'OPTIONS',
        headers: { Origin: 'https://teamsync-fawn.vercel.app', 'Access-Control-Request-Method': 'POST' }
      });
      return [response.status, response.headers.get('access-control-allow-origin')];
    };
    const original = process.env.TEAMSYNC_ALLOWED_ORIGINS;
    try {
      process.env.TEAMSYNC_ALLOWED_ORIGINS = '';
      assert.deepEqual(await preflight(), [403, null]);
      process.env.TEAMSYNC_ALLOWED_ORIGINS = 'https://teamsync-fawn.vercel.app';
      assert.deepEqual(await preflight(), [204, 'https://teamsync-fawn.vercel.app']);
    } finally {
      if (original === undefined) delete process.env.TEAMSYNC_ALLOWED_ORIGINS;
      else process.env.TEAMSYNC_ALLOWED_ORIGINS = original;
    }
  });

  it('rejects origins that only contain the trusted domain as a substring', async () => {
    const response = await fetch(baseUrl + '/api/v1/collaboration/polls', {
      headers: { Origin: 'https://evilteamsync.example' }
    });
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('access-control-allow-origin'), null);
  });

  it('lets a page call the API on its own address, whichever domain serves the app', async () => {
    // fetch() does not allow setting Host.
    const ask = (host, origin) => new Promise((resolve, reject) => {
      http.request(baseUrl + '/api/v1/ai/resume', { method: 'POST', headers: { Host: host, Origin: origin } }, (res) => {
        res.resume();
        resolve([res.statusCode, res.headers['access-control-allow-origin']]);
      }).on('error', reject).end();
    });
    // 401: past the origin check, and refused only because nobody is signed in.
    assert.deepEqual(await ask('team.sincommunity.in', 'https://team.sincommunity.in'), [401, 'https://team.sincommunity.in']);
    assert.deepEqual(await ask('some-preview.vercel.app', 'https://some-preview.vercel.app'), [401, 'https://some-preview.vercel.app']);
    for (const origin of ['https://evil.example', 'https://team.sincommunity.in.evil.example', 'https://sub.team.sincommunity.in', 'null', 'not a url']) {
      assert.deepEqual(await ask('team.sincommunity.in', origin), [403, undefined], origin);
    }
  });

  it('rejects a forged identity header without a Supabase bearer token', async () => {
    const response = await fetch(baseUrl + '/api/v1/meetings', {
      headers: { 'x-teamsync-user-email': 'founder@example.com', 'x-teamsync-role': 'FOUNDER' }
    });
    assert.equal(response.status, 401);
  });

  it('rejects expired, foreign and malformed sessions', async () => {
    const api = await startTestApi();
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const sub = '00000000-0000-4000-8000-000000000001';
    const status = async (claims) => (await fetch(api.baseUrl + '/api/v1/meetings', {
      headers: { Authorization: `Bearer ${encode({})}.${encode(claims)}.test` }
    })).status;
    try {
      assert.equal(await status({ sub, iat: now - 7200, exp: now - 120 }), 401);
      assert.equal(await status({ sub, iat: now + 600, exp: now + 3600 }), 401);
      assert.equal(await status({ sub: 'not-an-id', exp: now + 3600 }), 401);
    } finally {
      await api.close();
    }
  });

  it('rejects workspace headers as a substitute for a server API key', async () => {
    const response = await fetch(baseUrl + '/api/v1/tickets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-teamsync-source': 'WORKSPACE', 'x-teamsync-user-id': '00000000-0000-4000-8000-000000000001' },
      body: JSON.stringify({})
    });
    assert.equal(response.status, 401);
  });

  it('rejects unauthenticated collaboration mutations before processing actor IDs', async () => {
    const response = await fetch(baseUrl + '/api/v1/collaboration/polls', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-teamsync-source': 'WORKSPACE' },
      body: JSON.stringify({ creator_id: '00000000-0000-4000-8000-000000000001', question: 'Spoofed poll', options: ['A', 'B'] })
    });
    assert.equal(response.status, 401);
  });

  it('enforces strict TLS verification with trusted Supabase root CAs', () => {
    const ssl = getDatabaseSslConfig('postgresql://user:pass@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres');
    assert.equal(typeof ssl, 'object');
    assert.equal(ssl.rejectUnauthorized, true);
    assert.ok(Array.isArray(ssl.ca) && ssl.ca.length >= 2);
  });

  it('redacts PostgreSQL URIs from sanitized database error messages', () => {
    const msg = sanitizeDbErrorMessage(new Error('connect failed for postgresql://postgres.ref:supersecret@db.host:5432/postgres'));
    assert.equal(msg.includes('supersecret'), false);
    assert.ok(msg.includes('postgresql://[REDACTED]'));
  });

  it('limits integration calls per address, whatever headers a caller sends', async () => {
    const attempt = (n) => fetch(baseUrl + '/api/v1/tickets', { headers: { 'x-api-key': `guess-${n}`, 'x-forwarded-for': `10.0.0.${n}` } });
    const statuses = [];
    for (let n = 0; n < 61; n += 1) statuses.push((await attempt(n)).status);
    assert.equal(statuses[0], 401);
    assert.equal(statuses.at(-1), 429);
  });
});
