/**
 * Runs automations. Safe when several servers do it at once: events, runs and actions are locked rows, an action and the note that
 * it is done are saved together, and an event starts an automation once. The database writes the events (045) and wakes this.
 */
import { entityOf } from '../../src/utils/workflowCatalog.js';
import { describeAction, describeRule, describeTrigger, describeWorkflow, evaluateConditions } from '../../src/utils/workflowRules.js';
import { query, sanitizeDbErrorMessage, transaction, writeAs } from '../db.js';
import { todayIn } from '../utils/workdays.js';
import { insertRequest, onDecision } from './requestService.js';
import { fillWith, RUNNERS } from './workflowActions.js';
import { loadFacts } from './workflowFacts.js';
import { getWorkspaceSettings, isManager, notify, record } from './workspaceService.js';

const BUDGET_MS = 35_000;
const LOCK_MINUTES = 2;
const RETRY_MINUTES = [1, 5, 20, 60, 180];
const FAILURES_UNTIL_PAUSE = 5;
export const runLink = (id) => `/automation?tab=runs&run=${id}`;

// ---------------------------------------------------------------------------
// Moments in time. Each is written down once per automation, and only when it comes after the automation was switched on.
// ---------------------------------------------------------------------------
const START_OF = (day) => `((${day})::timestamp AT TIME ZONE $1)`;
const TIMED = {
  TASK_OVERDUE: { sql: `SELECT t.id, ${START_OF('t.deadline::date + 1')} AS moment, t.deadline::date::text AS version FROM public.tasks t WHERE t.status NOT IN ('COMPLETED', 'CANCELLED')` },
  PROJECT_DUE_SOON: { sql: `SELECT x.id, ${START_OF("x.due_date - (w.trigger_config->>'days')::int")} AS moment, x.due_date::text AS version FROM public.projects x WHERE x.status NOT IN ('COMPLETED', 'CANCELLED') AND x.due_date IS NOT NULL AND ${START_OF('x.due_date + 1')} > now()` },
  PROJECT_OVERDUE: { sql: `SELECT x.id, ${START_OF('x.due_date + 1')} AS moment, x.due_date::text AS version FROM public.projects x WHERE x.status NOT IN ('COMPLETED', 'CANCELLED') AND x.due_date IS NOT NULL` },
  MEETING_STARTED: { sql: "SELECT m.id, m.start_time AS moment, m.start_time::text AS version FROM public.meetings m WHERE m.status <> 'CANCELLED' AND $1::text IS NOT NULL" },
  MEETING_ENDED: { sql: "SELECT m.id, m.end_time AS moment, m.end_time::text AS version FROM public.meetings m WHERE m.status <> 'CANCELLED' AND $1::text IS NOT NULL" },
  REQUEST_OVERDUE: { sql: "SELECT r.id, r.due_at AS moment, r.due_at::text AS version FROM public.requests r JOIN public.request_categories c ON c.id = r.category_id WHERE r.status = 'PENDING' AND c.kind <> 'WORKFLOW' AND $1::text IS NOT NULL" }
};
/** Older moments are left alone: after a long pause of the server nobody wants a flood of messages. */
const LOOK_BACK = "interval '2 days'";

async function noteMoments(client, timezone) {
  const { rows } = await client.query("SELECT DISTINCT trigger FROM public.workflows WHERE status = 'ACTIVE' AND trigger = ANY($1)", [[...Object.keys(TIMED), 'SCHEDULE']]);
  for (const { trigger } of rows) {
    if (trigger === 'SCHEDULE') {
      await client.query(
        `INSERT INTO public.workflow_events (event, workflow_id, dedupe_key)
         SELECT 'SCHEDULE', w.id, 'SCHEDULE:' || w.id || ':' || l.day FROM public.workflows w, LATERAL (SELECT (now() AT TIME ZONE $1)::date AS day) l
         WHERE w.status = 'ACTIVE' AND w.trigger = 'SCHEDULE' AND (l.day + (w.trigger_config->>'time')::time) AT TIME ZONE $1 BETWEEN w.activated_at AND now()
           AND CASE w.trigger_config->>'every' WHEN 'DAY' THEN extract(isodow FROM l.day) < 6 WHEN 'WEEK' THEN extract(isodow FROM l.day) = (w.trigger_config->>'weekday')::int ELSE extract(day FROM l.day) = (w.trigger_config->>'day')::int END
         ON CONFLICT DO NOTHING`, [timezone]);
    } else {
      await client.query(
        `INSERT INTO public.workflow_events (event, entity_id, workflow_id, dedupe_key)
         SELECT $2, found.id, w.id, $2 || ':' || w.id || ':' || found.id || ':' || found.version FROM public.workflows w, LATERAL (${TIMED[trigger].sql}) found
         WHERE w.status = 'ACTIVE' AND w.trigger = $2 AND found.moment <= now() AND found.moment > greatest(w.activated_at, now() - ${LOOK_BACK}) LIMIT 500 ON CONFLICT DO NOTHING`, [timezone, trigger]);
    }
  }
}

