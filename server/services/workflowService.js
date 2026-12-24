/** Automations as people manage them. Only the Founder and Admins; whoever saves or switches one on becomes its owner, and it runs with their rights. */
import { ACTIONS, entityOf, TEMPLATES } from '../../src/utils/workflowCatalog.js';
import { checkWorkflow, describeAction, describeWorkflow, evaluateConditions } from '../../src/utils/workflowRules.js';
import { readAs, transaction } from '../db.js';
import { readChoice, readId, readLimit } from '../utils/fields.js';
import { httpError } from '../utils/httpError.js';
import { todayIn } from '../utils/workdays.js';
import { canSendMail } from './mailService.js';
import { cancelRequestIn } from './requestService.js';
import { fillWith } from './workflowActions.js';
import { loadNames } from './workflowEngine.js';
import { loadFacts } from './workflowFacts.js';
import { getWorkspaceSettings, historyOf, isManager, person, record } from './workspaceService.js';

const requireManager = (user) => { if (!isManager(user)) throw httpError(403, 'Only the Founder and Admins manage automations.'); };

const SELECT_WORKFLOWS = `SELECT w.id, w.name, w.description, w.status, w.trigger, w.trigger_config AS "triggerConfig", w.conditions, w.actions, w.settings, w.version, w.activated_at AS "activatedAt", w.paused_reason AS "pausedReason", w.updated_at AS "updatedAt", ${person('o')} AS owner,
    (SELECT json_build_object('total', count(*), 'done', count(*) FILTER (WHERE r.status = 'SUCCEEDED'), 'failed', count(*) FILTER (WHERE r.status = 'FAILED'), 'last', max(r.created_at)) FROM public.workflow_runs r WHERE r.workflow_id = w.id AND r.created_at > now() - interval '30 days') AS runs
  FROM public.workflows w LEFT JOIN public.profiles o ON o.id = w.owner_id`;
const withText = async (workflow) => ({ ...workflow, explanation: describeWorkflow(workflow, await loadNames([workflow.conditions, workflow.actions])) });

export async function listWorkflows(user, { search } = {}) {
  requireManager(user);
  const rows = await readAs(user, (run) => run(`${SELECT_WORKFLOWS} WHERE $1::text IS NULL OR strpos(lower(w.name || ' ' || w.description), lower($1)) > 0 ORDER BY (w.status = 'ACTIVE') DESC, w.updated_at DESC LIMIT 200`, [search || null]));
  return Promise.all(rows.map(withText));
}
export async function getWorkflow(user, id) {
  requireManager(user);
  const [workflow] = await readAs(user, (run) => run(`${SELECT_WORKFLOWS} WHERE w.id = $1`, [readId(id, 'The automation', { required: true })]));
  if (!workflow) throw httpError(404, 'This automation does not exist.');
  return { ...await withText(workflow), history: await historyOf('workflow', id) };
}

/** Everything that has to be right before an automation runs, also what only the server knows. */
async function problemsOf(workflow, problems) {
  const found = [...problems];
  if (workflow.actions.some(({ type }) => ACTIONS[type]?.integration === 'email') && !canSendMail()) found.push('Email is not set up on the server, so this automation cannot send one.');
  const wanted = JSON.stringify([workflow.conditions, workflow.actions]).match(/[0-9a-f]{8}-[0-9a-f-]{27}/gi) || [];
  const names = await loadNames(wanted);
  // The first half of a goal result is the goal itself, which has no entry in the names.
  const goals = new Set(workflow.actions.filter(({ type }) => type === 'update_goal').map(({ config }) => String(config.goalResult).split(':')[0]));
  if (wanted.some((id) => !names[id] && !goals.has(id))) found.push('It uses a person, department, project or group that does not exist any more.');
  return found;
}
const refuse = (problems) => { if (problems.length) throw httpError(400, problems[0]); };

/** Checks without saving, for the builder and the Copilot. */
export async function checkInput(user, input) {
  requireManager(user);
  const { workflow, problems } = checkWorkflow(input);
  const isReadable = workflow.trigger && workflow.actions.every(({ type }) => type);
  return { workflow, problems: await problemsOf(workflow, problems), explanation: isReadable ? describeWorkflow(workflow, await loadNames([workflow.conditions, workflow.actions])) : '' };
}

