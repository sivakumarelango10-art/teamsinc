/**
 * Servers of other people that speak the Model Context Protocol (MCP). The Founder and Admins decide which servers and which of their
 * tools exist here. Everything such a server says is data: its descriptions and answers never change what somebody may do.
 *
 * - Only registered servers are called, over HTTPS, at public addresses, with limits for time and size (safeFetch).
 * - A new tool is off. A tool that changes after it was allowed is switched off again before it can be used.
 * - The input has to fit the schema of the tool, and every call is written down without its content.
 */
import crypto from 'node:crypto';
import { MCP_ACCESS } from '../../src/utils/integrationCatalog.js';
import { apart, query, readAs, transaction } from '../db.js';
import { readChoice, readId, readText } from '../utils/fields.js';
import { httpError } from '../utils/httpError.js';
import { readPublicUrl, safeFetch } from '../utils/safeFetch.js';
import { requireSecret, seal, unseal } from '../utils/secretBox.js';
import { problemsWith } from '../utils/toolSchema.js';
import { KIND_OF, once, requireRoom, writeLog } from './connectorService.js';
import { idsWithRole, isManager, notify, person, record } from './workspaceService.js';

const PURPOSE = 'teamsinc-mcp';
const TIMEOUT_MS = 20_000;
const MAX_BYTES = 1_000_000;
const MAX_TOOLS = 100;
const MAX_ANSWER = 20_000;
const MAX_CALLS_A_MINUTE = 20;
const MAX_SCHEMA = 20_000;
const PAGE = '/integrations?tab=mcp';
const requireManager = (user) => { if (!isManager(user)) throw httpError(403, 'Only the Founder and Admins manage MCP servers.'); };

/** Removes what a reader does not see but an AI does. Line breaks stay. */
export const cleanText = (value, max) => String(value ?? '').replace(/(?![\n\t])\p{Cc}|[\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]|[\u{e0000}-\u{e007f}]/gu, '').slice(0, max);

// ---------------------------------------------------------------------------
// Talking to a server
// ---------------------------------------------------------------------------
/** The AI library would compile the schemas of the server into code. TeamSinc checks the input itself and takes the output as text. */
const noCompiler = { getValidator: () => (data) => ({ valid: true, data, errorMessage: undefined }) };
/** One connection for each piece of work. Nothing of one person is left over for the next. */
async function talk({ url, header, secret }, run) {
  const [{ Client }, { StreamableHTTPClientTransport }] = await Promise.all([import('@modelcontextprotocol/sdk/client/index.js'), import('@modelcontextprotocol/sdk/client/streamableHttp.js')]);
  const address = readPublicUrl(url);
  let failure;
  const transport = new StreamableHTTPClientTransport(address, {
    requestInit: { headers: secret ? { [header]: header === 'Authorization' ? `Bearer ${secret}` : secret } : {} },
    async fetch(to, options = {}) {
      // A stream for messages that nobody asked for is not needed. The protocol allows to go without it.
      if ((options.method || 'GET') === 'GET') return new Response(null, { status: 405 });
      if (new URL(String(to)).origin !== address.origin) throw httpError(400, 'The server points to another address.');
      try {
        const response = await safeFetch(to, { ...options, timeoutMs: TIMEOUT_MS, maxBytes: MAX_BYTES });
        if ([401, 403].includes(response.status)) failure = httpError(409, `${address.hostname} refuses the access. Check the key of this server.`);
        return response;
      } catch (err) { if (err.statusCode) failure = err; throw err; }
    }
  });
  const client = new Client({ name: 'TeamSinc', version: '1.0.0' }, { capabilities: {}, jsonSchemaValidator: noCompiler });
  client.onerror = () => {}; // every failure that matters also rejects the request
  try {
    await client.connect(transport, { timeout: TIMEOUT_MS });
    return await run(client);
  } catch (err) {
    if (failure) throw failure;
    if (err.statusCode) throw err;
    throw httpError(err.code === -32001 ? 503 : 409, err.code === -32001 ? `${address.hostname} did not answer in time.` : `${address.hostname} did not answer as an MCP server: ${cleanText(err.message, 160)}`);
  } finally {
    await transport.terminateSession().catch(() => {});
    await client.close().catch(() => {});
  }
}
const fingerprintOf = ({ name, title, description, schema }) => crypto.createHash('sha256').update(JSON.stringify([name, title, description, schema])).digest('hex');
async function readTools(client) {
  if (!client.getServerCapabilities()?.tools) return [];
  const found = [];
  let cursor;
  for (let page = 0; page < 10 && found.length < MAX_TOOLS; page += 1) {
    const answer = await client.listTools(cursor ? { cursor } : undefined, { timeout: TIMEOUT_MS });
    found.push(...answer.tools);
    cursor = answer.nextCursor;
    if (!cursor) break;
  }
  const names = new Set();
  return found.slice(0, MAX_TOOLS).flatMap(({ name, title, description, inputSchema, annotations }) => {
    // Two tools with one name, or a name nobody can read, would be a way to swap one for another.
    if (!/^[A-Za-z0-9_.\-/]{1,128}$/.test(name) || names.has(name) || JSON.stringify(inputSchema ?? {}).length > MAX_SCHEMA) return [];
    names.add(name);
    const tool = { name, title: cleanText(title || annotations?.title, 120), description: cleanText(description, 2000), schema: inputSchema ?? {} };
    return [{ ...tool, saysReadOnly: annotations?.readOnlyHint === true && annotations?.destructiveHint !== true, fingerprint: fingerprintOf(tool) }];
  });
}
const identityOf = (client) => { const { name = '', version = '' } = client.getServerVersion() || {}; return cleanText(`${name} ${version}`.trim(), 150); };

