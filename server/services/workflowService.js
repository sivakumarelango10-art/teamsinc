/**
 * Automations as people manage them. Everybody can make personal ones, the manager of a department some for the department, the Founder
 * and Admins some for the workspace. The database decides who sees which (048). What runs is the published version, with the rights of
 * whoever published it, so nobody can borrow the rights of somebody else by editing.
 */
import crypto from 'node:crypto';
import { nextStarts } from '../../src/utils/schedule.js';
import { ACTIONS, entityOf, TEMPLATES, TRIGGER_SERVICES } from '../../src/utils/workflowCatalog.js';
import { whatIsNext } from '../../src/utils/workflowGraph.js';
import { checkWorkflow, describeAction, describeStep, describeWorkflow, evaluateConditions, idsIn, wordsIn } from '../../src/utils/workflowRules.js';
import { query, readAs, transaction } from '../db.js';
import { readChoice, readId, readLimit, readNumber } from '../utils/fields.js';
import { httpError } from '../utils/httpError.js';
import { findConnection } from './connectorService.js';
import { canSendMail } from './mailService.js';
import { checkToolInput, listTools } from './mcpService.js';
import { cancelRequestIn } from './requestService.js';
import { fillWith } from './workflowActions.js';
import { clockIn, loadNames } from './workflowEngine.js';
import { finder, loadFacts } from './workflowFacts.js';
import { getWorkspaceSettings, historyOf, isManager, person, record } from './workspaceService.js';

const SCOPES = ['PERSONAL', 'DEPARTMENT', 'WORKSPACE'];
/** What one member can have, so a few people cannot use up the server for everybody. */
const LIMITS = { active: 20, hourly: 30 };

const SELECT_WORKFLOWS = `SELECT w.id, w.scope, w.department_id AS "departmentId", d.name AS department, w.status, w.revision, w.version, w.draft, w.live, w.draft IS DISTINCT FROM w.live AS "hasChanges", w.activated_at AS "activatedAt", w.paused_reason AS "pausedReason", w.updated_at AS "updatedAt", ${person('o')} AS owner,
    (SELECT json_build_object('total', count(*), 'done', count(*) FILTER (WHERE r.status = 'SUCCEEDED'), 'failed', count(*) FILTER (WHERE r.status = 'FAILED'), 'last', max(r.created_at)) FROM public.workflow_runs r WHERE r.workflow_id = w.id AND r.created_at > now() - interval '30 days') AS runs
  FROM public.workflows w LEFT JOIN public.profiles o ON o.id = w.owner_id LEFT JOIN public.departments d ON d.id = w.department_id`;
/** The draft is what people work on. `explanation` tells what runs now, or would run. */
const shape = ({ draft, live, ...row }, names) => ({ ...checkWorkflow(draft).workflow, ...row, hasChanges: Boolean(live) && row.hasChanges, explanation: describeWorkflow(live || draft, names) });

export async function listWorkflows(user, { search } = {}) {
  const rows = await readAs(user, (run) => run(`${SELECT_WORKFLOWS} WHERE $1::text IS NULL OR strpos(lower(w.name || ' ' || w.description), lower($1)) > 0 ORDER BY (w.status = 'ACTIVE') DESC, w.updated_at DESC LIMIT 200`, [search || null]));
  const names = await loadNames(rows.map(({ draft, live }) => live || draft));
  return rows.map((row) => shape(row, names));
}
const readRow = async (user, id) => {
  const [row] = await readAs(user, (run) => run(`${SELECT_WORKFLOWS} WHERE w.id = $1`, [readId(id, 'The automation', { required: true })]));
  if (!row) throw httpError(404, 'This automation does not exist, or it belongs to somebody else.');
  return row;
};
export async function getWorkflow(user, id) {
  const row = await readRow(user, id);
  const { timezone } = await getWorkspaceSettings();
  const [versions, { rows: [hook] }, history] = await Promise.all([
    readAs(user, (run) => run(`SELECT v.version, v.published_at AS "publishedAt", ${person('p')} AS by FROM public.workflow_versions v LEFT JOIN public.profiles p ON p.id = v.published_by WHERE v.workflow_id = $1 ORDER BY v.version DESC LIMIT 50`, [id])),
    query('SELECT created_at AS "createdAt", last_used_at AS "lastUsedAt" FROM private.workflow_hooks WHERE workflow_id = $1', [id]), historyOf('workflow', id)
  ]);
  const names = await loadNames([row.draft, row.live]);
  return { ...shape(row, names), names, versions, hook: hook || null, history, nextStarts: row.status === 'ACTIVE' && row.live.trigger === 'SCHEDULE' ? nextStarts(row.live.triggerConfig, timezone) : [] };
}

