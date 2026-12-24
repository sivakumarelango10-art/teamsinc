/**
 * The one way from TeamSinc to Gmail, Google Calendar, Google Drive and GitHub. The pages, the Copilot, the automations and the
 * background work all call `operate`. It finds a connection this person may use, opens the access, runs the operation
 * and writes down that it happened. The access itself never leaves the server.
 */
import { SERVICES } from '../../src/utils/integrationCatalog.js';
import { apart, query, readAs, transaction } from '../db.js';
import { readChoice, readId, readList } from '../utils/fields.js';
import { httpError } from '../utils/httpError.js';
import { canKeepSecrets, requireSecret, seal, unseal } from '../utils/secretBox.js';
import { calendar, drive, gmail } from './connectors/google.js';
import { github } from './connectors/github.js';
import { familyName, hashOf, isLost, isSameFamily, isSetUp, openApi, PROVIDERS, randomText, refresh, returnAddress, revoke, settingsOf, signInAddress, tradeCode } from './connectors/oauth.js';
import { isManager, notify, person, record } from './workspaceService.js';

const OPERATIONS = { gmail, calendar, drive, github };
const PURPOSE = 'teamsinc-integrations';
const MAX_A_MINUTE = 60;
const PAGE = '/integrations';
const readProvider = (value) => { if (typeof value !== 'string' || !Object.hasOwn(SERVICES, value)) throw httpError(404, 'This service is not supported.'); return value; };

// ---------------------------------------------------------------------------
// What a person has
// ---------------------------------------------------------------------------
const SELECT = `SELECT i.id, i.provider, i.scope, i.account, i.rights, i.shared_rights AS "sharedRights", i.status, i.error, i.settings, i.last_used_at AS "lastUsedAt", i.last_synced_at AS "lastSyncedAt", i.created_at AS "createdAt",
  i.owner_id AS "ownerId", i.department_id AS "departmentId", ${person('p')} AS owner, p.is_active AS "ownerIsActive", (SELECT d.name FROM public.departments d WHERE d.id = i.department_id) AS department
  FROM public.integrations i LEFT JOIN public.profiles p ON p.id = i.owner_id`;
const NEAREST = "CASE i.scope WHEN 'PERSONAL' THEN 1 WHEN 'DEPARTMENT' THEN 2 ELSE 3 END, i.created_at";
const managesDepartment = async (user, departmentId) => (await query('SELECT 1 FROM public.departments WHERE id = $1 AND manager_id = $2', [departmentId, user.id])).rows.length > 0;
const mayManage = async (user, row) => row.ownerId === user.id || (row.scope !== 'PERSONAL' && isManager(user)) || (row.scope === 'DEPARTMENT' && managesDepartment(user, row.departmentId));
const rightsOf = (user, row) => (row.ownerId === user.id ? row.rights : row.sharedRights);

/** Everything the page shows. What a shared connection is for, but not the settings of somebody else. */
export async function listConnections(user) {
  const rows = await readAs(user, (run) => run(`${SELECT} ORDER BY ${NEAREST}`));
  return Promise.all(rows.map(async ({ ownerIsActive, ownerId, settings, ...row }) => ({
    ...row, isMine: ownerId === user.id, myRights: rightsOf(user, { ...row, ownerId }), canManage: await mayManage(user, { ...row, ownerId }), settings: ownerId === user.id ? settings : {}, isPaused: !ownerIsActive
  })));
}
export const listSetup = async (user) => ({ canShare: isManager(user) || (await query('SELECT 1 FROM public.departments WHERE manager_id = $1 LIMIT 1', [user.id])).rows.length > 0, canKeepSecrets: canKeepSecrets(), returnAddress: returnAddress(), providers: Object.fromEntries(Object.keys(SERVICES).map((key) => [key, { isSetUp: isSetUp(key) && canKeepSecrets(), needs: settingsOf(key) }])) });

async function readConnection(user, id) {
  const [row] = await readAs(user, (run) => run(`${SELECT} WHERE i.id = $1`, [readId(id, 'The connection', { required: true })]));
  if (!row) throw httpError(404, 'This connection does not exist any more.');
  return row;
}

