import { query, sanitizeDbErrorMessage } from '../db.js';
import { AI_PROVIDERS } from './aiProviders.js';

/** Asks a provider and records that it happened: who, which model, how it ended and what it used. Never the content. */
export async function askRecorded({ profileId, keyId = null, isWorkspace = false, provider, feature }, request) {
  const startedAt = Date.now();
  let answer = null;
  let outcome = 'ok';
  try {
    answer = await AI_PROVIDERS[provider].ask(request);
    return answer;
  } catch (err) {
    outcome = err.kind || 'error';
    throw err;
  } finally {
    await query(
      `INSERT INTO public.ai_usage (profile_id, key_id, is_workspace, provider, model, feature, outcome, input_tokens, output_tokens, cost_usd, duration_ms)
       VALUES ($1, (SELECT id FROM public.ai_keys WHERE id = $2 AND profile_id = $1), $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [profileId, keyId, isWorkspace, provider, request.model, feature, outcome, answer?.inputTokens ?? null, answer?.outputTokens ?? null, answer?.cost ?? null, Date.now() - startedAt]
    ).catch((err) => console.error('[AI] The usage of a request could not be recorded:', sanitizeDbErrorMessage(err))); // the answer matters more
  }
}

const COUNTS = `count(*)::int AS requests, (count(*) FILTER (WHERE outcome <> 'ok'))::int AS failed,
  (count(*) FILTER (WHERE outcome = 'limited'))::int AS limited`;
const AMOUNTS = `sum(input_tokens)::int AS "inputTokens", sum(output_tokens)::int AS "outputTokens", sum(cost_usd)::float AS "costUsd"`;

/** The person's own AI requests. Tokens and costs are what providers reported; empty means they reported nothing. */
export async function getUsage(profileId, timeZone = 'UTC') {
  const per = (unit, since) => query(
    `SELECT to_char(date_trunc('${unit}', created_at AT TIME ZONE $2), 'YYYY-MM-DD') AS start, ${COUNTS}, ${AMOUNTS}
     FROM public.ai_usage WHERE profile_id = $1 AND created_at >= now() - interval '${since}' GROUP BY 1 ORDER BY 1`, [profileId, timeZone]
  );
  const lastMonth = `FROM public.ai_usage u LEFT JOIN public.ai_keys k ON k.id = u.key_id WHERE u.profile_id = $1 AND u.created_at >= now() - interval '30 days'`;
  const [totals, days, months, models, failures, providers, keys] = await Promise.all([
    query(`SELECT ${COUNTS}, ${AMOUNTS}, min(created_at) AS since FROM public.ai_usage WHERE profile_id = $1`, [profileId]),
    per('day', '30 days'),
    per('month', '12 months'),
    query(
      `SELECT u.provider, u.model, u.is_workspace AS "isWorkspace", k.label AS "keyLabel", ${COUNTS}, ${AMOUNTS}, max(u.created_at) AS "lastUsed"
       ${lastMonth} GROUP BY 1, 2, 3, u.key_id, 4 ORDER BY requests DESC LIMIT 50`, [profileId]
    ),
    query(`SELECT outcome, count(*)::int AS requests FROM public.ai_usage WHERE profile_id = $1 AND outcome <> 'ok' AND created_at >= now() - interval '30 days' GROUP BY 1 ORDER BY 2 DESC`, [profileId]),
    query(`SELECT u.provider, ${COUNTS}, ${AMOUNTS} ${lastMonth} GROUP BY 1 ORDER BY requests DESC`, [profileId]),
    query(`SELECT k.label AS "keyLabel", u.is_workspace AS "isWorkspace", ${COUNTS}, ${AMOUNTS} ${lastMonth} GROUP BY u.key_id, 1, 2 ORDER BY requests DESC, 2 DESC, 1`, [profileId])
  ]);
  return { totals: totals.rows[0], days: days.rows, months: months.rows, models: models.rows, failures: failures.rows, providers: providers.rows, keys: keys.rows };
}