/** Who may have an automation of this kind. */
async function requireScope(client, user, scope, departmentId) {
  if (scope === 'PERSONAL' || isManager(user)) return;
  if (scope === 'WORKSPACE') throw httpError(403, 'Only the Founder and Admins make automations for everybody.');
  if (!(await client.query('SELECT 1 FROM public.departments WHERE id = $1 AND manager_id = $2', [departmentId, user.id])).rows.length) throw httpError(403, 'Only the manager of a department makes automations for it.');
}
const readScope = (user, input) => {
  const scope = readChoice(input.scope || undefined, SCOPES, 'The kind of automation', isManager(user) ? 'WORKSPACE' : 'PERSONAL');
  return { scope, departmentId: scope === 'DEPARTMENT' ? readId(input.departmentId, 'The department', { required: true }) : null };
};

/** Everything that has to be right before an automation runs, also what only the server knows about this person. */
async function problemsOf(user, { scope }, workflow, problems) {
  const found = [...problems];
  const actions = workflow.steps.filter(({ kind }) => kind === 'ACTION');
  if (actions.some(({ type }) => ACTIONS[type]?.integration === 'email') && !canSendMail()) found.push('Email is not set up on the server, so this automation cannot send one.');
  for (const [service, right] of new Map([TRIGGER_SERVICES[workflow.trigger], ...actions.map(({ type }) => ACTIONS[type]?.integration)].filter(Array.isArray).map((one) => [one.join(), one])).values()) {
    try { await findConnection(user, service, right); } catch (err) { if (!err.statusCode) throw err; found.push(err.message); }
  }
  const usedTools = actions.filter(({ type, config }) => type === 'mcp_tool' && config.toolId);
  const tools = usedTools.length ? await listTools(user) : [];
  for (const { config } of usedTools) {
    const tool = tools.find(({ id }) => id === config.toolId);
    if (!tool) found.push('It uses a tool of an MCP server that is switched off, or that you may not use.');
    else if (tool.needsConfirmation) found.push(`"${tool.title || tool.name}" needs a confirmation each time, so an automation cannot use it.`);
    else if (!wordsIn(config.input).length) { try { checkToolInput(tool, JSON.parse(config.input || '{}')); } catch (err) { if (!err.statusCode) throw err; found.push(err.message); } }
  }
  if (!isManager(user)) {
    for (const type of new Set(actions.map((action) => action.type))) if (ACTIONS[type]?.roles && !ACTIONS[type].roles.includes(user.role)) found.push(`"${ACTIONS[type].label}" is only for the Founder and Admins.`);
    if (scope === 'PERSONAL' && actions.some(({ type, config }) => ['notify', 'create_report'].includes(type) && config.people.some((one) => one !== 'me' && one !== user.id))) found.push('A personal automation sends notifications and reports only to you. Use a private message for somebody else.');
    if (workflow.settings.hourlyLimit > LIMITS.hourly) found.push(`At most ${LIMITS.hourly} runs in an hour.`);
  }
  const wanted = idsIn([workflow.steps, workflow.triggerConfig]);
  const names = await loadNames(wanted);
  // The first half of a goal result is the goal itself, which has no entry in the names.
  const goals = new Set(actions.filter(({ type }) => type === 'update_goal').map(({ config }) => String(config.goalResult).split(':')[0]));
  if (wanted.some((id) => !names[id] && !goals.has(id))) found.push('It uses a person, department, project or group that does not exist any more.');
  return found;
}
const refuse = (problems) => { if (problems.length) throw httpError(400, problems[0]); };

/** Checks without saving, for the builder and the Copilot. */
export async function checkInput(user, input) {
  const place = readScope(user, input);
  const { workflow, problems } = checkWorkflow(input);
  return { workflow: { ...workflow, ...place }, problems: await problemsOf(user, place, workflow, problems), explanation: workflow.trigger ? describeWorkflow(workflow, await loadNames(workflow.steps)) : '' };
}