/** The connection an operation uses: the own one first, then the one of a department, then the one of the workspace. */
export async function findConnection(user, provider, right, { integrationId, alsoNeeds, orRight } = {}) {
  const rows = await readAs(user, (run) => run(`${SELECT} WHERE i.provider = $1 AND ($2::uuid IS NULL OR i.id = $2) ORDER BY ${NEAREST}`, [readProvider(provider), readId(integrationId, 'The connection')]));
  const has = (row, wanted) => rightsOf(user, row).includes(wanted);
  const usable = rows.filter((row) => row.ownerIsActive && (has(row, right) || (orRight && has(row, orRight))) && (!alsoNeeds || has(row, alsoNeeds)));
  const found = usable.find(({ status }) => status === 'ACTIVE');
  if (found) return found;
  const { name, rights } = SERVICES[provider];
  if (usable.length) throw httpError(409, `${name} has to be connected again on the page Integrations.`);
  throw httpError(409, rows.length ? `The connection with ${name} does not allow this: ${rights[alsoNeeds && !rows.some((row) => has(row, alsoNeeds)) ? alsoNeeds : right][0].toLowerCase()}. Change it on the page Integrations.` : `${name} is not connected. Connect it on the page Integrations first.`);
}

// ---------------------------------------------------------------------------
// Signing in
// ---------------------------------------------------------------------------
async function readWish(user, input) {
  const provider = readProvider(input.provider);
  const { name, rights: offered } = SERVICES[provider];
  const readRights = (value, what) => { const list = [...new Set(readList(value, what, { max: 5 }))]; if (list.some((right) => typeof right !== 'string' || !Object.hasOwn(offered, right))) throw httpError(400, `${what} are not valid.`); return list; };
  const rights = readRights(input.rights, 'The rights');
  if (!rights.length) throw httpError(400, `Choose what TeamSinc may do in ${name}.`);
  const scope = readChoice(input.scope || undefined, ['PERSONAL', 'DEPARTMENT', 'WORKSPACE'], 'The kind of connection', 'PERSONAL');
  const departmentId = scope === 'DEPARTMENT' ? readId(input.departmentId, 'The department', { required: true }) : null;
  const sharedRights = scope === 'PERSONAL' ? [] : readRights(input.sharedRights, 'The rights of the others');
  if (sharedRights.some((right) => !rights.includes(right))) throw httpError(400, 'Others cannot get more rights than the connection has.');
  if (scope === 'WORKSPACE' && !isManager(user)) throw httpError(403, 'Only the Founder and Admins connect a service for everybody.');
  if (scope === 'DEPARTMENT' && !isManager(user) && !await managesDepartment(user, departmentId)) throw httpError(403, 'Only the manager of a department connects a service for it.');
  return { provider, scope, departmentId, rights, sharedRights };
}

/** Gives the address of the sign-in page. The state in it belongs to this person, works once and for ten minutes. */
export async function startSignIn(user, input) {
  const wish = await readWish(user, input);
  requireSecret('Connections are');
  if (!isSetUp(wish.provider)) throw httpError(503, `${familyName(wish.provider)} is not set up on the server yet. An administrator has to add ${settingsOf(wish.provider).join(' and ')}.`);
  const [state, verifier] = [randomText(), randomText()];
  await transaction(async (client) => {
    await client.query('DELETE FROM private.oauth_states WHERE expires_at < now() OR (profile_id = $1 AND state_hash NOT IN (SELECT state_hash FROM private.oauth_states WHERE profile_id = $1 ORDER BY expires_at DESC LIMIT 4))', [user.id]);
    await client.query('INSERT INTO private.oauth_states (state_hash, profile_id, wanted, verifier) VALUES ($1, $2, $3, $4)', [hashOf(state), user.id, JSON.stringify(wish), seal(verifier, PURPOSE, `state:${hashOf(state)}`)]);
  });
  return { url: signInAddress(wish.provider, { state, verifier, rights: wish.rights }) };
}

const placeOf = ({ scope, departmentId }, user) => (scope === 'PERSONAL' ? ['i.scope = $2 AND i.owner_id = $3', [user.id]] : scope === 'DEPARTMENT' ? ['i.scope = $2 AND i.department_id = $3', [departmentId]] : ['i.scope = $2', []]);

