/**
 * Runs automations. Safe when several servers do it at once: events, runs and steps are locked rows, an action and the note that
 * it is done are saved together, and an event starts an automation once. The database writes the events (045) and wakes this.
 * A run keeps what became of each step (048), so waiting on one way does not hold up the others.
 */
import { getProjectHealth, summarizeTasks } from '../../src/utils/projectMetrics.js';
import { startsBetween } from '../../src/utils/schedule.js';
import { entityOf, TRIGGER_SERVICES } from '../../src/utils/workflowCatalog.js';
import { asSteps, wayName, whatIsNext } from '../../src/utils/workflowGraph.js';
import { APPROVERS, describeRule, describeStep, describeTrigger, describeWorkflow, evaluateConditions, idsIn } from '../../src/utils/workflowRules.js';
import { query, sanitizeDbErrorMessage, transaction, writeAs } from '../db.js';
import { todayIn } from '../utils/workdays.js';
import { insertRequest, onDecision } from './requestService.js';
import { fillWith, RUNNERS } from './workflowActions.js';
import { finder, loadFacts } from './workflowFacts.js';
import { getWorkspaceSettings, isManager, notify, record } from './workspaceService.js';

const BUDGET_MS = 30_000;
const LOCK_MINUTES = 2;
const RETRY_MINUTES = [1, 5, 20, 60, 180];
const FAILURES_UNTIL_PAUSE = 5;
/** Runs of one automation at the same time, so a slow one does not take every server. */
const AT_ONCE = 3;
const CRASHES_UNTIL_FAILED = 5;
export const runLink = (id) => `/automation?tab=runs&run=${id}`;
/** Day and hour by the clock of the workspace. */
export const clockIn = (timeZone, now = new Date()) => ({ timeZone, today: todayIn(timeZone, now), hour: Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(now)) });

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
/** What another service sent is not kept longer than needed. */
const FROM_OUTSIDE = ['WEBHOOK', ...Object.keys(TRIGGER_SERVICES)];
/** Older moments are left alone: after a long pause of the server nobody wants a flood of messages. */
const LOOK_BACK = "interval '2 days'";

async function noteMoments(client, timezone) {
  const { rows } = await client.query("SELECT trigger, json_agg(json_build_object('id', id, 'config', trigger_config, 'since', activated_at)) AS workflows FROM public.workflows WHERE status = 'ACTIVE' AND trigger = ANY($1) GROUP BY trigger", [[...Object.keys(TIMED), 'SCHEDULE', 'PROJECT_AT_RISK']]);
  for (const { trigger, workflows } of rows) {
    if (trigger === 'SCHEDULE') await noteSchedules(client, timezone, workflows);
    else if (trigger === 'PROJECT_AT_RISK') await noteProjectsAtRisk(client, timezone);
    else {
      await client.query(
        `INSERT INTO public.workflow_events (event, entity_id, workflow_id, dedupe_key)
         SELECT $2, found.id, w.id, $2 || ':' || w.id || ':' || found.id || ':' || found.version FROM public.workflows w, LATERAL (${TIMED[trigger].sql}) found
         WHERE w.status = 'ACTIVE' AND w.trigger = $2 AND found.moment <= now() AND found.moment > greatest(w.activated_at, now() - ${LOOK_BACK}) LIMIT 500 ON CONFLICT DO NOTHING`, [timezone, trigger]);
    }
  }
}
/** Only the latest missed start counts: after a pause of the server a report comes once, not eight times. */
async function noteSchedules(client, timezone, workflows) {
  const now = new Date();
  for (const { id, config, since } of workflows) {
    const last = startsBetween(config, timezone, new Date(Math.max(new Date(since).getTime(), now.getTime() - 2 * 86_400_000)), now).at(-1);
    if (last) await client.query("INSERT INTO public.workflow_events (event, workflow_id, dedupe_key) VALUES ('SCHEDULE', $1::uuid, 'SCHEDULE:' || $1::text || ':' || $2) ON CONFLICT DO NOTHING", [id, last.toISOString()]);
  }
}
/** The state of a project is worked out from its tasks and dates, so it is compared with the last one. The first look starts nothing. */
async function noteProjectsAtRisk(client, timezone) {
  const now = new Date(`${todayIn(timezone)}T12:00:00`);
  const { rows } = await client.query(
    `SELECT x.*, x.start_date::text, x.due_date::text, s.state, COALESCE((SELECT json_agg(json_build_object('status', t.status, 'deadline', t.deadline::date::text)) FROM public.tasks t WHERE t.project_id = x.id), '[]') AS tasks
     FROM public.projects x LEFT JOIN private.project_states s ON s.project_id = x.id WHERE x.status NOT IN ('COMPLETED', 'CANCELLED')`);
  for (const project of rows) {
    const { key } = getProjectHealth(project, summarizeTasks(project.tasks, now), now);
    if (key === project.state) continue;
    await client.query('INSERT INTO private.project_states (project_id, state) VALUES ($1, $2) ON CONFLICT (project_id) DO UPDATE SET state = $2, changed_at = now()', [project.id, key]);
    if (project.state && !['AT_RISK', 'OFF_TRACK'].includes(project.state) && ['AT_RISK', 'OFF_TRACK'].includes(key)) await client.query("INSERT INTO public.workflow_events (event, entity_id) VALUES ('PROJECT_AT_RISK', $1)", [project.id]);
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
      const { rows: [run] } = await client.query(
        'INSERT INTO public.workflow_runs (workflow_id, event_id, definition, event, entity_id, data, chain) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (workflow_id, event_id) DO NOTHING RETURNING id',
        [workflow.id, event.id, JSON.stringify({ ...asSteps(workflow.live), version: workflow.version }), event.event, event.entity_id, JSON.stringify(event.data), [...event.chain, workflow.id]]);
      if (run) await addStep(client, run.id, { kind: 'TRIGGER', status: 'DONE', title: describeTrigger(workflow.live) });
    }
    await client.query('UPDATE public.workflow_events SET processed_at = now(), data = CASE WHEN event = ANY($2) THEN \'{}\' ELSE data END WHERE id = $1', [event.id, FROM_OUTSIDE]);
  }
  return events.length;
}
const addStep = (client, runId, { kind, status, title, detail = '', step = null, category = null, link = '', ms = null }) => client.query(
  'INSERT INTO public.workflow_run_steps (run_id, kind, step, status, title, detail, category, link, duration_ms) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)', [runId, kind, step, status, title.slice(0, 300), detail.slice(0, 2000), category, link, ms]);