// ---------------------------------------------------------------------------
// From events to runs
// ---------------------------------------------------------------------------
async function startRuns(client) {
  const { rows: events } = await client.query('SELECT * FROM public.workflow_events WHERE processed_at IS NULL ORDER BY id LIMIT 100 FOR UPDATE SKIP LOCKED');
  for (const event of events) {
    const { rows: workflows } = await client.query(
      `SELECT * FROM public.workflows WHERE status = 'ACTIVE' AND trigger = $1 AND ($2::uuid IS NULL OR id = $2) AND activated_at <= $3 AND NOT id = ANY($4::uuid[]) ORDER BY id FOR UPDATE`, [event.event, event.workflow_id, event.created_at, event.chain]);
    for (const workflow of workflows) {
      const { rows: [{ recent, told }] } = await client.query(
        "SELECT count(*) FILTER (WHERE status <> 'SKIPPED')::int AS recent, COALESCE(bool_or(error = 'LIMIT'), false) AS told FROM public.workflow_runs WHERE workflow_id = $1 AND created_at > now() - interval '1 hour'", [workflow.id]);
      const isOverLimit = recent >= workflow.settings.hourlyLimit;
      const { rows: [run] } = await client.query(
        `INSERT INTO public.workflow_runs (workflow_id, event_id, definition, event, entity_id, data, chain, status, error, finished_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, CASE WHEN $8 = 'SKIPPED' THEN now() END) ON CONFLICT (workflow_id, event_id) DO NOTHING RETURNING id`,
        [workflow.id, event.id, JSON.stringify(definitionOf(workflow)), event.event, event.entity_id, JSON.stringify(event.data), [...event.chain, workflow.id], isOverLimit ? 'SKIPPED' : 'QUEUED', isOverLimit ? 'LIMIT' : '']);
      if (!run) continue;
      await addStep(client, run.id, { kind: 'TRIGGER', status: isOverLimit ? 'STOPPED' : 'DONE', title: describeTrigger({ trigger: workflow.trigger, triggerConfig: workflow.trigger_config }), detail: isOverLimit ? `It ran ${recent} times in the last hour, which is the limit.` : '' });
      if (isOverLimit && !told) await tellOwner(client, workflow, run.id, `"${workflow.name}" reached its limit`, `It ran ${recent} times in the last hour. Further starts are skipped until the hour is over.`);
    }
    await client.query('UPDATE public.workflow_events SET processed_at = now() WHERE id = $1', [event.id]);
  }
  return events.length;
}
export const definitionOf = (row) => ({ name: row.name, trigger: row.trigger, triggerConfig: row.trigger_config, conditions: row.conditions, actions: row.actions, settings: row.settings, version: row.version });
const addStep = (client, runId, { kind, status, title, detail = '', position = null, link = '', ms = null }) => client.query(
  'INSERT INTO public.workflow_run_steps (run_id, kind, position, status, title, detail, link, duration_ms) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)', [runId, kind, position, status, title.slice(0, 300), detail.slice(0, 2000), link, ms]);
const tellOwner = (client, workflow, runId, title, message) => notify(client, { to: workflow.owner_id, kind: 'automation', type: 'WORKFLOW_PROBLEM', title, message, link: runLink(runId), referenceId: workflow.id });