/** The way back. Only the person who started the sign-in can finish it, so nobody can slip their own account to somebody else. */
export async function finishSignIn(user, { state, code, error }) {
  const hash = hashOf(typeof state === 'string' ? state : '');
  const { rows: [started] } = await query('DELETE FROM private.oauth_states WHERE state_hash = $1 AND profile_id = $2 AND expires_at > now() RETURNING wanted, verifier', [hash, user.id]);
  if (!started) throw httpError(400, 'This sign-in has expired or was used already. Start it again on the page Integrations.');
  if (error) throw httpError(409, error === 'access_denied' ? 'You did not allow the connection, so nothing was connected.' : 'The service did not complete the sign-in. Please try again.');
  if (typeof code !== 'string' || !code || code.length > 2000) throw httpError(400, 'The service sent no code. Please try again.');
  // Rights may have changed in the ten minutes since.
  const wish = await readWish(user, started.wanted);
  const { provider } = wish;
  const { name } = SERVICES[provider];
  const { tokens, expiresAt, answer, account: findAccount, grants } = await tradeCode(provider, code, unseal(started.verifier, PURPOSE, `state:${hash}`));
  // People can untick single rights at Google.
  const rights = wish.rights.filter(grants);
  if (!rights.length) { await revoke(provider, tokens).catch(() => {}); throw httpError(409, `${name} was not connected, because no right was given. Tick the boxes on the page of ${familyName(provider)}.`); }
  const account = String(await findAccount(openApi(provider, async () => tokens.access), answer)).slice(0, 200);

  const id = await transaction(async (client) => {
    const [where, values] = placeOf(wish, user);
    const { rows: [current] } = await client.query(`SELECT i.id, i.account FROM public.integrations i WHERE i.provider = $1 AND ${where} FOR UPDATE`, [provider, wish.scope, ...values]);
    const saved = [user.id, account, rights, wish.sharedRights.filter((right) => rights.includes(right))];
    const { rows: [{ id: savedId }] } = current
      ? await client.query("UPDATE public.integrations SET owner_id = $2, account = $3, rights = $4, shared_rights = $5, status = 'ACTIVE', error = '', updated_at = now() WHERE id = $1 RETURNING id", [current.id, ...saved])
      : await client.query('INSERT INTO public.integrations (owner_id, account, rights, shared_rights, provider, scope, department_id) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id', [...saved, provider, wish.scope, wish.departmentId]);
    // The events of another account are not in this calendar.
    if (current && current.account !== account) await client.query('DELETE FROM private.calendar_links WHERE integration_id = $1', [savedId]);
    await keepTokens(client, savedId, tokens, expiresAt);
    await record(client, user, 'integration.connected', 'integration', savedId, { provider, scope: wish.scope, rights });
    return savedId;
  });
  return { id, provider, name, missing: wish.rights.filter((right) => !rights.includes(right)).map((right) => SERVICES[provider].rights[right][0]) };
}
const keepTokens = (client, id, tokens, expiresAt) => client.query(
  'INSERT INTO private.integration_secrets (integration_id, tokens, expires_at) VALUES ($1, $2, $3) ON CONFLICT (integration_id) DO UPDATE SET tokens = EXCLUDED.tokens, expires_at = EXCLUDED.expires_at', [id, seal(JSON.stringify(tokens), PURPOSE, `integration:${id}`), expiresAt]);
const openTokens = (id, stored) => JSON.parse(unseal(stored, PURPOSE, `integration:${id}`));

/** Removes the access here, and at the service when nothing else of TeamSinc uses the same account there. */
export async function disconnect(user, id) {
  const row = await readConnection(user, id);
  if (!await mayManage(user, row)) throw httpError(403, 'Only who connected this service, or an administrator, can disconnect it.');
  return removeConnection(user, row);
}
/** Also for somebody who leaves, see the offboarding. */
export async function removeConnection(user, { id, provider, account, scope }) {
  const { rows: [secret] } = await query('SELECT tokens FROM private.integration_secrets WHERE integration_id = $1', [id]);
  const { rows: others } = await query('SELECT provider FROM public.integrations WHERE id <> $1 AND account = $2', [id, account]);
  await transaction(async (client) => {
    await client.query('DELETE FROM public.integrations WHERE id = $1', [id]);
    await record(client, user, 'integration.disconnected', 'integration', id, { provider, scope });
  });
  if (!secret) return { isRevoked: false };
  // Google withdraws everything of an account at once, which would also end its other connections.
  if (others.some((other) => isSameFamily(other.provider, provider))) return { isRevoked: false, reason: 'shared' };
  try { return { isRevoked: await revoke(provider, openTokens(id, secret.tokens)) }; } catch (err) { console.error('[Integrations] The access could not be withdrawn:', err.message); return { isRevoked: false, reason: 'failed' }; }
}