const tellOwner = (client, workflow, runId, title, message) => notify(client, { to: workflow.owner_id, kind: 'automation', type: 'WORKFLOW_PROBLEM', title, message, link: runLink(runId), referenceId: workflow.id });

// ---------------------------------------------------------------------------
// One run
// ---------------------------------------------------------------------------
async function claimRun() {
  const { rows: [run] } = await query(
    `UPDATE public.workflow_runs SET status = 'RUNNING', locked_until = now() + make_interval(mins => ${LOCK_MINUTES}), attempts = attempts + 1, crashes = CASE WHEN status = 'RUNNING' THEN crashes + 1 ELSE 0 END
     WHERE id = (SELECT r.id FROM public.workflow_runs r WHERE r.status IN ('QUEUED', 'WAITING', 'RUNNING') AND r.try_at <= now() AND (r.status <> 'RUNNING' OR r.locked_until < now())
       AND (SELECT count(*) FROM public.workflow_runs o WHERE o.workflow_id = r.workflow_id AND o.status = 'RUNNING' AND o.locked_until >= now()) < ${AT_ONCE} ORDER BY r.try_at, r.created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`);
  return run;
}
/** Changes a run only while it still belongs to this server. `states` are written one by one: a decision of a person may arrive at the same time. */
const changeRun = async (client, run, changes, values = [], states = {}) => {
  const { rows: [saved] } = await client.query(`UPDATE public.workflow_runs SET steps = steps || $3::jsonb, ${changes.includes('locked_until') ? '' : `locked_until = now() + make_interval(mins => ${LOCK_MINUTES})${changes && ', '}`}${changes} WHERE id = $1 AND status = 'RUNNING' AND attempts = $2 RETURNING steps`, [run.id, run.attempts, JSON.stringify(states), ...values]);
  if (!saved) throw new LostRun();
  return saved.steps;
};
/** Another server took over, or somebody cancelled the run. Everything of this transaction is undone. */
class LostRun extends Error {}

