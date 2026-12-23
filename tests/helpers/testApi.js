/** Signed-in requests against the Express app without a real authentication provider. */
import http from 'node:http';
import { app } from '../../server/app.js';

const AUTH_URL = 'https://auth.example.test';
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** Headers of a signed-in session. The server still verifies them as it does in production. */
export function authHeaders(user, claims = {}) {
  const now = Math.floor(Date.now() / 1000);
  return { Authorization: `Bearer ${encode({ alg: 'none' })}.${encode({ sub: user.auth_user_id, iat: now, exp: now + 3600, ...claims })}.test` };
}

/** Starts the app and answers its session lookups locally. Call close() in after(). */
export async function startTestApi() {
  const saved = { fetch: globalThis.fetch, url: process.env.SUPABASE_URL, key: process.env.SUPABASE_ANON_KEY };
  process.env.SUPABASE_URL = AUTH_URL;
  process.env.SUPABASE_ANON_KEY = 'test-only-key';
  globalThis.fetch = async (input, init) => {
    if (!String(input).startsWith(AUTH_URL)) return saved.fetch(input, init);
    const { sub } = JSON.parse(Buffer.from(init.headers.Authorization.split('.')[1], 'base64url'));
    return Response.json({ id: sub });
  };

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  return {
    baseUrl,
    async request(user, method, path, body, claims) {
      const res = await fetch(baseUrl + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(user ? authHeaders(user, claims) : {}) },
        body: body && JSON.stringify(body)
      });
      return { status: res.status, body: await res.json() };
    },
    async close() {
      await new Promise((resolve) => server.close(resolve));
      globalThis.fetch = saved.fetch;
      for (const [name, value] of [['SUPABASE_URL', saved.url], ['SUPABASE_ANON_KEY', saved.key]]) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  };
}