// ---------------------------------------------------------------------------
// One run
// ---------------------------------------------------------------------------
async function claimRun() {
  const { rows: [run] } = await query(
    `UPDATE public.workflow_runs SET status = 'RUNNING', locked_until = now() + make_interval(mins => ${LOCK_MINUTES}), attempts = attempts + 1
     WHERE id = (SELECT id FROM public.workflow_runs WHERE (status = 'QUEUED' AND try_at <= now()) OR (status = 'RUNNING' AND locked_until < now()) ORDER BY try_at, created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`);
  return run;
}
/** Changes a run only while it still belongs to this attempt. */
const changeRun = async (client, run, changes, values = []) => {
  const { rowCount } = await client.query(`UPDATE public.workflow_runs SET ${changes} WHERE id = $1 AND status = 'RUNNING' AND attempts = $2`, [run.id, run.attempts, ...values]);
  if (!rowCount) throw new LostRun();
};
/** Another server took over, or somebody cancelled the run. Everything of this transaction is undone. */
class LostRun extends Error {}

const finish = async (client, run, status, { title, detail = '', stepStatus = status === 'FAILED' ? 'FAILED' : status === 'SUCCEEDED' ? 'DONE' : 'STOPPED', kind = 'END' }) => {
  await changeRun(client, run, 'status = $3, error = $4, finished_at = now(), locked_until = NULL', [status, status === 'FAILED' ? detail.slice(0, 1000) : '']);
  await addStep(client, run.id, { kind, status: stepStatus, title, detail });
};

/** Names for the timeline: people, departments, projects, groups. */
async function namesFor(client, value) {
  const ids = [...new Set(JSON.stringify(value).match(/[0-9a-f]{8}-[0-9a-f-]{27}/gi) || [])];
  if (!ids.length) return {};
  const { rows } = await client.query(
    `SELECT id, full_name AS name FROM public.profiles WHERE id = ANY($1::uuid[]) UNION ALL SELECT id, name FROM public.departments WHERE id = ANY($1::uuid[]) UNION ALL SELECT id, name FROM public.projects WHERE id = ANY($1::uuid[])
     UNION ALL SELECT id, name FROM public.chat_groups WHERE id = ANY($1::uuid[]) UNION ALL SELECT id, title FROM public.key_results WHERE id = ANY($1::uuid[])`, [ids]);
  return Object.fromEntries(rows.map(({ id, name }) => [id, name]));
}
export const loadNames = (value) => namesFor({ query }, value);