/** What steps handed on and what other services sent is only kept while it is needed, or while somebody may repeat the run. */
const finish = async (client, run, status, { title, detail = '', error = status === 'FAILED' ? detail : '' }) => {
  await changeRun(client, run, "status = $4, error = $5, finished_at = now(), locked_until = NULL", [status, error.slice(0, 1000)]);
  if (status !== 'FAILED') await client.query("UPDATE public.workflow_runs SET data = CASE WHEN event = ANY($2) THEN '{}' ELSE data END, steps = (SELECT COALESCE(jsonb_object_agg(key, value - 'text'), '{}') FROM jsonb_each(steps)) WHERE id = $1", [run.id, FROM_OUTSIDE]);
  await addStep(client, run.id, { kind: 'END', status: { FAILED: 'FAILED', SUCCEEDED: 'DONE' }[status] || 'STOPPED', title, detail });
};

/** Names for the timeline: people, departments, projects, groups. */
async function namesFor(client, value) {
  const ids = idsIn(value);
  if (!ids.length) return {};
  const { rows } = await client.query(
    `SELECT id, full_name AS name FROM public.profiles WHERE id = ANY($1::uuid[]) UNION ALL SELECT id, name FROM public.departments WHERE id = ANY($1::uuid[]) UNION ALL SELECT id, name FROM public.projects WHERE id = ANY($1::uuid[])
     UNION ALL SELECT id, name FROM public.chat_groups WHERE id = ANY($1::uuid[]) UNION ALL SELECT id, title FROM public.key_results WHERE id = ANY($1::uuid[])
     UNION ALL SELECT id, COALESCE(NULLIF(title, ''), name) FROM public.mcp_tools WHERE id = ANY($1::uuid[])`, [ids]);
  return Object.fromEntries(rows.map(({ id, name }) => [id, name]));
}
export const loadNames = (value) => namesFor({ query }, value);

/** Rights are checked at every run, not when the automation was made. */
async function mayRun(client, workflow, owner) {
  if (!owner?.is_active) return false;
  if (workflow.scope === 'PERSONAL' || isManager(owner)) return true;
  return workflow.scope === 'DEPARTMENT' && (await client.query('SELECT 1 FROM public.departments WHERE id = $1 AND manager_id = $2', [workflow.department_id, owner.id])).rows.length > 0;
}

async function execute(run, until) {
  const { definition } = run;
  const { rows: [workflow] } = await query('SELECT * FROM public.workflows WHERE id = $1', [run.workflow_id]);
  const { rows: [owner] } = await query('SELECT * FROM public.profiles WHERE id = $1', [workflow.owner_id]);
  if (workflow.status !== 'ACTIVE') return transaction((client) => finish(client, run, 'CANCELLED', { title: 'Stopped', detail: 'The automation was switched off.' }));
  if (run.crashes >= CRASHES_UNTIL_FAILED) return transaction((client) => finish(client, run, 'FAILED', { title: 'Failed', detail: 'The server stopped several times while it worked on this run.' }));
  if (!await mayRun({ query }, workflow, owner)) {
    return transaction(async (client) => {
      await finish(client, run, 'FAILED', { title: 'Stopped', detail: 'The owner of this automation may not run it any more.' });
      await pause(client, workflow, 'Its owner may not run automations of this kind any more. Somebody else has to take it over.');
    });
  }
  const user = { ...owner, actorKind: 'AUTOMATION' };
  const entity = entityOf(definition.trigger);
  const clock = clockIn((await getWorkspaceSettings()).timezone);
  const load = () => loadFacts(user, entity, run.entity_id, run.data, clock);
  let loaded = await load();
  if (!run.started_at && !await begin(run, workflow, loaded)) return null;

  let states = run.steps;
  for (;;) {
    const id = nextStep(definition, states);
    if (!id) {
      states = await settle(run, workflow, definition, loaded);
      if (!states) return null;
      continue;
    }
    // The rest is done by the next call. Every step so far is saved.
    if (Date.now() > until) return transaction((client) => changeRun(client, run, "status = 'QUEUED', try_at = now(), locked_until = NULL"));
    const step = definition.steps.find((one) => one.id === id);
    states = await STEPS[step.kind]({ run, workflow, definition, step, states, entity, user, clock, loaded });
    if (!states) return null;
    // The record may have changed, for example by this step.
    loaded = await load();
  }
}
/** A step that can run now, or one whose time has come. */
function nextStep(definition, states, now = Date.now()) {
  const { ready, waiting } = whatIsNext(definition, states);
  return waiting.find((id) => states[id].until && Date.parse(states[id].until) <= now) || ready[0];
}