/** Saves the draft. What runs stays as it is until somebody publishes. */
export async function saveWorkflow(user, id, input) {
  const { workflow, problems } = checkWorkflow(input);
  // A draft may have gaps, but it needs a name and a start.
  if (workflow.name.length < 3 || !workflow.trigger) refuse(problems);
  if (id) await readRow(user, id);
  const savedId = await transaction(async (client) => {
    if (!id) {
      const { scope, departmentId } = readScope(user, input);
      await requireScope(client, user, scope, departmentId);
      const { rows: [created] } = await client.query('INSERT INTO public.workflows (name, description, scope, department_id, draft, owner_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', [workflow.name, workflow.description, scope, departmentId, JSON.stringify(workflow), user.id]);
      await record(client, user, 'workflow.created', 'workflow', created.id, { name: workflow.name });
      return created.id;
    }
    const { rows: [current] } = await client.query('SELECT version, revision, scope, department_id FROM public.workflows WHERE id = $1 FOR UPDATE', [id]);
    if (!current) throw httpError(404, 'This automation does not exist any more.');
    if (input.revision !== undefined && input.revision !== current.revision) throw httpError(409, 'Somebody else changed this automation in the meantime. Open it again.');
    // Whom it belongs to is settled as soon as it was on for the first time.
    const place = current.version || !input.scope ? { scope: current.scope, departmentId: current.department_id } : readScope(user, input);
    await requireScope(client, user, place.scope, place.departmentId);
    await client.query('UPDATE public.workflows SET name = $2, description = $3, draft = $4, scope = $5, department_id = $6, revision = revision + 1, updated_at = now() WHERE id = $1', [id, workflow.name, workflow.description, JSON.stringify(workflow), place.scope, place.departmentId]);
    await record(client, user, 'workflow.changed', 'workflow', id, { name: workflow.name });
    return id;
  });
  return getWorkflow(user, savedId);
}

/** Switches it on or off inside a transaction of the caller, who checked the draft before. Switching on publishes what the draft says. */
async function switchStatus(client, user, id, status) {
  const next = readChoice(status, ['ACTIVE', 'PAUSED'], 'The status');
  const { rows: [row] } = await client.query('SELECT *, draft IS DISTINCT FROM live AS "hasChanges" FROM public.workflows WHERE id = $1 FOR UPDATE', [readId(id, 'The automation', { required: true })]);
  if (!row) throw httpError(404, 'This automation does not exist.');
  await requireScope(client, user, row.scope, row.department_id);
  if (next === 'PAUSED') {
    if (row.status !== 'ACTIVE') throw httpError(409, 'This automation is not on.');
    await client.query("UPDATE public.workflows SET status = 'PAUSED', paused_reason = '', updated_at = now() WHERE id = $1", [id]);
    await record(client, user, 'workflow.paused', 'workflow', id, { name: row.name });
    return;
  }
  if (row.status === 'ACTIVE' && !row.hasChanges) throw httpError(409, 'This automation is on already.');
  if (row.scope === 'PERSONAL' && row.owner_id !== user.id) throw httpError(403, 'This automation belongs to somebody else.');
  if (!isManager(user)) {
    const { rows: [{ count }] } = await client.query("SELECT count(*)::int FROM public.workflows WHERE owner_id = $1 AND status = 'ACTIVE' AND id <> $2", [user.id, id]);
    if (count >= LIMITS.active) throw httpError(409, `You have ${count} automations that are on. Pause one first.`);
  }
  const version = row.hasChanges ? row.version + 1 : row.version;
  await client.query("UPDATE public.workflows SET status = 'ACTIVE', live = draft, trigger = draft->>'trigger', trigger_config = draft->'triggerConfig', version = $2, activated_at = now(), owner_id = $3, paused_reason = '', updated_at = now() WHERE id = $1", [id, version, user.id]);
  if (row.hasChanges) await client.query('INSERT INTO public.workflow_versions (workflow_id, version, definition, published_by) SELECT id, version, live, $2 FROM public.workflows WHERE id = $1', [id, user.id]);
  await record(client, user, row.hasChanges ? 'workflow.published' : 'workflow.activated', 'workflow', id, { name: row.name, version });
}
export async function setStatus(user, id, status) {
  const row = await readRow(user, id);
  // The checks read names on their own connection, so they come before the transaction.
  if (status === 'ACTIVE') refuse((await checkInput(user, { ...row.draft, scope: row.scope, departmentId: row.departmentId })).problems);
  await transaction((client) => switchStatus(client, user, id, status));
  return getWorkflow(user, id);
}
/** Puts an older version into the draft. It runs only after it is published again. */
export async function restoreVersion(user, id, version) {
  await readRow(user, id);
  const [found] = await readAs(user, (run) => run('SELECT definition FROM public.workflow_versions WHERE workflow_id = $1 AND version = $2', [id, readNumber(version, 'The version', { min: 1, whole: true, required: true })]));
  if (!found) throw httpError(404, 'This version does not exist.');
  return saveWorkflow(user, id, found.definition);
}
/** A copy belongs to the person who makes it. */
export async function duplicateWorkflow(user, id) {
  const { draft, scope, departmentId } = await readRow(user, id);
  return saveWorkflow(user, null, { ...draft, scope, departmentId, name: `${draft.name.slice(0, 110)} (copy)` });
}
export async function deleteWorkflow(user, id) {
  const { draft: { name }, scope, departmentId } = await readRow(user, id);
  await transaction(async (client) => {
    await requireScope(client, user, scope, departmentId);
    const { rows } = await client.query("SELECT steps FROM public.workflow_runs WHERE workflow_id = $1 AND status IN ('QUEUED', 'WAITING', 'RUNNING', 'FAILED')", [id]);
    for (const { steps } of rows) await closeRequests(client, steps);
    await client.query('DELETE FROM public.workflows WHERE id = $1', [id]);
    await record(client, user, 'workflow.deleted', 'workflow', id, { name });
  });
}
/** Takes back what a run still waits for. */
async function closeRequests(client, steps) {
  for (const { state, requestId } of Object.values(steps)) {
    if (state !== 'WAITING' || !requestId) continue;
    const { rows: [requester] } = await client.query("SELECT p.* FROM public.requests r JOIN public.profiles p ON p.id = r.requester_id WHERE r.id = $1 AND r.status IN ('PENDING', 'CHANGES_REQUESTED')", [requestId]);
    if (requester) await cancelRequestIn(client, requester, requestId);
  }
}