/** Settings of a connection: what the background work does with it, and what others may do through it. */
export async function saveSettings(user, id, input) {
  const row = await readConnection(user, id);
  if (!await mayManage(user, row)) throw httpError(403, 'Only who connected this service, or an administrator, can change it.');
  const settings = { ...row.settings };
  if (row.provider === 'calendar' && input.syncMeetings !== undefined) {
    if (input.syncMeetings && !row.rights.includes('write')) throw httpError(409, 'The connection may not change events. Connect it again with this right.');
    settings.syncMeetings = input.syncMeetings === true;
  }
  if (row.provider === 'github' && input.watchRepositories !== undefined) {
    const { list, isValid } = readRepositories(input.watchRepositories);
    if (!isValid) throw httpError(400, 'Choose repositories in the form owner/name.');
    settings.watchRepositories = list;
    settings.watchSince = new Date().toISOString();
  }
  // The settings make the background work read with the access of the owner, so only they decide.
  if (row.ownerId !== user.id && (input.syncMeetings !== undefined || input.watchRepositories !== undefined)) throw httpError(403, 'Only who connected this service can change this.');
  const sharedRights = input.sharedRights === undefined ? row.sharedRights : [...new Set(readList(input.sharedRights, 'The rights of the others', { max: 5 }))];
  if (sharedRights.some((right) => !row.rights.includes(right)) || (row.scope === 'PERSONAL' && sharedRights.length)) throw httpError(400, 'Others cannot get this right.');
  await transaction(async (client) => {
    await client.query('UPDATE public.integrations SET settings = $2, shared_rights = $3, updated_at = now() WHERE id = $1', [row.id, JSON.stringify(settings), sharedRights]);
    await record(client, user, 'integration.changed', 'integration', row.id, { provider: row.provider, sharedRights, ...(settings.syncMeetings !== undefined && { syncMeetings: settings.syncMeetings }) });
  });
}
const readRepositories = (value) => { const list = [...new Set(readList(value, 'The repositories', { max: 10 }))]; return { list, isValid: list.every((one) => typeof one === 'string' && /^[\w-]+\/[\w.-]+$/.test(one)) }; };

// ---------------------------------------------------------------------------
// Using a connection
// ---------------------------------------------------------------------------
/** A new access is fetched by one server at a time: GitHub makes the old one invalid at once. Kept even when the caller fails. */
const getToken = (id, provider) => { let last; return async (isRefused) => {
  last = await apart(() => transaction(async (client) => {
    const { rows: [secret] } = await client.query('SELECT tokens, expires_at FROM private.integration_secrets WHERE integration_id = $1 FOR UPDATE', [id]);
    if (!secret) throw httpError(409, `${SERVICES[provider].name} is not connected any more.`);
    let tokens;
    try { tokens = openTokens(id, secret.tokens); } catch { throw Object.assign(httpError(409, `The connection with ${SERVICES[provider].name} can no longer be read. Connect it again on the page Integrations.`), { code: 'ACCESS_LOST' }); }
    const isOld = secret.expires_at && new Date(secret.expires_at).getTime() < Date.now() + 60_000;
    // After a refusal somebody else may already have fetched a new one.
    if (!isOld && !(isRefused && tokens.access === last)) return tokens.access;
    const fresh = await refresh(provider, tokens);
    await keepTokens(client, id, fresh.tokens, fresh.expiresAt);
    return fresh.tokens.access;
  }));
  return last;
}; };

const writeLog = ({ integrationId = null, serverId = null, user, actorKind, operation, error = '', startedAt }) => apart(() => query(
  'INSERT INTO public.integration_log (integration_id, server_id, actor_id, actor_kind, operation, is_ok, error, duration_ms) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
  [integrationId, serverId, user?.id || null, actorKind, operation, !error, error.slice(0, 300), Date.now() - startedAt]));
export async function requireRoom(user) {
  const { rows: [{ count }] } = await query("SELECT count(*)::int AS count FROM public.integration_log WHERE actor_id = $1 AND actor_kind <> 'SYSTEM' AND created_at > now() - interval '1 minute'", [user.id]);
  if (count >= MAX_A_MINUTE) throw httpError(429, 'That were many requests to other services. Please wait a minute.');
}
export const KIND_OF = (user) => user.actorKind || 'PERSON';