/** The first look: whether the owner can see the record, and whether the automation is within its limit. Returns whether it goes on. */
async function begin(run, workflow, loaded) {
  return transaction(async (client) => {
    if (!loaded) {
      // What a member cannot see is not even mentioned to them.
      if (workflow.scope === 'PERSONAL') await client.query('DELETE FROM public.workflow_runs WHERE id = $1', [run.id]);
      else await finish(client, run, 'SKIPPED', { title: 'Nothing to do', detail: 'The record was deleted, or the owner of the automation may not see it.' });
      return false;
    }
    await client.query('SELECT 1 FROM public.workflows WHERE id = $1 FOR UPDATE', [workflow.id]);
    const { rows: [{ recent, told }] } = await client.query(
      "SELECT count(*) FILTER (WHERE status <> 'SKIPPED' AND started_at IS NOT NULL)::int AS recent, COALESCE(bool_or(error = 'LIMIT'), false) AS told FROM public.workflow_runs WHERE workflow_id = $1 AND created_at > now() - interval '1 hour'", [workflow.id]);
    await changeRun(client, run, 'subject = $4, link = $5, started_at = now()', [String(loaded.words.name ?? '').slice(0, 200), loaded.path]);
    if (recent < run.definition.settings.hourlyLimit) return true;
    await finish(client, run, 'SKIPPED', { title: 'The limit is reached', detail: `It ran ${recent} times in the last hour.`, error: 'LIMIT' });
    if (!told) await tellOwner(client, workflow, run.id, `"${workflow.name}" reached its limit`, `It ran ${recent} times in the last hour. Further starts are skipped until the hour is over.`);
    return false;
  });
}

/** Nothing can go on right now: the run waits or is over. Looks again under a lock, because a decision may have arrived. */
async function settle(run, workflow, definition, loaded) {
  return transaction(async (client) => {
    const states = await changeRun(client, run, '');
    if (nextStep(definition, states)) return states;
    const { waiting } = whatIsNext(definition, states);
    if (waiting.length) {
      const times = waiting.map((id) => states[id].until).filter(Boolean).sort();
      await changeRun(client, run, "status = $4, try_at = COALESCE($5::timestamptz, 'infinity'), locked_until = NULL", [waiting.some((id) => states[id].tries) ? 'QUEUED' : 'WAITING', times[0] || null]);
      return null;
    }
    const done = definition.steps.filter(({ id }) => states[id]?.state === 'DONE');
    const isRejected = done.some(({ id, kind }) => kind === 'APPROVAL' && states[id].way === 'rejected');
    if (done.some(({ kind }) => kind === 'ACTION')) {
      await finish(client, run, 'SUCCEEDED', { title: 'Finished' });
      if (definition.settings.tells === 'ALWAYS') await notify(client, { to: workflow.owner_id, kind: 'automation', type: 'WORKFLOW_DONE', title: `"${definition.name}" ran`, message: loaded?.words.name || run.subject, link: runLink(run.id), referenceId: workflow.id });
    } else await finish(client, run, isRejected ? 'CANCELLED' : 'SKIPPED', isRejected ? { title: 'Not approved' } : { title: 'Nothing to do', detail: 'No way with an action was taken.' });
    return null;
  });
}

