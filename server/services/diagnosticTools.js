import crypto from 'node:crypto';
import { query } from '../db.js';
import { getServerEnv } from '../env.js';
import { canStoreKeys } from './aiKeyCipher.js';
import { cleanText } from './issueService.js';
import { workspaceKeys } from './workspaceAi.js';

const input = (properties = {}, required = []) => ({ type: 'object', properties, ...(required.length && { required }) });
const rowsOf = async (sql, params) => (await query(sql, params)).rows;

async function timed(run) {
  const startedAt = performance.now();
  try {
    await run();
    return { isOk: true, milliseconds: Math.round(performance.now() - startedAt) };
  } catch (err) {
    return { isOk: false, milliseconds: Math.round(performance.now() - startedAt), problem: cleanText(err.message) };
  }
}

async function checkAuth() {
  const url = (getServerEnv('SUPABASE_URL') || getServerEnv('VITE_SUPABASE_URL')).trim().replace(/\/$/, '');
  const response = await fetch(`${url}/auth/v1/health`, { headers: { apikey: getServerEnv('SUPABASE_ANON_KEY') || getServerEnv('VITE_SUPABASE_ANON_KEY') }, signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`status ${response.status}`);
}

/** The repository this server was built from. Vercel sets the first two. */
function repository() {
  const [owner, name] = [getServerEnv('VERCEL_GIT_REPO_OWNER'), getServerEnv('VERCEL_GIT_REPO_SLUG')];
  return owner && name ? `${owner}/${name}` : getServerEnv('GITHUB_REPOSITORY');
}

async function github(path) {
  const token = getServerEnv('GITHUB_TOKEN');
  const response = await fetch(`https://api.github.com/repos/${repository()}${path}`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'app-diagnostics', ...(token && { Authorization: `Bearer ${token}` }) }, signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error(`GitHub answered with status ${response.status}`);
  return response.json();
}

/** Read-only looks at the app itself, for the Founder and Admins. They work without the rights of the person, so they return no workspace content. */
export const DIAGNOSTIC_TOOLS = [
  {
    name: 'check_health', label: 'Checked the health of the app',
    description: 'Tests the database and the sign-in service right now, and shows which integrations are set up and which version is running.',
    parameters: input(),
    async run(_, { user }) {
      const [database, signIn] = await Promise.all([timed(() => query('SELECT 1')), timed(checkAuth)]);
      const { gemini, groq } = workspaceKeys(user.role);
      return {
        database, signIn,
        server: { region: getServerEnv('VERCEL_REGION') || 'not on Vercel', commit: getServerEnv('VERCEL_GIT_COMMIT_SHA').slice(0, 7) || 'unknown', secondsSinceStart: Math.round(process.uptime()) },
        isSetUp: {
          workspaceGemini: Boolean(gemini), workspaceGroq: Boolean(groq), personalAiKeys: canStoreKeys(), callRelay: Boolean(getServerEnv('TURN_URLS')),
          ticketApi: Boolean(getServerEnv('TEAMSYNC_API_KEY')), buildHistory: Boolean(repository())
        },
        limits: 'Set up means that a value exists. Whether a service accepts it is only known for the database and the sign-in service.'
      };
    }
  },
  {
    name: 'list_problems', label: 'Recorded problems',
    description: 'Server errors, requests over three seconds and errors in the page, grouped, with how often and when they happened. For API failures, recurring issues and slow requests.',
    parameters: input({ kind: { type: 'string', enum: ['api_error', 'slow_request', 'page_error'], description: 'Only this kind' }, includeSolved: { type: 'boolean', description: 'Also those marked as solved' } }),
    async run({ kind, includeSolved }) {
      const items = await rowsOf(
        `SELECT id, kind, source, message, occurrences, first_seen AS "firstSeen", last_seen AS "lastSeen", resolved_at AS "solvedAt", last_request_id AS reference FROM public.system_issues
         WHERE ($1::text IS NULL OR kind = $1) AND ($2 OR resolved_at IS NULL) ORDER BY last_seen DESC LIMIT 30`, [kind || null, Boolean(includeSolved)]);
      return { items, limits: 'Recording began with this version. Requests that never reached the server, or that Vercel stopped, are missing.' };
    }
  },
  {
    name: 'check_integrations', label: 'AI and webhook failures',
    description: 'How requests to AI providers and webhook deliveries to other apps ended in the last days.',
    parameters: input(),
    async run() {
      const [ai, webhooks, failedWebhooks] = await Promise.all([
        rowsOf(`SELECT provider, model, is_workspace AS "isWorkspaceAi", outcome, count(*)::int AS requests, round(avg(duration_ms))::int AS "averageMilliseconds", max(created_at) AS "lastTime"
          FROM public.ai_usage WHERE created_at > now() - interval '7 days' GROUP BY 1, 2, 3, 4 ORDER BY requests DESC LIMIT 40`),
        rowsOf(`SELECT status, count(*)::int AS deliveries FROM public.webhook_deliveries WHERE created_at > now() - interval '30 days' GROUP BY 1`),
        rowsOf(`SELECT event_type AS event, response_code AS "responseCode", attempt_count AS attempts, last_attempt_at AS "lastAttempt" FROM public.webhook_deliveries WHERE status = 'FAILED' ORDER BY created_at DESC LIMIT 10`)
      ]);
      return { aiLast7Days: ai, webhooksLast30Days: webhooks, failedWebhooks };
    }
  },
  {
    name: 'check_database', label: 'Database performance',
    description: 'The slowest kinds of queries, open connections, the largest tables and the cache hit rate.',
    parameters: input(),
    async run() {
      const [{ rows: [{ statements }] }, connections, tables, cache] = await Promise.all([
        query("SELECT (SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'pg_stat_statements') AS statements"),
        rowsOf("SELECT COALESCE(state, 'background') AS state, count(*)::int AS connections FROM pg_stat_activity WHERE datname = current_database() GROUP BY 1"),
        rowsOf('SELECT relname AS "table", n_live_tup::int AS "rows", pg_total_relation_size(relid)::bigint::text AS bytes, seq_scan::int AS "fullScans", idx_scan::int AS "indexScans" FROM pg_stat_user_tables WHERE schemaname = \'public\' ORDER BY pg_total_relation_size(relid) DESC LIMIT 10'),
        rowsOf('SELECT round(100.0 * blks_hit / NULLIF(blks_hit + blks_read, 0), 1)::float AS "hitRatePercent" FROM pg_stat_database WHERE datname = current_database()')
      ]);
      // Only statements on data: commands such as ALTER ROLE can contain a password.
      const slowest = statements && await rowsOf(
        `SELECT left(regexp_replace(query, '\\s+', ' ', 'g'), 240) AS query, calls::int, round(mean_exec_time::numeric, 1)::float AS "averageMilliseconds", round(max_exec_time::numeric, 1)::float AS "longestMilliseconds"
         FROM "${statements}".pg_stat_statements WHERE query ~* '^\\s*(select|insert|update|delete|with)\\y' AND dbid = (SELECT oid FROM pg_database WHERE datname = current_database())
         ORDER BY mean_exec_time DESC LIMIT 10`);
      return {
        slowestQueries: slowest ? slowest.map((row) => ({ ...row, query: cleanText(row.query, 240) })) : 'not available: the database does not collect query statistics',
        connections, largestTables: tables, cache: cache[0],
        limits: 'Query times are totals since the statistics were last reset. They include queries of Supabase itself.'
      };
    }
  },
  {
    name: 'check_builds', label: 'Builds and deployments',
    description: 'The latest checks and deployments of the code on GitHub, and which step failed.',
    parameters: input(),
    async run() {
      if (!repository()) return { error: 'The repository of the app is not known to this server.' };
      try {
        const [{ workflow_runs: runs }, deployments] = await Promise.all([github('/actions/runs?per_page=6'), github('/deployments?per_page=3')]);
        const failed = runs.find(({ conclusion }) => conclusion === 'failure');
        const [jobs, states] = await Promise.all([
          failed ? github(`/actions/runs/${failed.id}/jobs`) : { jobs: [] },
          Promise.all(deployments.map(({ id }) => github(`/deployments/${id}/statuses?per_page=1`)))
        ]);
        return {
          checks: runs.map(({ head_sha: sha, display_title: title, status, conclusion, created_at: created }) => ({ commit: sha.slice(0, 7), title, status, result: conclusion, created })),
          failedSteps: jobs.jobs.flatMap(({ name, steps }) => steps.filter(({ conclusion }) => conclusion === 'failure').map((step) => ({ commit: failed.head_sha.slice(0, 7), job: name, step: step.name }))),
          deployments: deployments.map(({ sha, environment, created_at: created }, index) => ({ commit: sha.slice(0, 7), environment, state: states[index][0]?.state || 'unknown', created })),
          limits: 'The text of build logs is not available here. It is on GitHub under Actions and in Vercel.'
        };
      } catch (err) {
        return { error: `The build history could not be read: ${cleanText(err.message)}` };
      }
    }
  },
  {
    name: 'check_activity', label: 'Activity',
    description: 'How much the app was used in the last day and week: people, messages, calls, meetings, tickets, bug reports and AI requests. Only counts.',
    parameters: input(),
    async run() {
      const sources = [['peopleSeen', 'profiles', 'last_seen_at'], ['generalMessages', 'messages', 'created_at'], ['directMessages', 'direct_messages', 'created_at'], ['calls', 'call_history', 'started_at'],
        ['meetingsCreated', 'meetings', 'created_at'], ['tickets', 'tickets', 'created_at'], ['bugReports', 'bug_reports', 'created_at'], ['tasksCreated', 'tasks', 'created_at'], ['aiRequests', 'ai_usage', 'created_at']];
      return rowsOf(sources.map(([name, table, column]) => `SELECT '${name}' AS what, (count(*) FILTER (WHERE ${column} > now() - interval '1 day'))::int AS "last24Hours", count(*)::int AS "last7Days" FROM public.${table} WHERE ${column} > now() - interval '7 days'`).join(' UNION ALL '));
    }
  },
  {
    name: 'propose_problem_solved', label: 'Prepared marking a problem as solved',
    description: 'Shows a card to mark a recorded problem as solved. It opens again by itself when it happens again. Needs an id from list_problems.',
    parameters: input({ problemId: { type: 'string', description: 'Id of the problem' } }, ['problemId']),
    async run({ problemId }) {
      const [problem] = await rowsOf('SELECT id, source, message FROM public.system_issues WHERE id::text = $1 AND resolved_at IS NULL', [String(problemId)]);
      if (!problem) return { error: 'There is no such open problem. Look it up first.' };
      const preview = { title: problem.message, category: problem.source };
      return {
        output: { prepared: true, note: 'A card is shown. Nothing has changed until the person confirms it.', preview },
        action: { id: crypto.randomUUID(), type: 'RESOLVE_ISSUE', status: 'PENDING', data: { issueId: problem.id }, preview }
      };
    }
  }
];