async function execute(run) {
  const { definition } = run;
  const { rows: [workflow] } = await query('SELECT * FROM public.workflows WHERE id = $1', [run.workflow_id]);
  const { rows: [owner] } = await query('SELECT * FROM public.profiles WHERE id = $1', [workflow.owner_id]);
  if (workflow.status !== 'ACTIVE') return transaction((client) => finish(client, run, 'CANCELLED', { title: 'Stopped', detail: 'The automation was switched off.' }));
  // Rights are checked now, not when the automation was made.
  if (!owner?.is_active || !isManager(owner)) {
    return transaction(async (client) => {
      await finish(client, run, 'FAILED', { title: 'Stopped', detail: 'The owner of this automation is not the Founder or an Admin any more.' });
      await pause(client, workflow, 'Its owner may not run automations any more. Somebody else has to take it over.');
    });
  }
  const user = { ...owner, actorKind: 'AUTOMATION' };
  const entity = entityOf(definition.trigger);
  const { timezone: timeZone } = await getWorkspaceSettings();
  const today = todayIn(timeZone);
  const loaded = await loadFacts(user, entity, run.entity_id, run.data, today);
  if (!loaded) return transaction((client) => finish(client, run, 'SKIPPED', { title: 'Nothing to do', detail: 'The record was deleted, or the owner of the automation may not see it.' }));

  // Conditions count once: an approval or a second try does not ask them again.
  const { rows: before } = await query("SELECT kind, status FROM public.workflow_run_steps WHERE run_id = $1 AND kind IN ('CONDITIONS', 'APPROVAL')", [run.id]);
  if (!before.some(({ kind }) => kind === 'CONDITIONS')) {
    const { passed, groups } = evaluateConditions(definition.conditions, loaded.facts);
    const isStopped = await transaction(async (client) => {
      const names = await namesFor(client, definition.conditions);
      await changeRun(client, run, 'subject = $3, link = $4', [String(loaded.words.name ?? '').slice(0, 200), loaded.path]);
      const detail = groups.flatMap(({ rules }) => rules).map((rule) => `${rule.passed ? 'Yes' : 'No'}: ${describeRule(rule, entity, names)}`).join('\n');
      if (passed) await addStep(client, run.id, { kind: 'CONDITIONS', status: 'DONE', title: groups.length ? 'The conditions fit' : 'No conditions', detail });
      else await finish(client, run, 'SKIPPED', { kind: 'CONDITIONS', title: 'The conditions do not fit', detail });
      return !passed;
    });
    if (isStopped) return null;
  }

  if (definition.settings.needsApproval && !run.is_approved) {
    return transaction(async (client) => {
      const request = await insertRequest(client, user, {
        kind: 'WORKFLOW', subjectId: run.id, title: `Automation: ${definition.name}`, description: `Started by: ${loaded.words.name}\n\n${describeWorkflow(definition, await namesFor(client, definition))}`, projectId: loaded.record.projectId || null
      });
      await changeRun(client, run, "status = 'WAITING', request_id = $3, locked_until = NULL", [request.id]);
      await addStep(client, run.id, { kind: 'APPROVAL', status: 'WAITING', title: 'Waits for an approval', link: `/requests?request=${request.id}` });
    });
  }

  for (let index = run.next_action; index < definition.actions.length; index += 1) {
    const { type, config } = definition.actions[index];
    const started = Date.now();
    const title = describeAction({ type, config }, entity, await loadNames(config));
    try {
      // The record may have changed since the last action, for example by the last action.
      const fresh = index === run.next_action ? loaded : await loadFacts(user, entity, run.entity_id, run.data, today);
      if (!fresh) throw Object.assign(new Error('The record was deleted in the meantime.'), { statusCode: 409 });
      const plan = await RUNNERS[type]({ config, loaded: fresh, client: { query }, user, timeZone, today, run, index, fill: fillWith(fresh.words) });
      await plan.before?.();
      await transaction(async (client) => {
        await changeRun(client, run, "next_action = $3, locked_until = now() + make_interval(mins => $4)", [index + 1, LOCK_MINUTES]);
        // The triggers of the database see which automations are at work, so none starts itself again.
        await client.query("SELECT set_config('teamsinc.workflow_chain', $1, true), set_config('statement_timeout', '10000', true)", [run.chain.join(',')]);
        const result = await (plan.asServer ? plan.run(null, client) : writeAs(client, user, (sql) => plan.run(sql, client)));
        const link = typeof result?.link === 'string' ? result.link : result?.link?.kind === 'task' ? `/tasks/${result.link.id}` : result?.link?.to || '';
        await addStep(client, run.id, { kind: 'ACTION', position: index, status: 'DONE', title, detail: plan.detail || '', link, ms: Date.now() - started });
      });
    } catch (err) {
      if (err instanceof LostRun) throw err;
      return failed(run, workflow, { index, title, err, ms: Date.now() - started });
    }
  }
  return transaction(async (client) => {
    await finish(client, run, 'SUCCEEDED', { title: 'Finished' });
    if (definition.settings.tells === 'ALWAYS') await notify(client, { to: workflow.owner_id, kind: 'automation', type: 'WORKFLOW_DONE', title: `"${definition.name}" ran`, message: loaded.words.name, link: runLink(run.id), referenceId: workflow.id });
  });
}