const STEPS = {
  async BRANCH({ run, step, states, entity, user, loaded }) {
    if (!loaded) return failed(arguments[0], gone());
    const names = await loadNames(step.ways);
    const checked = [];
    let taken = 'else';
    for (const way of step.ways) {
      const { passed, groups } = evaluateConditions(way.conditions, finder(loaded, states, 'facts'), user.id);
      checked.push(...(step.ways.length > 1 ? [`${way.name}:`] : []), ...groups.flatMap(({ rules }) => rules).map((rule) => `${rule.passed ? 'Yes' : 'No'}: ${describeRule(rule, entity, names)}`));
      if (passed) { taken = way.id; break; }
    }
    return transaction(async (client) => {
      const saved = await changeRun(client, run, '', [], { [step.id]: { state: 'DONE', way: taken } });
      await addStep(client, run.id, { kind: 'BRANCH', step: step.id, status: 'DONE', title: `Condition: ${wayName(step, taken)}`, detail: checked.join('\n') });
      return saved;
    });
  },

  async DELAY({ run, step, states }) {
    const isOver = states[step.id]?.state === 'WAITING';
    const until = new Date(Date.now() + step.config.amount * { MINUTES: 60_000, HOURS: 3_600_000, DAYS: 86_400_000 }[step.config.unit]).toISOString();
    return transaction(async (client) => {
      const saved = await changeRun(client, run, '', [], { [step.id]: isOver ? { state: 'DONE', way: 'then' } : { state: 'WAITING', until } });
      await addStep(client, run.id, { kind: 'DELAY', step: step.id, status: isOver ? 'DONE' : 'WAITING', title: isOver ? 'The wait is over' : describeStep(step) });
      return saved;
    });
  },

  async APPROVAL({ run, definition, step, user, loaded }) {
    if (!loaded) return failed(arguments[0], gone());
    return transaction(async (client) => {
      const request = await insertRequest(client, user, {
        kind: 'WORKFLOW', subjectId: run.id, title: `Automation: ${definition.name}`, projectId: loaded.record.projectId || null, departmentId: loaded.record.departmentId || null, stages: [{ approver: step.config.approver }],
        description: [step.config.text, `Started by: ${loaded.words.name}`, describeWorkflow(definition, await namesFor(client, definition))].filter(Boolean).join('\n\n')
      });
      const saved = await changeRun(client, run, '', [], { [step.id]: { state: 'WAITING', requestId: request.id } });
      await addStep(client, run.id, { kind: 'APPROVAL', step: step.id, status: 'WAITING', title: `Waits for ${APPROVERS[step.config.approver]}`, link: `/requests?request=${request.id}` });
      return saved;
    });
  },

  async ACTION({ run, workflow, step, states, entity, user, clock, loaded }) {
    const { type, config } = step;
    const started = Date.now();
    const title = describeStep(step, entity, await loadNames(config));
    try {
      if (!loaded) throw gone();
      const plan = await RUNNERS[type]({ config, loaded, client: { query }, user, workflow, timeZone: clock.timeZone, today: clock.today, run, step: step.id, fill: fillWith(finder(loaded, states, 'words')) });
      const made = await plan.before?.();
      return await transaction(async (client) => {
        const saved = await changeRun(client, run, '', [], { [step.id]: { state: 'DONE', way: 'then', ...(made?.output !== undefined && { text: String(made.output).slice(0, 8000) }) } });
        // The triggers of the database see which automations are at work, so none starts itself again.
        await client.query("SELECT set_config('teamsinc.workflow_chain', $1, true), set_config('statement_timeout', '10000', true)", [run.chain.join(',')]);
        const result = await (plan.asServer ? plan.run(null, client) : writeAs(client, user, (sql) => plan.run(sql, client)));
        const link = typeof result?.link === 'string' ? result.link : result?.link?.kind === 'task' ? `/tasks/${result.link.id}` : result?.link?.to || '';
        await addStep(client, run.id, { kind: 'ACTION', step: step.id, status: 'DONE', title, detail: made?.detail || plan.detail || '', link, ms: Date.now() - started });
        return saved;
      });
    } catch (err) {
      if (err instanceof LostRun) throw err;
      return failed(arguments[0], err, title, Date.now() - started);
    }
  }
};
const gone = () => Object.assign(new Error('The record was deleted in the meantime, or the owner of the automation may not see it any more.'), { statusCode: 409 });

const PERMANENT_CODES = ['42501', '23503', '23514', '23505', '22P02', 'P0001'];
/** What a person has to correct does not get better by trying again: wrong input, missing rights, a deleted record. */
const isPermanent = (err) => Boolean(err.isForModel || (err.statusCode >= 400 && err.statusCode < 500 && ![408, 425, 429].includes(err.statusCode)) || PERMANENT_CODES.includes(err.code));
const categoryOf = (err) => (err.statusCode === 403 || err.code === '42501' ? 'NOT_ALLOWED' : err.isForModel || err.statusCode === 400 ? 'INPUT' : [404, 409].includes(err.statusCode) || ['23503', '23505'].includes(err.code) ? 'RECORD' : [429, 502, 503, 504].includes(err.statusCode) ? 'SERVICE' : 'OTHER');