export async function saveWorkflow(user, id, input) {
  requireManager(user);
  const { workflow, problems } = checkWorkflow(input);
  // A draft may be unfinished, but it needs a name, a start and actions that exist.
  if (workflow.name.length < 3 || !workflow.trigger || !workflow.actions.length || workflow.actions.some(({ type }) => !type)) refuse(problems);
  const allProblems = await problemsOf(workflow, problems);
  const values = [workflow.name, workflow.description, workflow.trigger, ...[workflow.triggerConfig, workflow.conditions, workflow.actions, workflow.settings].map((value) => JSON.stringify(value)), user.id];
  const savedId = await transaction(async (client) => {
    if (!id) {
      const { rows: [created] } = await client.query('INSERT INTO public.workflows (name, description, trigger, trigger_config, conditions, actions, settings, owner_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id', values);
      await record(client, user, 'workflow.created', 'workflow', created.id, { name: workflow.name });
      return created.id;
    }
    const { rows: [current] } = await client.query('SELECT status, version FROM public.workflows WHERE id = $1 FOR UPDATE', [readId(id, 'The automation', { required: true })]);
    if (!current) throw httpError(404, 'This automation does not exist any more.');
    if (input.version !== undefined && input.version !== current.version) throw httpError(409, 'Somebody else changed this automation in the meantime. Open it again.');
    if (current.status === 'ACTIVE') refuse(allProblems);
    await client.query('UPDATE public.workflows SET name = $1, description = $2, trigger = $3, trigger_config = $4, conditions = $5, actions = $6, settings = $7, owner_id = $8, version = version + 1, activated_at = CASE WHEN status = \'ACTIVE\' THEN now() END, updated_at = now() WHERE id = $9', [...values, id]);
    await record(client, user, 'workflow.changed', 'workflow', id, { name: workflow.name, version: current.version + 1 });
    return id;
  });
  return getWorkflow(user, savedId);
}

/** Switches it on or off inside a transaction of the caller, who checked the automation before. */
export async function switchStatus(client, user, id, status) {
  requireManager(user);
  const next = readChoice(status, ['ACTIVE', 'PAUSED'], 'The status');
  const { rows: [row] } = await client.query('SELECT name, status FROM public.workflows WHERE id = $1 FOR UPDATE', [readId(id, 'The automation', { required: true })]);
  if (!row) throw httpError(404, 'This automation does not exist.');
  if (row.status === next) throw httpError(409, `This automation is ${next === 'ACTIVE' ? 'on' : 'paused'} already.`);
  await client.query("UPDATE public.workflows SET status = $2, activated_at = CASE WHEN $2 = 'ACTIVE' THEN now() END, owner_id = CASE WHEN $2 = 'ACTIVE' THEN $3 ELSE owner_id END, paused_reason = '', updated_at = now() WHERE id = $1", [id, next, user.id]);
  await record(client, user, next === 'ACTIVE' ? 'workflow.activated' : 'workflow.paused', 'workflow', id, { name: row.name });
}
export async function setStatus(user, id, status) {
  requireManager(user);
  // The checks read names on their own connection, so they come before the transaction.
  if (status === 'ACTIVE') { const current = await getWorkflow(user, id); refuse((await checkInput(user, current)).problems); }
  await transaction((client) => switchStatus(client, user, id, status));
  return getWorkflow(user, id);
}
export async function duplicateWorkflow(user, id) {
  const original = await getWorkflow(user, id);
  return saveWorkflow(user, null, { ...original, name: `${original.name.slice(0, 110)} (copy)` });
}
export async function deleteWorkflow(user, id) {
  const { name } = await getWorkflow(user, id);
  await transaction(async (client) => {
    const { rows } = await client.query("SELECT request_id FROM public.workflow_runs WHERE workflow_id = $1 AND status = 'WAITING' AND request_id IS NOT NULL", [id]);
    for (const { request_id: requestId } of rows) await closeRequest(client, requestId);
    await client.query('DELETE FROM public.workflows WHERE id = $1', [id]);
    await record(client, user, 'workflow.deleted', 'workflow', id, { name });
  });
}
const closeRequest = async (client, requestId) => {
  const { rows: [requester] } = await client.query('SELECT p.* FROM public.requests r JOIN public.profiles p ON p.id = r.requester_id WHERE r.id = $1', [requestId]);
  if (requester) await cancelRequestIn(client, requester, requestId);
};

