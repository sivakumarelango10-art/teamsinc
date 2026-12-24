/**
 * Looks at a deployed TeamSinc from outside, without an account and without changing anything.
 * node scripts/smoke.js https://team.sincommunity.in
 */
const site = (process.argv[2] || 'https://team.sincommunity.in').replace(/\/$/, '');
const get = (path, options) => fetch(site + path, { redirect: 'manual', signal: AbortSignal.timeout(20_000), ...options });
const expect = (condition, message) => { if (!condition) throw new Error(message); };
const PAGES = ['/login', '/requests', '/leave', '/time', '/capacity', '/knowledge', '/goals', '/incidents', '/recognition', '/automation', '/integrations', '/lifecycle', '/clients', '/portal', '/skills', '/expenses', '/insights', '/settings', '/meetings/00000000-0000-4000-8000-000000000000', '/tasks/00000000-0000-4000-8000-000000000000'];
const PRIVATE = ['workspace/settings', 'requests', 'leave', 'time/week', 'capacity', 'knowledge', 'goals', 'incidents', 'recognition', 'automations', 'integrations', 'lifecycle', 'clients', 'portal', 'skills', 'skills/learning', 'expenses', 'insights', 'expenses/settings', 'search?q=test', 'meetings', 'attendance/sessions'];

const checks = {
  'API and database answer': async () => { const res = await get('/api/health'); const body = await res.json(); expect(res.status === 200 && body.database === 'ok', `${res.status} ${JSON.stringify(body)}`); },
  'every page opens': async () => { for (const path of PAGES) { const res = await get(path); expect(res.status === 200 && (await res.text()).includes('id="root"'), `${path} answered ${res.status}`); } },
  'the program of the page loads': async () => {
    const [script] = /\/assets\/[\w.-]+\.js/.exec(await (await get('/login')).text()) || [];
    const res = script && await get(script);
    expect(res?.status === 200 && /javascript/.test(res.headers.get('content-type')), `script ${script} answered ${res?.status}`);
  },
  'private data needs a session': async () => { for (const path of PRIVATE) { const { status } = await get(`/api/v1/${path}`); expect(status === 401, `${path} answered ${status}`); } },
  'background work needs its secret': async () => { const { status } = await get('/api/v1/jobs/run', { method: 'POST' }); expect(status === 401, `answered ${status}`); },
  'security headers are set': async () => { const { headers } = await get('/login'); for (const name of ['content-security-policy', 'strict-transport-security', 'x-content-type-options']) expect(headers.get(name), `${name} is missing`); },
  'the sitemap lists no private page': async () => { const text = await (await get('/sitemap.xml')).text(); expect(text.includes('<urlset') && !PAGES.slice(1).some((path) => text.includes(`${path}<`)), 'a private page is listed'); }
};

let failed = 0;
for (const [name, check] of Object.entries(checks)) {
  try { await check(); console.log(`ok      ${name}`); } catch (err) { failed += 1; console.error(`FAILED  ${name}: ${err.message}`); }
}
process.exit(failed ? 1 : 0);