/** Tries again later, takes the way "If it fails", or ends the run. Returns the states when it goes on. */
async function failed({ run, workflow, definition, step, states }, err, title = describeStep(step), ms = null) {
  const reason = err.isForModel || err.statusCode ? err.message : sanitizeDbErrorMessage(err);
  if (!err.isForModel && !err.statusCode) console.error(`[Automations] ${workflow.id} step ${step.id} failed:`, reason);
  const tries = (states[step.id]?.tries || 0) + 1;
  const note = { kind: step.kind, step: step.id, title, category: categoryOf(err), ms };
  return transaction(async (client) => {
    if (!isPermanent(err) && tries <= definition.settings.maxRetries) {
      const minutes = RETRY_MINUTES[Math.min(tries, RETRY_MINUTES.length) - 1];
      const saved = await changeRun(client, run, '', [], { [step.id]: { state: 'WAITING', tries, until: new Date(Date.now() + minutes * 60_000).toISOString() } });
      await addStep(client, run.id, { ...note, status: 'RETRY', detail: `${reason} It tries again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.` });
      return saved;
    }
    await addStep(client, run.id, { ...note, status: 'FAILED', detail: reason });
    if (step.next.failed?.length) return changeRun(client, run, '', [], { [step.id]: { state: 'DONE', way: 'failed', text: reason } });
    // Without a state this step comes again when somebody repeats the run.
    await client.query('UPDATE public.workflow_runs SET steps = steps - $2::text WHERE id = $1', [run.id, step.id]);
    await finish(client, run, 'FAILED', { title: 'Failed', detail: reason });
    const { rows: recent } = await client.query("SELECT status FROM public.workflow_runs WHERE workflow_id = $1 AND status IN ('SUCCEEDED', 'FAILED') ORDER BY finished_at DESC LIMIT $2", [workflow.id, FAILURES_UNTIL_PAUSE]);
    if (recent.length === FAILURES_UNTIL_PAUSE && recent.every(({ status }) => status === 'FAILED')) await pause(client, workflow, `It failed ${FAILURES_UNTIL_PAUSE} times in a row. The last reason: ${reason}`);
    else if (definition.settings.tells !== 'NEVER') await tellOwner(client, workflow, run.id, `"${workflow.name}" failed`, reason);
    return null;
  });
}
export async function pause(client, workflow, reason) {
  await client.query("UPDATE public.workflows SET status = 'PAUSED', paused_reason = $2, updated_at = now() WHERE id = $1 AND status = 'ACTIVE'", [workflow.id, reason.slice(0, 1000)]);
  await record(client, null, 'workflow.paused', 'workflow', workflow.id, { reason: reason.slice(0, 300) });
  const { rows: leaders } = await client.query("SELECT id FROM public.profiles WHERE is_active AND (id = $1 OR (role = 'FOUNDER' AND $2 <> 'PERSONAL'))", [workflow.owner_id, workflow.scope]);
  await notify(client, { to: leaders.map(({ id }) => id), kind: 'automation', type: 'WORKFLOW_PAUSED', title: `"${workflow.name}" was paused`, message: reason, link: `/automation?workflow=${workflow.id}`, referenceId: workflow.id });
}

onDecision('WORKFLOW', async (client, { request, outcome, user, note }) => {
  if (outcome === 'RESUBMITTED' || outcome === 'CHANGES_REQUESTED') return;
  const { rows: [run] } = await client.query("SELECT id, status, steps FROM public.workflow_runs WHERE id = $1 AND status IN ('QUEUED', 'WAITING', 'RUNNING', 'FAILED') FOR UPDATE", [request.subject_id]);
  const [step] = Object.entries(run?.steps || {}).find(([, { state, requestId }]) => state === 'WAITING' && requestId === request.id) || [];
  if (!step) return;
  const isApproved = outcome === 'APPROVED';
  await addStep(client, run.id, { kind: 'APPROVAL', step, status: isApproved ? 'DONE' : 'STOPPED', title: { APPROVED: `Approved by ${user.full_name}`, REJECTED: `Rejected by ${user.full_name}`, CANCELLED: 'The approval was cancelled' }[outcome], detail: note || '' });
  // A server that works on another way of this run finds the decision when it looks for the next step.
  await client.query("UPDATE public.workflow_runs SET steps = steps || $2::jsonb, status = CASE WHEN status = 'WAITING' THEN 'QUEUED' ELSE status END, try_at = CASE WHEN status IN ('WAITING', 'QUEUED') THEN now() ELSE try_at END WHERE id = $1", [run.id, JSON.stringify({ [step]: { state: 'DONE', way: isApproved ? 'approved' : 'rejected' } })]);
  await client.query('SELECT private.wake_automations()');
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
      await execute(run, until);
    } catch (err) {
      // Any other failure is one outside of a step, for example of the database. The lock runs out and the run is tried again, a few times.
      if (!(err instanceof LostRun)) throw err;
    }
  }
  return { events, runs };
}