/** Shows what would happen with the newest record of that kind. Changes nothing. */
const NEWEST = {
  TASK: 'SELECT id FROM public.tasks ORDER BY updated_at DESC LIMIT 1', PROJECT: 'SELECT id FROM public.projects ORDER BY updated_at DESC LIMIT 1', PERSON: 'SELECT id FROM public.profiles WHERE is_active ORDER BY created_at DESC LIMIT 1', MEETING: 'SELECT id FROM public.meetings ORDER BY start_time DESC LIMIT 1', REQUEST: 'SELECT id FROM public.requests ORDER BY submitted_at DESC LIMIT 1',
  BUG: 'SELECT id FROM public.bug_reports ORDER BY created_at DESC LIMIT 1', INCIDENT: 'SELECT id FROM public.incidents ORDER BY created_at DESC LIMIT 1', ARTICLE: 'SELECT id FROM public.kb_articles WHERE published_at IS NOT NULL ORDER BY published_at DESC LIMIT 1', LEAVE: 'SELECT id FROM public.leaves ORDER BY created_at DESC LIMIT 1', TIMESHEET: 'SELECT id FROM public.timesheets ORDER BY submitted_at DESC LIMIT 1',
  GOAL: 'SELECT id FROM public.goals ORDER BY created_at DESC LIMIT 1'
};
export async function tryWorkflow(user, input) {
  const { workflow, problems, explanation } = await checkInput(user, input);
  if (problems.length) return { problems, explanation };
  const entity = entityOf(workflow.trigger);
  const [found] = entity === 'SCHEDULE' ? [{ id: null }] : await readAs(user, (run) => run(NEWEST[entity]));
  if (!found) return { problems, explanation, subject: null };
  const loaded = await loadFacts(user, entity, found.id, {}, todayIn((await getWorkspaceSettings()).timezone));
  if (!loaded) return { problems, explanation, subject: null };
  const names = await loadNames([workflow.conditions, workflow.actions]);
  const fill = fillWith(loaded.words);
  const { passed } = evaluateConditions(workflow.conditions, loaded.facts);
  return { problems, explanation, subject: loaded.words.name, passed, actions: workflow.actions.map(({ type, config }) => ({ title: describeAction({ type, config: { ...config, title: config.title && fill(config.title) } }, entity, names), text: config.text ? fill(config.text) : (config.items || []).map(fill).join('\n') })) };
}