// ---------------------------------------------------------------------------
// Started by another service
// ---------------------------------------------------------------------------
const hashOf = (token) => crypto.createHash('sha256').update(token).digest('hex');
/** A new secret address. The old one stops working. It is shown once, because only its hash is kept. */
export async function renewHook(user, id) {
  const row = await readRow(user, id);
  const token = crypto.randomBytes(32).toString('base64url');
  await transaction(async (client) => {
    await requireScope(client, user, row.scope, row.departmentId);
    await client.query('INSERT INTO private.workflow_hooks (workflow_id, token_hash) VALUES ($1, $2) ON CONFLICT (workflow_id) DO UPDATE SET token_hash = $2, created_at = now(), last_used_at = NULL', [id, hashOf(token)]);
    await record(client, user, 'workflow.hook_renewed', 'workflow', id, { name: row.draft.name });
  });
  return { path: `/api/v1/hooks/${token}` };
}
const HOOK_BYTES = 64_000;
/** Whoever has the address may start the automation, nothing else. `key` keeps a repeated call from starting it twice. */
export async function receiveHook(token, body, key) {
  if (typeof token !== 'string' || !/^[\w-]{43}$/.test(token)) throw httpError(404, 'This address does not exist.');
  const data = JSON.stringify({ data: body ?? {} });
  if (data.length > HOOK_BYTES) throw httpError(413, 'At most 64 KB can be sent.');
  return transaction(async (client) => {
    const { rows: [hook] } = await client.query("UPDATE private.workflow_hooks h SET last_used_at = now() FROM public.workflows w WHERE h.token_hash = $1 AND w.id = h.workflow_id RETURNING w.id, w.status = 'ACTIVE' AND w.trigger = 'WEBHOOK' AS \"isOn\"", [hashOf(token)]);
    if (!hook) throw httpError(404, 'This address does not exist.');
    if (!hook.isOn) throw httpError(409, 'This automation is switched off.');
    const { rowCount } = await client.query("INSERT INTO public.workflow_events (event, workflow_id, data, dedupe_key) VALUES ('WEBHOOK', $1::uuid, $2, 'WEBHOOK:' || $1::text || ':' || $3::text) ON CONFLICT (dedupe_key) DO NOTHING", [hook.id, data, typeof key === 'string' && key ? key.slice(0, 200) : null]);
    if (rowCount) await client.query('SELECT private.wake_automations()');
    return { isRepeated: !rowCount };
  });
}