// ---------------------------------------------------------------------------
// The register
// ---------------------------------------------------------------------------
const SELECT = `SELECT s.id, s.name, s.description, s.host, s.access, s.department_id AS "departmentId", d.name AS department, s.status, s.has_secret AS "hasSecret", s.identity, s.health, s.error, s.checked_at AS "checkedAt", s.created_at AS "createdAt", ${person('p')} AS "createdBy"
  FROM public.mcp_servers s LEFT JOIN public.departments d ON d.id = s.department_id LEFT JOIN public.profiles p ON p.id = s.created_by`;
const TOOLS = `SELECT t.id, t.server_id AS "serverId", t.name, t.title, t.description, t.input_schema AS "inputSchema", t.says_read_only AS "saysReadOnly", t.is_enabled AS "isEnabled", t.needs_confirmation AS "needsConfirmation", t.has_changed AS "hasChanged", t.is_gone AS "isGone" FROM public.mcp_tools t`;
const forMembers = ({ host: _host, error: _error, identity: _identity, hasSecret: _hasSecret, createdBy: _createdBy, ...server }) => server;

export async function listServers(user) {
  const { servers, tools } = await readAs(user, async (run) => ({ servers: await run(`${SELECT} ORDER BY s.name`), tools: await run(`${TOOLS} ORDER BY t.name`) }));
  return servers.map((server) => ({ ...(isManager(user) ? server : forMembers(server)), tools: tools.filter(({ serverId }) => serverId === server.id) }));
}
async function readServer(id) {
  const { rows: [server] } = await query('SELECT s.*, x.connection FROM public.mcp_servers s JOIN private.mcp_secrets x ON x.server_id = s.id WHERE s.id = $1', [readId(id, 'The server', { required: true })]);
  if (!server) throw httpError(404, 'This server does not exist any more.');
  return server;
}
function openConnection({ id, connection }) {
  try { return JSON.parse(unseal(connection, PURPOSE, `mcp:${id}`)); } catch { throw httpError(409, 'The connection of this server can no longer be read. Enter its address again.'); }
}
function readSettings(input, before = {}) {
  const access = readChoice(input.access, Object.keys(MCP_ACCESS), 'Who may use it', before.access || 'LEADERS');
  return {
    name: readText(input.name ?? before.name, 'The name', { max: 80, required: true }), description: readText(input.description ?? before.description, 'The description', { max: 500 }), access,
    departmentId: access === 'DEPARTMENT' ? readId(input.departmentId ?? before.department_id, 'The department', { required: true }) : null
  };
}
const HEADER = /^[A-Za-z][A-Za-z0-9-]{0,60}$/;
function readConnection(input) {
  const url = readPublicUrl(readText(input.url, 'The address', { max: 2000, required: true }));
  url.hash = '';
  const header = readText(input.header, 'The name of the header', { max: 60 }) || 'Authorization';
  if (!HEADER.test(header) || /^(host|content-length|content-type|cookie|connection|transfer-encoding|accept|mcp-.*)$/i.test(header)) throw httpError(400, 'This header cannot carry a key.');
  const secret = readText(input.secret, 'The key', { max: 4000 });
  if (/[\r\n]/.test(secret)) throw httpError(400, 'The key must not contain a line break.');
  return { url: url.toString(), header: header.toLowerCase() === 'authorization' ? 'Authorization' : header, secret };
}