/** Runs something outside exactly once for a key. When it is not known whether it happened, it is not tried again. */
export async function once(key, run) {
  if (!key) return run();
  const { rows: [claimed] } = await apart(() => query('INSERT INTO private.external_calls (key) VALUES ($1) ON CONFLICT DO NOTHING RETURNING key', [key]));
  if (!claimed) {
    const { rows: [before] } = await apart(() => query('SELECT result FROM private.external_calls WHERE key = $1', [key]));
    if (before?.result) return before.result;
    throw httpError(409, 'The server stopped while this was sent, so it is not known whether it arrived. Please check there. It is not sent a second time.');
  }
  try {
    const result = await run();
    await apart(() => query('UPDATE private.external_calls SET result = $2 WHERE key = $1', [key, JSON.stringify(result ?? {})]));
    return result;
  } catch (err) {
    // A clear refusal means that nothing happened. After a lost connection nobody knows.
    if (err.isRefused || err.statusCode === 400 || isLost(err)) await apart(() => query('DELETE FROM private.external_calls WHERE key = $1', [key]));
    throw err;
  }
}

/**
 * Runs one operation, for example operate(user, 'gmail', 'search', { query }). `integrationId` chooses a connection, `key` makes
 * sure that something outside happens only once, `isQuiet` is for the background work, which writes one line for many calls.
 */
export async function operate(user, provider, name, input = {}, { integrationId, key, isQuiet = false } = {}) {
  const operation = Object.hasOwn(OPERATIONS[readProvider(provider)], name) && OPERATIONS[provider][name];
  if (!operation) throw httpError(404, 'This operation does not exist.');
  const connection = await findConnection(user, provider, operation.right, { integrationId, ...operation });
  if (!isQuiet) await requireRoom(user);
  const startedAt = Date.now();
  const log = (error) => (isQuiet && !error ? null : writeLog({ integrationId: connection.id, user, actorKind: KIND_OF(user), operation: operation.label, error, startedAt }));
  try {
    const result = await once(operation.isOutside && key, () => operation.run({ api: openApi(provider, getToken(connection.id, provider)), account: connection.account, input }));
    await apart(() => query('UPDATE public.integrations SET last_used_at = now() WHERE id = $1', [connection.id]));
    await log('');
    return result;
  } catch (err) {
    if (isLost(err)) await markLost(connection, err);
    await log(err.statusCode && err.statusCode < 500 ? err.message : err.statusCode ? 'The service did not answer.' : 'It failed on the server.');
    throw err;
  }
}
/** The owner hears about it once. */
const markLost = ({ id, provider, ownerId }, { message }) => apart(() => transaction(async (client) => {
  const { rows: [changed] } = await client.query("UPDATE public.integrations SET status = 'EXPIRED', error = $2, updated_at = now() WHERE id = $1 AND status = 'ACTIVE' RETURNING id", [id, message]);
  if (changed) await notify(client, { to: ownerId, kind: 'automation', type: 'INTEGRATION_EXPIRED', title: `${SERVICES[provider].name} has to be connected again`, message: 'What uses this connection waits until then.', link: PAGE, referenceId: id });
}));

/** What happened through the connections: the own actions, and for the owner everything through their connection. */
export async function listActivity(user, { integrationId, serverId, limit = 50 } = {}) {
  return readAs(user, (run) => run(
    `SELECT l.id::int, l.operation, l.is_ok AS "isOk", l.error, l.actor_kind AS "actorKind", l.duration_ms AS "durationMs", l.created_at AS "at", ${person('p')} AS actor, i.provider, s.name AS server
     FROM public.integration_log l LEFT JOIN public.profiles p ON p.id = l.actor_id LEFT JOIN public.integrations i ON i.id = l.integration_id LEFT JOIN public.mcp_servers s ON s.id = l.server_id
     WHERE ($1::uuid IS NULL OR l.integration_id = $1) AND ($2::uuid IS NULL OR l.server_id = $2) ORDER BY l.id DESC LIMIT $3`, [readId(integrationId, 'The connection'), readId(serverId, 'The server'), limit]));
}
export { writeLog, PROVIDERS };
