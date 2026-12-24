/** Google, GitHub and an MCP server for tests: they answer in memory and remember what they were asked. */
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { setTestTransport } from '../../server/utils/safeFetch.js';

const json = (status, body) => ({ status, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const b64 = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
export const readMail = (raw) => { const text = Buffer.from(raw, 'base64url').toString(); const [head, body] = text.split('\r\n\r\n'); return { head, text: Buffer.from(body, 'base64').toString() }; };
const email = ({ id, from, subject, text, html, at = Date.now(), to = 'me@example.com', file }) => ({
  id, threadId: `t-${id}`, snippet: (text || '').slice(0, 80), internalDate: String(at), labelIds: ['INBOX', 'UNREAD'],
  payload: { mimeType: 'multipart/mixed', headers: [['From', from], ['To', to], ['Subject', subject], ['Message-ID', `<${id}@mail>`]].map(([name, value]) => ({ name, value })), parts: [{ mimeType: html ? 'text/html' : 'text/plain', body: { data: b64(html || text) } }, ...(file ? [{ filename: file, mimeType: 'application/pdf', body: { size: 1234 } }] : [])] }
});

/** Use `world` to change what they have, and `world.calls` to see what they were asked. */
export function useTestServices() {
  const names = { GOOGLE_CLIENT_ID: 'google-id', GOOGLE_CLIENT_SECRET: 'google-secret', GITHUB_APP_CLIENT_ID: 'github-id', GITHUB_APP_CLIENT_SECRET: 'github-secret', AI_KEYS_SECRET: 'a-secret-for-tests-with-enough-letters' };
  const saved = Object.fromEntries(Object.keys(names).map((name) => [name, process.env[name]]));
  Object.assign(process.env, names);
  const world = {
    calls: [], account: 'me@example.com', granted: null, tokens: 0, isRevoked: false, refused: new Set(), emails: [], sent: [], drafts: [], events: new Map(), files: [], runs: [], issues: [], down: false,
    tools: [{ name: 'lookup', title: 'Look up', description: 'Finds a word', inputSchema: { type: 'object', properties: { word: { type: 'string' } }, required: ['word'] } }], toolCalls: [], answer: { content: [{ type: 'text', text: 'found it' }] }
  };
  world.addEmail = (values) => world.emails.push(email(values));
  const tokens = (values) => { world.tokens += 1; return json(200, { access_token: `access-${world.tokens}`, expires_in: 3600, scope: world.granted ?? world.wantedScope, id_token: `x.${b64({ email: world.account })}.y`, ...values }); };

  const google = (method, url, body) => {
    const path = url.pathname;
    if (path.includes('/gmail/')) {
      if (path.endsWith('/messages/send')) { world.sent.push({ ...readMail(body.raw), threadId: body.threadId }); return json(200, { id: `s${world.sent.length}`, threadId: body.threadId || 'new' }); }
      if (path.endsWith('/drafts')) { world.drafts.push(readMail(body.message.raw)); return json(200, { id: `d${world.drafts.length}`, message: { id: 'm' } }); }
      if (path.endsWith('/messages')) return json(200, { messages: world.emails.map(({ id }) => ({ id })) });
      const id = path.split('/').at(-1);
      const found = path.includes('/threads/') ? world.emails.filter(({ threadId }) => threadId === id) : world.emails.filter((one) => one.id === id);
      if (!found.length) return json(404, { error: { message: 'Requested entity was not found.' } });
      return json(200, path.includes('/threads/') ? { id, messages: found } : found[0]);
    }
    if (path.includes('/calendar/')) {
      if (path.endsWith('/calendarList')) return json(200, { items: [{ id: 'me@example.com', summary: 'Me', primary: true, accessRole: 'owner' }] });
      const id = path.split('/events/')[1];
      if (method === 'POST') {
        const event = { ...body, id: body.id || `e${world.events.size + 1}`, status: 'confirmed', htmlLink: 'https://calendar.google.com/x' };
        if (world.events.has(event.id)) return json(409, { error: { message: 'The requested identifier already exists.' } });
        if (body.conferenceData) Object.assign(event, { hangoutLink: `https://meet.google.com/abc-${world.events.size}` });
        world.events.set(event.id, event);
        return json(200, event);
      }
      if (!id) return json(200, { items: [...world.events.values()] });
      if (!world.events.has(id)) return json(404, { error: { message: 'Not Found' } });
      if (method === 'PATCH') { world.events.set(id, { ...world.events.get(id), ...body }); return json(200, world.events.get(id)); }
      if (method === 'DELETE') { world.events.get(id).status = 'cancelled'; return { status: 204, headers: {}, body: '' }; }
      return json(200, world.events.get(id));
    }
    if (path.endsWith('/files')) return json(200, { files: world.files });
    const [, id, isExport] = path.match(/\/files\/([^/]+)(\/export)?/);
    const file = world.files.find((one) => one.id === id);
    if (!file) return json(404, { error: { message: 'File not found' } });
    return isExport || url.searchParams.get('alt') === 'media' ? { status: 200, headers: { 'content-type': 'text/plain' }, body: file.text } : json(200, file);
  };
  const github = (method, url, body) => {
    const path = url.pathname;
    if (path === '/user') return json(200, { login: 'octo' });
    if (path === '/user/repos') return json(200, [{ full_name: 'sinc/app', private: true, html_url: 'https://github.com/sinc/app', pushed_at: '2026-01-01T00:00:00Z' }]);
    if (path.endsWith('/issues') && method === 'POST') { world.issues.push(body); return json(201, { number: world.issues.length, title: body.title, state: 'open', html_url: `https://github.com/sinc/app/issues/${world.issues.length}` }); }
    if (path === '/search/issues') return json(200, { items: world.issues.map(({ title }, index) => ({ number: index + 1, title, state: 'open', created_at: '2026-01-02T00:00:00Z', html_url: `https://github.com/sinc/app/issues/${index + 1}` })) });
    if (path.endsWith('/actions/runs')) return json(200, { workflow_runs: world.runs });
    if (path.endsWith('/commits')) return json(200, [{ sha: 'abcdef1234', commit: { message: 'Fix the ticket page\n\nDetails', author: { name: 'Kim', date: '2026-01-02T00:00:00Z' } }, html_url: 'https://github.com/sinc/app/commit/abcdef1' }]);
    if (path.endsWith('/check-runs')) return json(200, { check_runs: [{ status: 'completed', conclusion: 'success' }] });
    if (path.endsWith('/statuses')) return json(200, [{ state: 'success', environment_url: 'https://example.com' }]);
    if (path.endsWith('/deployments')) return json(200, [{ id: 5, environment: 'Production', sha: 'abcdef1234', created_at: '2026-01-02T00:00:00Z' }]);
    return json(404, { message: 'Not Found' });
  };
  const mcp = (request) => {
    if (request.id === undefined) return { status: 202, headers: {}, body: '' };
    const say = (result) => json(200, { jsonrpc: '2.0', id: request.id, result });
    if (request.method === 'initialize') return say({ protocolVersion: request.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'words', version: '1.2' } });
    if (request.method === 'tools/list') return say({ tools: world.tools });
    if (request.method === 'tools/call') { world.toolCalls.push(request.params); return say(world.answer); }
    return json(200, { jsonrpc: '2.0', id: request.id, error: { code: -32601, message: 'no such method' } });
  };
  function respond(method, url, headers, text) {
    if (world.down) return json(503, { error: { message: 'busy' } });
    if (url.href === 'https://oauth2.googleapis.com/token' || url.href === 'https://github.com/login/oauth/access_token') {
      const form = new URLSearchParams(text);
      world.lastTokenRequest = form;
      if (world.isRevoked) return json(400, { error: 'invalid_grant' });
      return form.get('grant_type') === 'refresh_token' ? tokens({ scope: undefined }) : tokens({ refresh_token: `refresh-${world.tokens + 1}` });
    }
    if (url.href === 'https://oauth2.googleapis.com/revoke' || url.pathname.startsWith('/applications/')) { world.revoked = (world.revoked || 0) + 1; return json(200, {}); }
    if (url.hostname === 'tools.example.com') { world.mcpHeaders = headers; return world.mcpStatus ? json(world.mcpStatus, {}) : mcp(JSON.parse(text)); }
    if (world.refused.has(headers.authorization)) return json(401, { error: { message: 'Invalid Credentials' } });
    const body = text ? JSON.parse(text) : undefined;
    return url.hostname === 'api.github.com' ? github(method, url, body) : google(method, url, body);
  }
  setTestTransport({ request(url, options, answer) {
    const request = new EventEmitter();
    let text = '';
    request.write = (part) => { text += part; };
    request.end = () => queueMicrotask(() => {
      const headers = Object.fromEntries(Object.entries(options.headers).map(([name, value]) => [name.toLowerCase(), value]));
      world.calls.push({ method: options.method, url: url.href, text, headers });
      const { status, headers: answerHeaders, body } = respond(options.method, url, headers, text);
      answer(Object.assign(Readable.from([Buffer.from(body)]), { statusCode: status, headers: answerHeaders }));
    });
    return request;
  } });
  world.close = () => { setTestTransport(); for (const [name, value] of Object.entries(saved)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; } };
  return world;
}