// ---------------------------------------------------------------------------
// Runs and reports
// ---------------------------------------------------------------------------
const SELECT_RUNS = `SELECT r.id, r.status, r.subject, r.link, r.error, r.attempts, r.created_at AS "createdAt", r.finished_at AS "finishedAt", r.try_at AS "tryAt", r.request_id AS "requestId", json_build_object('id', w.id, 'name', w.name) AS workflow FROM public.workflow_runs r JOIN public.workflows w ON w.id = r.workflow_id`;
const RUN_STATUS = ['QUEUED', 'RUNNING', 'WAITING', 'SUCCEEDED', 'SKIPPED', 'FAILED', 'CANCELLED'];
export async function listRuns(user, { workflow, status, limit = 100 } = {}) {
  requireManager(user);
  return readAs(user, (run) => run(`${SELECT_RUNS} WHERE ($1::uuid IS NULL OR r.workflow_id = $1) AND ($2::text IS NULL OR r.status = $2) ORDER BY r.created_at DESC LIMIT ${readLimit(limit, 100, 200)}`, [readId(workflow, 'The automation'), status ? readChoice(status, RUN_STATUS, 'The status') : null]));
}
export async function getRun(user, id) {
  requireManager(user);
  const runId = readId(id, 'The run', { required: true });
  const found = await readAs(user, async (run) => {
    const [row] = await run(`${SELECT_RUNS.replace('r.id,', 'r.id, r.definition,')} WHERE r.id = $1`, [runId]);
    return row && { ...row, steps: await run('SELECT id::int, kind, position, status, title, detail, link, duration_ms AS "durationMs", created_at AS "at" FROM public.workflow_run_steps WHERE run_id = $1 ORDER BY id', [runId]) };
  });
  if (!found) throw httpError(404, 'This run does not exist any more.');
  return found;
}
export async function cancelRun(user, id) {
  await getRun(user, id);
  await transaction(async (client) => {
    const { rows: [run] } = await client.query("UPDATE public.workflow_runs SET status = 'CANCELLED', finished_at = now(), locked_until = NULL WHERE id = $1 AND status IN ('QUEUED', 'WAITING', 'RUNNING') RETURNING request_id, workflow_id", [id]);
    if (!run) throw httpError(409, 'This run is over already.');
    if (run.request_id) await closeRequest(client, run.request_id);
    await client.query("INSERT INTO public.workflow_run_steps (run_id, kind, status, title) VALUES ($1, 'END', 'STOPPED', $2)", [id, `Cancelled by ${user.full_name}`]);
    await record(client, user, 'workflow.run_cancelled', 'workflow', run.workflow_id, { run: id });
  });
  return getRun(user, id);
}
/** Continues a failed run with the action that failed. What is done stays done. */
export async function repeatRun(user, id) {
  await getRun(user, id);
  await transaction(async (client) => {
    const { rows: [run] } = await client.query("UPDATE public.workflow_runs r SET status = 'QUEUED', attempts = 0, error = '', finished_at = NULL, try_at = now() FROM public.workflows w WHERE r.id = $1 AND r.status = 'FAILED' AND w.id = r.workflow_id AND w.status = 'ACTIVE' RETURNING r.workflow_id", [id]);
    if (!run) throw httpError(409, 'Only a failed run of an automation that is switched on can be repeated.');
    await record(client, user, 'workflow.run_repeated', 'workflow', run.workflow_id, { run: id });
    await client.query('SELECT private.wake_automations()');
  });
  return getRun(user, id);
}

/** Reports that were sent to the person. The Founder and Admins see all. */
export const listReports = (user) => readAs(user, (run) => run('SELECT id, title, created_at AS "createdAt" FROM public.workflow_reports ORDER BY created_at DESC LIMIT 100'));
export async function getReport(user, id) {
  const [report] = await readAs(user, (run) => run('SELECT id, title, body, created_at AS "createdAt" FROM public.workflow_reports WHERE id = $1', [readId(id, 'The report', { required: true })]));
  if (!report) throw httpError(404, 'This report does not exist or was not sent to you.');
  return report;
}

/** What the builder offers to choose from. Groups and goals are the ones this person can use. */
export async function getOptions(user) {
  requireManager(user);
  return readAs(user, async (run) => ({
    canSendMail: canSendMail(), templates: TEMPLATES,
    people: await run('SELECT id, full_name AS name FROM public.profiles WHERE is_active ORDER BY full_name'), departments: await run('SELECT id, name FROM public.departments ORDER BY name'), projects: await run("SELECT id, name FROM public.projects WHERE status <> 'CANCELLED' ORDER BY name"),
    groups: await run('SELECT g.id, g.name FROM public.chat_groups g JOIN public.chat_group_members m ON m.group_id = g.id WHERE m.user_id = public.current_profile_id() ORDER BY g.name'),
    goalResults: await run("SELECT g.id || ':' || r.id AS id, g.title || ': ' || r.title AS name FROM public.goals g JOIN public.key_results r ON r.goal_id = g.id WHERE g.status = 'ACTIVE' AND r.kind IN ('NUMERIC', 'PERCENT', 'MANUAL') ORDER BY g.title, r.sort_order LIMIT 200")
  }));
}