// ---------------------------------------------------------------------------
// Trying out
// ---------------------------------------------------------------------------
const NEWEST = {
  TASK: 'SELECT id FROM public.tasks ORDER BY updated_at DESC LIMIT 1', PROJECT: 'SELECT id FROM public.projects ORDER BY updated_at DESC LIMIT 1', PERSON: 'SELECT id FROM public.profiles WHERE is_active ORDER BY created_at DESC LIMIT 1', MEETING: 'SELECT id FROM public.meetings ORDER BY start_time DESC LIMIT 1', REQUEST: 'SELECT id FROM public.requests ORDER BY submitted_at DESC LIMIT 1',
  BUG: 'SELECT id FROM public.bug_reports ORDER BY created_at DESC LIMIT 1', INCIDENT: 'SELECT id FROM public.incidents ORDER BY created_at DESC LIMIT 1', ARTICLE: 'SELECT id FROM public.kb_articles WHERE published_at IS NOT NULL ORDER BY published_at DESC LIMIT 1', LEAVE: 'SELECT id FROM public.leaves ORDER BY created_at DESC LIMIT 1', TIMESHEET: 'SELECT id FROM public.timesheets ORDER BY submitted_at DESC LIMIT 1',
  GOAL: 'SELECT id FROM public.goals ORDER BY created_at DESC LIMIT 1', EXPENSE: 'SELECT id FROM public.expenses ORDER BY created_at DESC LIMIT 1'
};
/** Walks through the draft with the newest record of its kind and tells what would happen. Changes nothing and asks no other service. */
export async function tryWorkflow(user, input) {
  const { workflow, problems, explanation } = await checkInput(user, input);
  if (problems.length) return { problems, explanation };
  const entity = entityOf(workflow.trigger);
  const [found] = NEWEST[entity] ? await readAs(user, (run) => run(NEWEST[entity])) : [{ id: null }];
  const loaded = found && await loadFacts(user, entity, found.id, { data: input.sample }, clockIn((await getWorkspaceSettings()).timezone));
  if (!loaded) return { problems, explanation, subject: null };
  const names = await loadNames(workflow.steps);
  const states = {};
  const steps = [];
  for (let [id] = whatIsNext(workflow, states).ready; id; [id] = whatIsNext(workflow, states).ready) {
    const step = workflow.steps.find((one) => one.id === id);
    const fill = fillWith(finder(loaded, states, 'words'));
    const way = step.kind === 'BRANCH' ? step.ways.find(({ conditions }) => evaluateConditions(conditions, finder(loaded, states, 'facts'), user.id).passed)?.id || 'else' : step.kind === 'APPROVAL' ? 'approved' : 'then';
    const { config = {} } = step;
    states[id] = { state: 'DONE', way, ...(ACTIONS[step.type]?.output && { text: `[result of ${id}]` }) };
    steps.push({ id, way, kind: step.kind, title: step.kind === 'ACTION' ? describeAction({ ...step, config: { ...config, title: config.title && fill(config.title) } }, entity, names) : describeStep(step, entity, names), text: step.kind !== 'ACTION' ? '' : config.text ? fill(config.text) : (config.items || []).map(fill).join('\n') });
  }
  return { problems, explanation, subject: loaded.words.name, passed: steps.some(({ kind }) => kind === 'ACTION'), steps };
}