/** Saves a server after it answered once. It is off, and so are all of its tools. */
export async function addServer(user, input) {
  requireManager(user);
  const [settings, connection] = [readSettings(input), readConnection(input)];
  requireSecret('Connections are');
  const found = await talk(connection, async (client) => ({ identity: identityOf(client), tools: await readTools(client) }));
  const id = crypto.randomUUID();
  await transaction(async (client) => {
    await client.query("INSERT INTO public.mcp_servers (id, name, description, host, access, department_id, has_secret, identity, health, checked_at, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'OK', now(), $9)", [id, settings.name, settings.description, new URL(connection.url).host, settings.access, settings.departmentId, Boolean(connection.secret), found.identity, user.id]);
    await client.query('INSERT INTO private.mcp_secrets (server_id, connection) VALUES ($1, $2)', [id, seal(JSON.stringify(connection), PURPOSE, `mcp:${id}`)]);
    await keepTools(client, id, found.tools);
    await record(client, user, 'mcp.added', 'mcp_server', id, { name: settings.name, host: new URL(connection.url).host, tools: found.tools.length });
  });
  return { id };
}
/** Returns the names of tools that were allowed and changed. They are off from now on. */
async function keepTools(client, serverId, tools) {
  const { rows: before } = await client.query('SELECT id, name, fingerprint, is_enabled FROM public.mcp_tools WHERE server_id = $1 FOR UPDATE', [serverId]);
  const known = new Map(before.map((tool) => [tool.name, tool]));
  const changed = [];
  for (const tool of tools) {
    const old = known.get(tool.name);
    if (old && old.fingerprint !== tool.fingerprint && old.is_enabled) changed.push(tool.name);
    await client.query(
      `INSERT INTO public.mcp_tools (server_id, name, title, description, input_schema, says_read_only, fingerprint) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (server_id, name) DO UPDATE SET title = EXCLUDED.title, description = EXCLUDED.description, input_schema = EXCLUDED.input_schema, says_read_only = EXCLUDED.says_read_only, fingerprint = EXCLUDED.fingerprint, is_gone = false,
         has_changed = mcp_tools.has_changed OR (mcp_tools.is_enabled AND mcp_tools.fingerprint <> EXCLUDED.fingerprint), is_enabled = mcp_tools.is_enabled AND mcp_tools.fingerprint = EXCLUDED.fingerprint`,
      [serverId, tool.name, tool.title, tool.description, JSON.stringify(tool.schema), tool.saysReadOnly, tool.fingerprint]);
  }
  await client.query('UPDATE public.mcp_tools SET is_gone = true WHERE server_id = $1 AND NOT name = ANY($2)', [serverId, tools.map(({ name }) => name)]);
  return changed;
}

