/** What the background work does with other services: starts of automations, calendars, failed runs on GitHub, the health of MCP servers and messages that another system could not take. */
import { query, sanitizeDbErrorMessage, transaction } from '../db.js';
import { syncCalendar } from './calendarSync.js';
import { operate } from './connectorService.js';
import { recordIssue } from './issueService.js';
import { checkServer } from './mcpService.js';
import { retryWebhooks } from './webhookService.js';
import { pause } from './workflowEngine.js';
import { notify } from './workspaceService.js';

const BUDGET_MS = 20_000;
const OWNER = "json_build_object('id', p.id, 'auth_user_id', p.auth_user_id, 'email', p.email, 'role', p.role, 'full_name', p.full_name, 'is_active', p.is_active, 'actorKind', 'SYSTEM') AS owner";

// ---------------------------------------------------------------------------
// Starts of automations
// ---------------------------------------------------------------------------
/** Each finds what is new since a moment, as { key, data }. `data` is what the texts of the automation can use. */
const WATCHERS = {
  async GMAIL_RECEIVED(user, { query: search }, since) {
    const emails = await operate(user, 'gmail', 'search', { query: `${search} after:${Math.floor(since / 1000)}`, limit: 20 }, { isQuiet: true });
    return emails.filter(({ at }) => new Date(at).getTime() >= since).map(({ id, threadId, from, subject, snippet }) => ({ key: id, data: { from, subject, text: snippet, link: `https://mail.google.com/mail/#all/${threadId}` } }));
  },
  async GITHUB_RUN_FAILED(user, { repo }, since) {
    const runs = await operate(user, 'github', 'runs', { repo, onlyFailed: true, since: new Date(since).toISOString().slice(0, 19) + 'Z' }, { isQuiet: true });
    return runs.map(({ id, name, title, branch, commit, link }) => ({ key: String(id), data: { name, title, branch, commit, link } }));
  }
};
/** A run on GitHub can take long and is listed by its beginning, so the look back is longer. What was seen before is known by its key. */
const LOOK_BACK_MS = { GMAIL_RECEIVED: 10 * 60_000, GITHUB_RUN_FAILED: 6 * 3_600_000 };

async function watchForAutomations(until) {
  // The oldest look first. Taking the row makes sure that two servers do not ask for the same automation.
  await query(`INSERT INTO private.workflow_watches (workflow_id, checked_at) SELECT id, activated_at - interval '1 hour' FROM public.workflows WHERE status = 'ACTIVE' AND trigger = ANY($1) ON CONFLICT DO NOTHING`, [Object.keys(WATCHERS)]);
  let count = 0;
  while (Date.now() < until) {
    const { rows: [watch] } = await query(
      `UPDATE private.workflow_watches x SET checked_at = now() FROM public.workflows w JOIN public.profiles p ON p.id = w.owner_id
       WHERE w.id = x.workflow_id AND x.workflow_id = (SELECT o.workflow_id FROM private.workflow_watches o JOIN public.workflows a ON a.id = o.workflow_id WHERE a.status = 'ACTIVE' AND a.trigger = ANY($1) AND o.checked_at < now() - interval '4 minutes' ORDER BY o.checked_at LIMIT 1 FOR UPDATE OF o SKIP LOCKED)
       RETURNING w.id, w.name, w.scope, w.owner_id, w.trigger, w.trigger_config AS config, w.activated_at AS since, ${OWNER}`, [Object.keys(WATCHERS)]);
    if (!watch) break;
    try {
      const since = Math.max(new Date(watch.since).getTime(), Date.now() - 2 * 86_400_000);
      const { rows: [last] } = await query('SELECT max(created_at) AS at FROM public.workflow_events WHERE workflow_id = $1', [watch.id]);
      const from = Math.max(since, (last.at ? new Date(last.at).getTime() : since) - LOOK_BACK_MS[watch.trigger]);
      for (const { key, data } of await WATCHERS[watch.trigger](watch.owner, watch.config, from)) {
        const { rowCount } = await query('INSERT INTO public.workflow_events (event, workflow_id, data, dedupe_key) VALUES ($1, $2::uuid, $3, $1 || \':\' || $2::text || \':\' || $4::text) ON CONFLICT (dedupe_key) DO NOTHING', [watch.trigger, watch.id, JSON.stringify({ data }), key]);
        count += rowCount;
      }
    } catch (err) {
      // What a person has to repair pauses the automation. A service that is busy is asked again next time.
      if (!err.statusCode || err.statusCode >= 500 || err.statusCode === 429) { if (!err.statusCode) throw err; continue; }
      await transaction((client) => pause(client, watch, err.message));
    }
  }
  return count;
}