/** What a person has to correct does not get better by trying again: wrong input, missing rights, a deleted record. */
const isPermanent = (err) => Boolean(err.isForModel || (err.statusCode >= 400 && err.statusCode < 500) || ['42501', '23503', '23514', '23505', '22P02', 'P0001'].includes(err.code));
async function failed(run, workflow, { index, title, err, ms }) {
  const reason = err.isForModel || err.statusCode ? err.message : sanitizeDbErrorMessage(err);
  if (!err.isForModel && !err.statusCode) console.error(`[Automations] ${workflow.id} action ${index + 1} failed:`, reason);
  const willRetry = !isPermanent(err) && run.attempts <= run.definition.settings.maxRetries;
  await transaction(async (client) => {
    if (willRetry) {
      const minutes = RETRY_MINUTES[Math.min(run.attempts - 1, RETRY_MINUTES.length - 1)];
      await changeRun(client, run, "status = 'QUEUED', locked_until = NULL, try_at = now() + make_interval(mins => $3)", [minutes]);
      await addStep(client, run.id, { kind: 'ACTION', position: index, status: 'RETRY', title, detail: `${reason} It tries again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`, ms });
      return;
    }
    await addStep(client, run.id, { kind: 'ACTION', position: index, status: 'FAILED', title, detail: reason, ms });
    await finish(client, run, 'FAILED', { title: 'Failed', detail: reason });
    const { rows: recent } = await client.query("SELECT status FROM public.workflow_runs WHERE workflow_id = $1 AND status IN ('SUCCEEDED', 'FAILED') ORDER BY finished_at DESC LIMIT $2", [workflow.id, FAILURES_UNTIL_PAUSE]);
    if (recent.length === FAILURES_UNTIL_PAUSE && recent.every(({ status }) => status === 'FAILED')) await pause(client, workflow, `It failed ${FAILURES_UNTIL_PAUSE} times in a row. The last reason: ${reason}`);
    else if (run.definition.settings.tells !== 'NEVER') await tellOwner(client, workflow, run.id, `"${workflow.name}" failed`, reason);
  });
}
async function pause(client, workflow, reason) {
  await client.query("UPDATE public.workflows SET status = 'PAUSED', paused_reason = $2, updated_at = now() WHERE id = $1 AND status = 'ACTIVE'", [workflow.id, reason.slice(0, 1000)]);
  await record(client, null, 'workflow.paused', 'workflow', workflow.id, { reason: reason.slice(0, 300) });
  const { rows: leaders } = await client.query("SELECT id FROM public.profiles WHERE is_active AND (id = $1 OR role = 'FOUNDER')", [workflow.owner_id]);
  await notify(client, { to: leaders.map(({ id }) => id), kind: 'automation', type: 'WORKFLOW_PAUSED', title: `"${workflow.name}" was paused`, message: reason, link: `/automation?workflow=${workflow.id}`, referenceId: workflow.id });
}

onDecision('WORKFLOW', async (client, { request, outcome, user, note }) => {
  const { rows: [run] } = await client.query("SELECT id FROM public.workflow_runs WHERE id = $1 AND status = 'WAITING' FOR UPDATE", [request.subject_id]);
  if (!run || outcome === 'RESUBMITTED' || outcome === 'CHANGES_REQUESTED') return;
  const isApproved = outcome === 'APPROVED';
  await addStep(client, run.id, { kind: 'APPROVAL', status: isApproved ? 'DONE' : 'STOPPED', title: { APPROVED: `Approved by ${user.full_name}`, REJECTED: `Rejected by ${user.full_name}`, CANCELLED: 'The approval was cancelled' }[outcome], detail: note || '' });
  await client.query(`UPDATE public.workflow_runs SET ${isApproved ? "status = 'QUEUED', is_approved = true, attempts = 0, try_at = now()" : "status = 'CANCELLED', finished_at = now()"} WHERE id = $1`, [run.id]);
  if (isApproved) await client.query('SELECT private.wake_automations()');
});

/** Works until nothing is left or the time is over. The next call continues. */
export async function runAutomations({ budgetMs = BUDGET_MS } = {}) {
  const until = Date.now() + budgetMs;
  await transaction(async (client) => {
    await noteMoments(client, (await getWorkspaceSettings(client)).timezone);
    await client.query('SELECT private.forget_old_workflow_events()');
  });
  let [events, runs] = [0, 0];
  while (Date.now() < until) {
    const found = await transaction(startRuns);
    events += found;
    const run = await claimRun();
    if (!run) { if (found) continue; break; }
    runs += 1;
    try {
      await execute(run);
    } catch (err) {
      if (err instanceof LostRun) continue;
      // A failure outside of an action, for example of the database. The lock runs out and the run is tried again.
      if (run.attempts > run.definition.settings.maxRetries + 3) await query("UPDATE public.workflow_runs SET status = 'FAILED', error = $2, finished_at = now() WHERE id = $1 AND status = 'RUNNING'", [run.id, sanitizeDbErrorMessage(err).slice(0, 1000)]);
      throw err;
    }
  }
  return { events, runs };
}