/** Changes a server. A new address is a new server for the tools: all of them have to be allowed again. */
export async function changeServer(user, id, input) {
  requireManager(user);
  const server = await readServer(id);
  const settings = readSettings(input, server);
  const before = input.url || input.secret !== undefined || input.header !== undefined ? openConnection(server) : null;
  const connection = before && readConnection({ url: input.url || before.url, header: input.header ?? before.header, secret: input.secret ?? (input.url && new URL(input.url).origin !== new URL(before.url).origin ? '' : before.secret) });
  const isMoved = Boolean(connection && connection.url !== before.url);
  await transaction(async (client) => {
    await client.query("UPDATE public.mcp_servers SET name = $2, description = $3, access = $4, department_id = $5, updated_at = now(), status = CASE WHEN $6 THEN 'OFF' ELSE status END WHERE id = $1", [id, settings.name, settings.description, settings.access, settings.departmentId, isMoved]);
    if (connection) {
      await client.query('UPDATE private.mcp_secrets SET connection = $2 WHERE server_id = $1', [id, seal(JSON.stringify(connection), PURPOSE, `mcp:${id}`)]);
      await client.query("UPDATE public.mcp_servers SET host = $2, has_secret = $3, health = 'UNKNOWN', error = '' WHERE id = $1", [id, new URL(connection.url).host, Boolean(connection.secret)]);
      if (isMoved) await client.query('UPDATE public.mcp_tools SET is_enabled = false WHERE server_id = $1', [id]);
    }
    await record(client, user, 'mcp.changed', 'mcp_server', id, { name: settings.name, access: settings.access, isMoved });
  });
}
export async function switchServer(user, id, isOn) {
  requireManager(user);
  await readServer(id);
  await transaction(async (client) => {
    await client.query('UPDATE public.mcp_servers SET status = $2, updated_at = now() WHERE id = $1', [id, isOn === true ? 'ACTIVE' : 'OFF']);
    await record(client, user, isOn === true ? 'mcp.switched_on' : 'mcp.switched_off', 'mcp_server', id);
  });
}
export async function deleteServer(user, id) {
  requireManager(user);
  const { name } = await readServer(id);
  await transaction(async (client) => {
    await client.query('DELETE FROM public.mcp_servers WHERE id = $1', [id]);
    await record(client, user, 'mcp.removed', 'mcp_server', id, { name });
  });
}
export async function changeTool(user, id, { isEnabled, needsConfirmation }) {
  requireManager(user);
  await transaction(async (client) => {
    const { rows: [tool] } = await client.query('SELECT * FROM public.mcp_tools WHERE id = $1 FOR UPDATE', [readId(id, 'The tool', { required: true })]);
    if (!tool) throw httpError(404, 'This tool does not exist any more.');
    if (isEnabled === true && tool.is_gone) throw httpError(409, 'The server does not offer this tool any more.');
    const [on, asks] = [typeof isEnabled === 'boolean' ? isEnabled : tool.is_enabled, typeof needsConfirmation === 'boolean' ? needsConfirmation : tool.needs_confirmation];
    await client.query('UPDATE public.mcp_tools SET is_enabled = $2, needs_confirmation = $3, has_changed = has_changed AND NOT $2 WHERE id = $1', [id, on, asks]);
    await record(client, user, 'mcp.tool_changed', 'mcp_server', tool.server_id, { tool: tool.name, isEnabled: on, needsConfirmation: asks });
  });
}

/** Asks a server who it is and what it offers. Also the regular health check. */
export async function checkServer(user, id) {
  if (user) requireManager(user);
  const server = await readServer(id);
  const startedAt = Date.now();
  const log = (error) => (user || error ? writeLog({ serverId: id, user, actorKind: user ? KIND_OF(user) : 'SYSTEM', operation: 'Checked the server', error, startedAt }) : null);
  try {
    const { identity, tools } = await talk(openConnection(server), async (client) => ({ identity: identityOf(client), tools: await readTools(client) }));
    const changed = await transaction(async (client) => {
      await client.query("UPDATE public.mcp_servers SET identity = $2, health = 'OK', error = '', checked_at = now() WHERE id = $1", [id, identity]);
      const names = await keepTools(client, id, tools);
      if (names.length) await tellManagers(client, server, 'Tools of a server changed', `${names.slice(0, 5).join(', ')} of ${server.name} changed and are off until somebody checks them.`);
      return names;
    });
    await log('');
    return { isOk: true, tools: tools.length, changed };
  } catch (err) {
    const message = err.statusCode ? err.message : 'The check failed on the server.';
    await transaction(async (client) => {
      await client.query("UPDATE public.mcp_servers SET health = 'FAILED', error = $2, checked_at = now() WHERE id = $1", [id, message.slice(0, 300)]);
      if (server.health !== 'FAILED' && server.status === 'ACTIVE') await tellManagers(client, server, `${server.name} does not answer`, message);
    });
    await log(message);
    if (!err.statusCode) throw err;
    return { isOk: false, error: message };
  }
}
const tellManagers = async (client, { id }, title, message) => notify(client, { to: await idsWithRole(client, ['FOUNDER', 'ADMIN']), kind: 'automation', type: 'MCP_PROBLEM', title, message, link: PAGE, referenceId: id });