// ---------------------------------------------------------------------------
// Runs and reports
// ---------------------------------------------------------------------------
const SELECT_RUNS = `SELECT r.id, r.status, r.subject, r.link, r.error, r.attempts, r.created_at AS "createdAt", r.finished_at AS "finishedAt", NULLIF(r.try_at, 'infinity') AS "tryAt", json_build_object('id', w.id, 'name', w.name) AS workflow FROM public.workflow_runs r JOIN public.workflows w ON w.id = r.workflow_id`;
const RUN_STATUS = ['QUEUED', 'RUNNING', 'WAITING', 'SUCCEEDED', 'SKIPPED', 'FAILED', 'CANCELLED'];
export async function listRuns(user, { workflow, status, limit = 100 } = {}) {
  return readAs(user, (run) => run(`${SELECT_RUNS} WHERE ($1::uuid IS NULL OR r.workflow_id = $1) AND ($2::text IS NULL OR r.status = $2) ORDER BY r.created_at DESC LIMIT ${readLimit(limit, 100, 200)}`, [readId(workflow, 'The automation'), status ? readChoice(status, RUN_STATUS, 'The status') : null]));
}
export async function getRun(user, id) {
  const runId = readId(id, 'The run', { required: true });
  const found = await readAs(user, async (run) => {
    const [row] = await run(`${SELECT_RUNS.replace('r.id,', 'r.id, r.definition, r.steps AS states,')} WHERE r.id = $1`, [runId]);
    // The canvas needs to know what became of a step, not the texts that were handed on.
    return row && { ...row, states: Object.fromEntries(Object.entries(row.states).map(([key, { state, way, until, tries }]) => [key, { state, way, until, tries }])), steps: await run('SELECT id::int, kind, step, status, title, detail, category, link, duration_ms AS "durationMs", created_at AS "at" FROM public.workflow_run_steps WHERE run_id = $1 ORDER BY id', [runId]) };
  });
  if (!found) throw httpError(404, 'This run does not exist any more.');
  return { ...found, names: await loadNames(found.definition.steps) };
}
export async function cancelRun(user, id) {
  await getRun(user, id);
  await transaction(async (client) => {
    const { rows: [run] } = await client.query("UPDATE public.workflow_runs SET status = 'CANCELLED', finished_at = now(), locked_until = NULL WHERE id = $1 AND status IN ('QUEUED', 'WAITING', 'RUNNING') RETURNING steps, workflow_id", [id]);
    if (!run) throw httpError(409, 'This run is over already.');
    await closeRequests(client, run.steps);
    await client.query("INSERT INTO public.workflow_run_steps (run_id, kind, status, title) VALUES ($1, 'END', 'STOPPED', $2)", [id, `Cancelled by ${user.full_name}`]);
    await record(client, user, 'workflow.run_cancelled', 'workflow', run.workflow_id, { run: id });
  });
  return getRun(user, id);
}
/** Continues a failed run with the step that failed. What is done stays done. */
export async function repeatRun(user, id) {
  await getRun(user, id);
  await transaction(async (client) => {
    const { rows: [run] } = await client.query("UPDATE public.workflow_runs r SET status = 'QUEUED', crashes = 0, error = '', finished_at = NULL, try_at = now() FROM public.workflows w WHERE r.id = $1 AND r.status = 'FAILED' AND r.finished_at > now() - interval '7 days' AND w.id = r.workflow_id AND w.status = 'ACTIVE' RETURNING r.workflow_id", [id]);
    if (!run) throw httpError(409, 'Only a run that failed in the last 7 days can be repeated, and its automation has to be on.');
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

/** What the builder offers this person. Groups, projects and goals are the ones they can use. */
export async function getOptions(user) {
  const leads = isManager(user);
  const mcpTools = (await listTools(user)).filter(({ needsConfirmation }) => !needsConfirmation).map(({ id, name, title, server }) => ({ id, name: `${server}: ${title || name}` }));
  const { timezone } = await getWorkspaceSettings();
  return readAs(user, async (run) => {
    const departments = await run('SELECT id, name, manager_id = public.current_profile_id() AS "isMine" FROM public.departments ORDER BY name');
    const managed = departments.filter(({ isMine }) => leads || isMine).map(({ id }) => id);
    return {
      mcpTools, canSendMail: canSendMail(), timeZone: timezone, role: user.role, hourlyLimit: leads ? 100 : LIMITS.hourly,
      scopes: SCOPES.filter((scope) => scope === 'PERSONAL' || leads || (scope === 'DEPARTMENT' && managed.length)), managed,
      templates: TEMPLATES.filter(({ isPersonal }) => leads || isPersonal), departments: departments.map(({ id, name }) => ({ id, name })),
      people: await run('SELECT id, full_name AS name FROM public.profiles WHERE is_active ORDER BY full_name'), projects: await run("SELECT id, name FROM public.projects WHERE status <> 'CANCELLED' ORDER BY name"),
      groups: await run('SELECT g.id, g.name FROM public.chat_groups g JOIN public.chat_group_members m ON m.group_id = g.id WHERE m.user_id = public.current_profile_id() ORDER BY g.name'),
      goalResults: await run("SELECT g.id || ':' || r.id AS id, g.title || ': ' || r.title AS name FROM public.goals g JOIN public.key_results r ON r.goal_id = g.id WHERE g.status = 'ACTIVE' AND r.kind IN ('NUMERIC', 'PERCENT', 'MANUAL') ORDER BY g.title, r.sort_order LIMIT 200")
    };
  });
}
