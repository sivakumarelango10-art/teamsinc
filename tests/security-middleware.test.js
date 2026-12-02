import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { app } from '../server/app.js';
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

  it('allows preflight from the configured production origin', async () => {
    const response = await fetch(baseUrl + '/api/v1/collaboration/polls', {
      method: 'OPTIONS',
      headers: { Origin: 'https://teamsync-fawn.vercel.app', 'Access-Control-Request-Method': 'POST' }
    });
    assert.equal(response.status, 204);
    assert.equal(response.headers.get('access-control-allow-origin'), 'https://teamsync-fawn.vercel.app');
  });

  it('rejects origins that only contain the trusted domain as a substring', async () => {
    const response = await fetch(baseUrl + '/api/v1/collaboration/polls', {
      headers: { Origin: 'https://evilteamsync.example' }
    });
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('access-control-allow-origin'), null);
  });

  it('rejects a forged identity header without a Supabase bearer token', async () => {
    const response = await fetch(baseUrl + '/api/v1/users', {
      headers: { 'x-teamsync-user-email': 'founder@example.com', 'x-teamsync-role': 'FOUNDER' }
    });
    assert.equal(response.status, 401);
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

  it('keeps scripts/sync_avatars_db.js free of hardcoded credentials or disabled TLS', () => {
    const script = readFileSync(new URL('../scripts/sync_avatars_db.js', import.meta.url), 'utf8');
    assert.equal(/postgresql:\/\/[^\s'"]+/.test(script), false);
    assert.equal(/rejectUnauthorized\s*:\s*false/.test(script), false);
  });
});