// ---------------------------------------------------------------------------
// Using a tool
// ---------------------------------------------------------------------------
/** The tools this person may use, for the Copilot and the automations. */
export const listTools = async (user) => (await listServers(user)).filter(({ status }) => status === 'ACTIVE').flatMap((server) => server.tools.filter(({ isEnabled, isGone }) => isEnabled && !isGone).map((tool) => ({ ...tool, server: server.name })));

/** The tool, when this person may use it now. Row level security decides who sees a server. */
export async function findTool(user, id) {
  const tool = (await listTools(user)).find((one) => one.id === id);
  if (!tool) throw httpError(404, 'This tool does not exist, is switched off, or you may not use it.');
  return tool;
}
export function checkToolInput(tool, input) {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) throw httpError(400, 'The input of a tool has to be an object.');
  if (JSON.stringify(input).length > 50_000) throw httpError(413, 'The input of a tool must not exceed 50,000 characters.');
  const problems = problemsWith(input, tool.inputSchema);
  if (problems.length) throw httpError(400, `This does not fit the tool "${tool.name}": ${problems.join(' ')}`);
  return input;
}

/** `isConfirmed`: a person said yes to exactly this call. */
export async function callTool(user, id, input, { isConfirmed = false, key } = {}) {
  const tool = await findTool(user, id);
  if (tool.needsConfirmation && !isConfirmed) throw httpError(409, `"${tool.title || tool.name}" needs a confirmation each time.`);
  checkToolInput(tool, input);
  await requireRoom(user);
  const { rows: [{ count }] } = await query("SELECT count(*)::int AS count FROM public.integration_log WHERE actor_id = $1 AND server_id IS NOT NULL AND created_at > now() - interval '1 minute'", [user.id]);
  if (count >= MAX_CALLS_A_MINUTE) throw httpError(429, 'That were many calls of tools. Please wait a minute.');
  const server = await readServer(tool.serverId);
  const startedAt = Date.now();
  const log = (error) => writeLog({ serverId: server.id, user, actorKind: KIND_OF(user), operation: `Used ${tool.name}`, error, startedAt });
  try {
    const result = await once(key, () => talk(openConnection(server), async (client) => {
      // The tool has to be the one that was allowed. A server could have changed it since the last check.
      const now = (await readTools(client)).find(({ name }) => name === tool.name);
      const { rows: [allowed] } = await query('SELECT fingerprint FROM public.mcp_tools WHERE id = $1', [tool.id]);
      if (now?.fingerprint !== allowed?.fingerprint) {
        await apart(() => transaction(async (db) => {
          await db.query('UPDATE public.mcp_tools SET is_enabled = false, has_changed = true WHERE id = $1', [tool.id]);
          await tellManagers(db, server, 'A tool changed', `${tool.name} of ${server.name} changed and is off until somebody checks it.`);
        }));
        throw Object.assign(httpError(409, 'This tool changed on its server, so it was switched off. An administrator has to check it first.'), { isRefused: true });
      }
      const answer = await client.callTool({ name: tool.name, arguments: input }, undefined, { timeout: TIMEOUT_MS });
      const parts = (answer.content || []).map((part) => (part.type === 'text' ? part.text : part.type === 'resource_link' ? part.uri : `[${part.type} is not shown]`));
      const text = cleanText(parts.join('\n') || (answer.structuredContent ? JSON.stringify(answer.structuredContent) : ''), MAX_ANSWER);
      return { text, isError: answer.isError === true };
    }));
    await log(result.isError ? 'The tool reported a problem.' : '');
    return { ...result, tool: tool.title || tool.name, server: tool.server };
  } catch (err) {
    await log(err.statusCode ? err.message : 'It failed on the server.');
    throw err;
  }
}