// ---------------------------------------------------------------------------
// Calendars, GitHub, MCP servers
// ---------------------------------------------------------------------------
/** Takes the connection that waited longest, so that two servers never work on the same one. */
const claimConnection = async (provider, setting, minutes) => (await query(
  `UPDATE public.integrations i SET last_synced_at = now() FROM public.profiles p
   WHERE p.id = i.owner_id AND i.id = (SELECT o.id FROM public.integrations o JOIN public.profiles q ON q.id = o.owner_id WHERE o.provider = $1 AND o.status = 'ACTIVE' AND q.is_active AND ${setting}
     AND (o.last_synced_at IS NULL OR o.last_synced_at < now() - make_interval(mins => $2)) ORDER BY o.last_synced_at NULLS FIRST LIMIT 1 FOR UPDATE OF o SKIP LOCKED)
   RETURNING i.id, i.settings, ${OWNER}`, [provider, minutes])).rows[0];

async function forEachConnection(until, provider, setting, minutes, run) {
  let count = 0;
  while (Date.now() < until) {
    const connection = await claimConnection(provider, setting, minutes);
    if (!connection) break;
    // The connection remembers a problem of its own. Only failures of this server count here.
    try { count += await run(connection); } catch (err) { if (!err.statusCode) throw err; }
  }
  return count;
}
const syncCalendars = (until) => forEachConnection(until, 'calendar', "o.settings->>'syncMeetings' = 'true'", 9, ({ id, owner }) => syncCalendar(owner, id));

/** Tells who connected GitHub about failed runs of the chosen repositories, once for each run. */
const watchRepositories = (until) => forEachConnection(until, 'github', "jsonb_array_length(COALESCE(o.settings->'watchRepositories', '[]')) > 0", 9, async ({ id, settings, owner }) => {
  const since = Math.max(new Date(settings.watchSince || 0).getTime(), Date.now() - 6 * 3_600_000);
  let count = 0;
  for (const repo of settings.watchRepositories) {
    const runs = await operate(owner, 'github', 'runs', { repo, onlyFailed: true, since: `${new Date(since).toISOString().slice(0, 19)}Z` }, { integrationId: id, isQuiet: true });
    for (const run of runs) {
      count += await transaction(async (client) => {
        const { rowCount } = await client.query("INSERT INTO private.external_calls (key, result) VALUES ($1, '{}') ON CONFLICT DO NOTHING", [`github-run/${id}/${run.id}`]);
        if (rowCount) await notify(client, { to: owner.id, kind: 'incidents', type: 'GITHUB_RUN_FAILED', title: `${run.name} failed in ${repo}`, message: `${run.title || ''} on ${run.branch || 'a branch'}`, link: '/integrations?service=github' });
        return rowCount;
      });
    }
  }
  return count;
});

async function checkServers(until) {
  let count = 0;
  while (Date.now() < until) {
    const { rows: [server] } = await query("UPDATE public.mcp_servers SET checked_at = now() WHERE id = (SELECT id FROM public.mcp_servers WHERE status = 'ACTIVE' AND (checked_at IS NULL OR checked_at < now() - interval '30 minutes') ORDER BY checked_at NULLS FIRST LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id");
    if (!server) break;
    await checkServer(null, server.id);
    count += 1;
  }
  return count;
}

const cleanUp = async () => {
  await query("DELETE FROM private.external_calls WHERE created_at < now() - interval '60 days'");
  await query('DELETE FROM private.oauth_states WHERE expires_at < now()');
  await query("DELETE FROM private.calendar_links WHERE ends_at < now() - interval '30 days'");
  return (await query("DELETE FROM public.integration_log WHERE created_at < now() - interval '180 days'")).rowCount;
};

const PARTS = [['emails-and-runs', watchForAutomations], ['calendars', syncCalendars], ['repositories', watchRepositories], ['mcp-servers', checkServers], ['webhooks', retryWebhooks], ['old-entries', cleanUp]];
/** One failure does not stop the others. Returns how much each did. */
export async function runServices({ budgetMs = BUDGET_MS } = {}) {
  const until = Date.now() + budgetMs;
  const result = {};
  for (const [name, run] of PARTS) {
    try { result[name] = await run(until); } catch (err) {
      result[name] = 'failed';
      console.error(`[Jobs] ${name} failed:`, sanitizeDbErrorMessage(err));
      await recordIssue({ kind: 'api_error', source: `background job ${name}`, message: sanitizeDbErrorMessage(err) });
    }
  }
  return result;
}
