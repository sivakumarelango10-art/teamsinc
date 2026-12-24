/** Goals, key results and check-ins. Who can read a goal is decided in the database (042), who can change it here. */
import { query, readAs, transaction } from '../db.js';
import { readChoice, readDay, readId, readIds, readList, readNumber, readText } from '../utils/fields.js';
import { healthOfGoal, progressOfGoal, progressOfResult, summarizeGoals } from '../utils/goalProgress.js';
import { httpError } from '../utils/httpError.js';
import { addDays } from '../utils/workdays.js';
import { workspaceToday } from './leaveService.js';
import { historyOf, isManager, managesPerson, notify, person, PRIORITIES, record } from './workspaceService.js';

export const LEVELS = ['ORGANIZATION', 'DEPARTMENT', 'TEAM', 'INDIVIDUAL'];
const STATUSES = ['ACTIVE', 'COMPLETED', 'CLOSED', 'CANCELLED'];
export const RESULT_KINDS = ['NUMERIC', 'PERCENT', 'STEPS', 'DONE', 'MANUAL', 'TASKS', 'PROJECT'];
export const CONFIDENCE = ['HIGH', 'MEDIUM', 'LOW'];
export const goalLink = (id) => `/goals?goal=${id}`;
const NOT_FOUND = 'This goal does not exist or you do not have access to it.';

const SELECT_GOALS = `
  SELECT g.id, g.level, g.title, g.description, g.priority, g.status, g.visibility, g.starts_on::text AS "startsOn", g.target_on::text AS "targetOn", g.closed_at AS "closedAt", g.created_at AS "createdAt",
    g.final_progress AS "finalProgress", g.created_by AS "createdBy", g.parent_id AS "parentId", (SELECT p.title FROM public.goals p WHERE p.id = g.parent_id) AS "parentTitle", ${person('o')} AS owner,
    CASE WHEN d.id IS NULL THEN NULL ELSE json_build_object('id', d.id, 'name', d.name, 'managerId', d.manager_id) END AS department, CASE WHEN x.id IS NULL THEN NULL ELSE json_build_object('id', x.id, 'name', x.name) END AS project,
    (SELECT c.confidence FROM public.goal_checkins c WHERE c.goal_id = g.id ORDER BY c.created_at DESC LIMIT 1) AS confidence,
    (SELECT max(c.created_at) FROM public.goal_checkins c WHERE c.goal_id = g.id) AS "lastCheckin"
  FROM public.goals g LEFT JOIN public.profiles o ON o.id = g.owner_id LEFT JOIN public.departments d ON d.id = g.department_id LEFT JOIN public.projects x ON x.id = g.project_id`;

/** Adds key results and progress. Counts of tasks include ones the reader cannot open, but only as a number. */
async function withProgress(goals, today, db = { query }) {
  if (!goals.length) return [];
  const { rows } = await db.query(
    `SELECT r.id, r.goal_id AS "goalId", r.title, r.kind, r.start_value::float AS start, r.target_value::float AS target, r.current_value::float AS current, r.unit, r.steps, r.weight, r.project_id AS "projectId", x.name AS "projectName",
       ${person('u')} AS "updatedBy", CASE WHEN r.kind IN ('TASKS', 'PROJECT') THEN COALESCE(w."changedAt", r.updated_at) ELSE r.updated_at END AS "updatedAt", json_build_object('completed', w.completed, 'total', w.total) AS work
     FROM public.key_results r LEFT JOIN public.projects x ON x.id = r.project_id LEFT JOIN public.profiles u ON u.id = r.updated_by
     LEFT JOIN LATERAL (SELECT count(*) FILTER (WHERE t.status = 'COMPLETED')::int AS completed, count(*)::int AS total, max(t.updated_at) AS "changedAt" FROM public.tasks t
       WHERE r.kind IN ('TASKS', 'PROJECT') AND t.status <> 'CANCELLED' AND ((r.kind = 'PROJECT' AND t.project_id = r.project_id) OR (r.kind = 'TASKS' AND EXISTS (SELECT 1 FROM public.key_result_tasks k WHERE k.key_result_id = r.id AND k.task_id = t.id)))) w ON true
     WHERE r.goal_id = ANY($1::uuid[]) ORDER BY r.sort_order, r.updated_at`, [goals.map(({ id }) => id)]);
  return goals.map((goal) => {
    const results = rows.filter(({ goalId }) => goalId === goal.id).map((result) => ({ ...result, ...progressOfResult(result) }));
    // A closed goal keeps the figure of the day it was closed, also when tasks change later.
    const full = { ...goal, results, progress: goal.finalProgress ?? progressOfGoal(results) };
    return { ...full, health: healthOfGoal(full, today) };
  });
}

/** Whether the person may change the goal: the leadership, its owner, its author and the manager of its department. */
const mayManage = (user, goal) => isManager(user) || goal.owner?.id === user.id || goal.createdBy === user.id || goal.department?.managerId === user.id;

export async function listGoals(user, { status, level, department, owner, project, from, to, search } = {}) {
  const values = [];
  const where = ['true'];
  const add = (value, condition) => { if (value) { values.push(value); where.push(condition.replaceAll('?', `$${values.length}`)); } };
  add(status && readChoice(status, STATUSES, 'The status'), 'g.status = ?');
  add(level && readChoice(level, LEVELS, 'The level'), 'g.level = ?');
  add(readId(department, 'The department'), 'g.department_id = ?');
  add(owner === 'me' ? user.id : readId(owner, 'The owner'), 'g.owner_id = ?');
  add(readId(project, 'The project'), 'g.project_id = ?');
  add(readDay(from, 'The first day'), 'g.target_on >= ?');
  add(readDay(to, 'The last day'), 'g.starts_on <= ?');
  const words = readText(search, 'The search', { max: 200 });
  add(words && `%${words.replace(/[\\%_]/g, '\\$&')}%`, '(g.title ILIKE ? OR g.description ILIKE ?)');
  const rows = await readAs(user, (run) => run(`${SELECT_GOALS} WHERE ${where.join(' AND ')} ORDER BY g.target_on, g.title LIMIT 500`, values));
  return withProgress(rows, await workspaceToday());
}
export async function getOverview(user, filters) {
  const goals = await listGoals(user, filters);
  return { goals, summary: summarizeGoals(goals), today: await workspaceToday() };
}

export async function getGoal(user, id) {
  const goalId = readId(id, 'The goal', { required: true });
  const found = await readAs(user, async (run) => {
    const [goal] = await run(`${SELECT_GOALS} WHERE g.id = $1`, [goalId]);
    if (!goal) return null;
    const children = await run(`${SELECT_GOALS} WHERE g.parent_id = $1 ORDER BY g.target_on`, [goalId]);
    const checkins = await run(`SELECT c.id, c.progress, c.confidence, c.achievements, c.blockers, c.risks, c.next_steps AS "nextSteps", c.created_at AS "at", ${person('p')} AS author FROM public.goal_checkins c LEFT JOIN public.profiles p ON p.id = c.author_id WHERE c.goal_id = $1 ORDER BY c.created_at DESC LIMIT 100`, [goalId]);
    const updates = await run(`SELECT u.id::int, u.key_result_id AS "resultId", u.before_text AS "before", u.after_text AS "after", u.goal_progress AS "goalProgress", u.note, u.created_at AS "at", ${person('p')} AS author FROM public.key_result_updates u LEFT JOIN public.profiles p ON p.id = u.author_id WHERE u.goal_id = $1 ORDER BY u.id DESC LIMIT 100`, [goalId]);
    // Titles only of tasks this person can open.
    const tasks = await run(`SELECT k.key_result_id AS "resultId", t.id, t.title, t.status FROM public.key_result_tasks k JOIN public.tasks t ON t.id = k.task_id WHERE k.key_result_id IN (SELECT r.id FROM public.key_results r WHERE r.goal_id = $1) ORDER BY t.title`, [goalId]);
    return { goal, children, checkins, updates, tasks };
  });
  if (!found) throw httpError(404, NOT_FOUND);
  const today = await workspaceToday();
  const [[goal], children] = await Promise.all([withProgress([found.goal], today), withProgress(found.children, today)]);
  return {
    ...goal, results: goal.results.map((result) => ({ ...result, tasks: found.tasks.filter(({ resultId }) => resultId === result.id) })),
    children, checkins: found.checkins, updates: found.updates, canManage: mayManage(user, goal), history: await historyOf('goal', goalId)
  };
}

/** Whether the person may set a goal on this level. */
async function requireMaySet(client, user, { level, departmentId, projectId, ownerId }) {
  if (isManager(user)) return;
  const has = async (sql, values) => (await client.query(sql, values)).rows.length > 0;
  const leadsDepartment = departmentId && await has('SELECT 1 FROM public.departments WHERE id = $1 AND manager_id = $2', [departmentId, user.id]);
  if (level === 'ORGANIZATION') throw httpError(403, 'Only the Founder and Admins set goals for the whole organisation.');
  if (level === 'DEPARTMENT' && !leadsDepartment) throw httpError(403, 'Only the manager of the department, the Founder and Admins set its goals.');
  if (level === 'TEAM' && !leadsDepartment && !(projectId && await has('SELECT 1 FROM public.projects WHERE id = $1 AND owner_id = $2', [projectId, user.id]))) {
    throw httpError(403, 'Goals of a team are set by the owner of its project or the manager of its department.');
  }
  if (level === 'INDIVIDUAL' && ownerId !== user.id && !await managesPerson(client, user, ownerId)) throw httpError(403, 'You can set goals for yourself and for people whose department you manage.');
}

export async function readGoal(user, input) {
  const level = readChoice(input.level, LEVELS, 'The level');
  const values = {
    level, title: readText(input.title, 'The title', { required: true, max: 200 }), description: readText(input.description, 'The description'), ownerId: readId(input.ownerId, 'The owner') || user.id,
    departmentId: readId(input.departmentId, 'The department', { required: level === 'DEPARTMENT' }), projectId: readId(input.projectId, 'The project'), parentId: readId(input.parentId, 'The goal above'),
    startsOn: readDay(input.startsOn, 'The first day', { required: true }), targetOn: readDay(input.targetOn, 'The target date', { required: true }),
    priority: readChoice(input.priority, PRIORITIES, 'The priority', 'MEDIUM'), visibility: readChoice(input.visibility, ['WORKSPACE', 'DEPARTMENT', 'PRIVATE'], 'The visibility', 'WORKSPACE')
  };
  if (values.title.length < 3) throw httpError(400, 'The title must have at least 3 characters.');
  if (values.targetOn < values.startsOn) throw httpError(400, 'The target date is before the first day.');
  if (level === 'TEAM' && !values.departmentId && !values.projectId) throw httpError(400, 'Choose the project or the department of the team.');
  if (values.visibility === 'DEPARTMENT' && !values.departmentId) throw httpError(400, 'Choose the department that may see the goal.');
  if (values.parentId) {
    const [parent] = await readAs(user, (run) => run('SELECT id, level FROM public.goals WHERE id = $1', [values.parentId]));
    if (!parent || parent.id === input.id) throw httpError(400, 'The goal above does not exist or you do not have access to it.');
    // Always towards the organisation, so goals can never form a circle.
    if (LEVELS.indexOf(parent.level) >= LEVELS.indexOf(level)) throw httpError(400, 'The goal above must belong to a higher level.');
  }
  return values;
}

export async function saveGoal(user, id, input) {
  const current = id ? await getGoal(user, id) : null;
  if (current && !current.canManage) throw httpError(403, 'You can read this goal, but not change it.');
  if (current && current.status !== 'ACTIVE') throw httpError(409, 'This goal is closed. Open it again to change it.');
  const values = await readGoal(user, { ...input, id });
  const results = current ? [] : await Promise.all(readList(input.results, 'The key results', { max: 20 }).map((result) => readResult(user, result)));
  const goalId = await transaction(async (client) => {
    // The owner may correct the text without being allowed to move the goal to another level.
    if (!current || ['level', 'departmentId', 'projectId', 'ownerId'].some((key) => values[key] !== { level: current.level, departmentId: current.department?.id ?? null, projectId: current.project?.id ?? null, ownerId: current.owner?.id }[key])) await requireMaySet(client, user, values);
    const { rows: [owner] } = await client.query('SELECT id FROM public.profiles WHERE id = $1 AND is_active', [values.ownerId]);
    if (!owner) throw httpError(400, 'The owner does not have an active account.');
    const row = [values.level, values.title, values.description, values.ownerId, values.departmentId, values.projectId, values.parentId, values.startsOn, values.targetOn, values.priority, values.visibility];
    const { rows: [saved] } = current
      ? await client.query(`UPDATE public.goals SET level = $1, title = $2, description = $3, owner_id = $4, department_id = $5, project_id = $6, parent_id = $7, starts_on = $8, target_on = $9, priority = $10, visibility = $11,
          deadline_reminded_at = CASE WHEN target_on = $9 THEN deadline_reminded_at END WHERE id = $12 AND status = 'ACTIVE' RETURNING id`, [...row, id])
      : await client.query('INSERT INTO public.goals (level, title, description, owner_id, department_id, project_id, parent_id, starts_on, target_on, priority, visibility, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id', [...row, user.id]);
    if (!saved) throw httpError(409, 'This goal was closed in the meantime.');
    for (const [index, result] of results.entries()) await insertResult(client, user, saved.id, result, index);
    await record(client, user, current ? 'goal.changed' : 'goal.created', 'goal', saved.id);
    if (current?.owner?.id !== values.ownerId) {
      await notify(client, { to: values.ownerId, from: user.id, kind: 'goals', type: 'GOAL_ASSIGNED', title: 'You look after a goal', message: `${user.full_name} gave you "${values.title}", due on ${values.targetOn}.`, link: goalLink(saved.id), referenceId: saved.id });
    }
    return saved.id;
  });
  return getGoal(user, goalId);
}

/** Locks a goal the person may change. */
async function requireOpen(client, id) {
  const { rows: [goal] } = await client.query('SELECT status FROM public.goals WHERE id = $1 FOR UPDATE', [id]);
  if (goal?.status !== 'ACTIVE') throw httpError(409, 'This goal is closed. Open it again to change it.');
}
async function requireManaged(user, id) {
  const goal = await getGoal(user, id);
  if (!goal.canManage) throw httpError(403, 'You can read this goal, but not change it.');
  return goal;
}

/** COMPLETED needs records that support it. CLOSED ends a goal that was not fully reached. */
export async function closeGoal(user, id, { status, note }) {
  const wanted = readChoice(status, STATUSES, 'The status');
  const reason = readText(note, 'The note', { max: 1000 });
  const goal = await requireManaged(user, id);
  if (wanted === 'COMPLETED' && goal.progress < 100) {
    const open = goal.results.filter(({ percent }) => percent < 100).map(({ title }) => `"${title}"`);
    throw httpError(409, open.length ? `This goal is at ${goal.progress}%. Still open: ${open.join(', ')}. Close it as not fully reached instead.` : 'A goal without key results cannot be completed, because nothing shows that it was reached.');
  }
  await transaction(async (client) => {
    const { rowCount } = wanted === 'ACTIVE'
      ? await client.query("UPDATE public.goals SET status = 'ACTIVE', closed_at = NULL, final_progress = NULL WHERE id = $1 AND status <> 'ACTIVE'", [id])
      : await client.query("UPDATE public.goals SET status = $2, closed_at = now(), final_progress = $3 WHERE id = $1 AND status = 'ACTIVE'", [id, wanted, goal.progress]);
    if (!rowCount) throw httpError(409, 'The goal has this state already.');
    await record(client, user, `goal.${wanted.toLowerCase()}`, 'goal', id, { progress: goal.progress, note: reason });
    await notify(client, { to: [goal.owner?.id, goal.createdBy], from: user.id, kind: 'goals', type: 'GOAL_STATUS', title: { ACTIVE: 'A goal was opened again', COMPLETED: 'A goal was reached', CLOSED: 'A goal was closed', CANCELLED: 'A goal was cancelled' }[wanted], message: `"${goal.title}" (${goal.progress}%). ${reason}`.trim(), link: goalLink(id), referenceId: id });
  });
  return getGoal(user, id);
}

export async function deleteGoal(user, id) {
  const goal = await requireManaged(user, id);
  if (!isManager(user) && goal.createdBy !== user.id) throw httpError(403, 'Only the author, the Founder and Admins can delete a goal. You can cancel it.');
  await transaction(async (client) => {
    await client.query('DELETE FROM public.goals WHERE id = $1', [id]);
    await record(client, user, 'goal.deleted', 'goal', id, { title: goal.title });
  });
}

// ---------------------------------------------------------------------------
// Key results
// ---------------------------------------------------------------------------
async function readResult(user, input) {
  const kind = readChoice(input.kind, RESULT_KINDS, 'How it is measured');
  const amount = { min: -1e11, max: 1e11 };
  const values = {
    title: readText(input.title, 'The key result', { required: true, max: 200 }), kind, weight: readNumber(input.weight, 'The weight', { min: 1, max: 10, whole: true, fallback: 1 }), unit: kind === 'NUMERIC' ? readText(input.unit, 'The unit', { max: 20 }) : '',
    start: 0, target: 100, current: 0, steps: [], projectId: null, taskIds: []
  };
  if (values.title.length < 2) throw httpError(400, 'The key result must have at least 2 characters.');
  if (kind === 'NUMERIC') {
    values.start = readNumber(input.start, 'The value at the beginning', { ...amount, fallback: 0 });
    values.target = readNumber(input.target, 'The target value', { ...amount, required: true });
    values.current = readNumber(input.current, 'The value today', { ...amount, fallback: values.start });
    if (values.start === values.target) throw httpError(400, 'The target value must differ from the value at the beginning.');
  }
  if (kind === 'PERCENT') values.target = readNumber(input.target, 'The target', { min: 1, max: 100, fallback: 100 });
  if (kind === 'STEPS') {
    values.steps = readList(input.steps, 'The steps', { max: 30 }).map((step) => ({ title: readText(typeof step === 'string' ? step : step?.title, 'A step', { required: true, max: 200 }), isDone: step?.isDone === true }));
    if (!values.steps.length) throw httpError(400, 'Add at least one step.');
  }
  if (kind === 'PROJECT') {
    values.projectId = readId(input.projectId, 'The project', { required: true });
    if (!(await query('SELECT 1 FROM public.projects WHERE id = $1', [values.projectId])).rows.length) throw httpError(400, 'This project does not exist.');
  }
  if (kind === 'TASKS') {
    values.taskIds = readIds(input.taskIds, 'The tasks', { required: true });
    const visible = await readAs(user, (run) => run('SELECT id FROM public.tasks WHERE id = ANY($1::uuid[])', [values.taskIds]));
    if (visible.length !== values.taskIds.length) throw httpError(400, 'Choose tasks that you can open.');
  }
  return values;
}
async function insertResult(client, user, goalId, result, order) {
  const { rows: [saved] } = await client.query(
    'INSERT INTO public.key_results (goal_id, title, kind, start_value, target_value, current_value, unit, steps, project_id, weight, sort_order, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id',
    [goalId, result.title, result.kind, result.start, result.target, result.current, result.unit, JSON.stringify(result.steps), result.projectId, result.weight, order, user.id]);
  await linkTasks(client, saved.id, result.taskIds);
}
const linkTasks = (client, resultId, taskIds) => client.query('INSERT INTO public.key_result_tasks (key_result_id, task_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING', [resultId, taskIds]);

export async function addResult(user, goalId, input) {
  const goal = await requireManaged(user, goalId);
  if (goal.results.length >= 20) throw httpError(409, 'A goal can have at most 20 key results.');
  const result = await readResult(user, input);
  await transaction(async (client) => {
    await requireOpen(client, goalId);
    await insertResult(client, user, goalId, result, goal.results.length);
    await record(client, user, 'goal.result_added', 'goal', goalId, { title: result.title });
  });
  return getGoal(user, goalId);
}
/** Changes what is measured. The kind stays: another way to measure is another key result. */
export async function changeResult(user, goalId, resultId, input) {
  const goal = await requireManaged(user, goalId);
  const current = goal.results.find(({ id }) => id === resultId);
  if (!current) throw httpError(404, 'This key result does not exist.');
  const next = await readResult(user, { ...input, kind: current.kind, current: current.current });
  await transaction(async (client) => {
    await requireOpen(client, goalId);
    await client.query('UPDATE public.key_results SET title = $2, start_value = $3, target_value = $4, unit = $5, steps = $6, project_id = $7, weight = $8 WHERE id = $1', [resultId, next.title, next.start, next.target, next.unit, JSON.stringify(next.steps), next.projectId, next.weight]);
    if (current.kind === 'TASKS') {
      // A task the person cannot open stays linked.
      await client.query('DELETE FROM public.key_result_tasks WHERE key_result_id = $1 AND task_id = ANY($2::uuid[])', [resultId, current.tasks.map(({ id }) => id).filter((id) => !next.taskIds.includes(id))]);
      await linkTasks(client, resultId, next.taskIds);
    }
    await record(client, user, 'goal.result_changed', 'goal', goalId, { title: next.title });
  });
  return getGoal(user, goalId);
}
export async function removeResult(user, goalId, resultId) {
  const goal = await requireManaged(user, goalId);
  const current = goal.results.find(({ id }) => id === resultId);
  if (!current) throw httpError(404, 'This key result does not exist.');
  await transaction(async (client) => {
    await requireOpen(client, goalId);
    await client.query('DELETE FROM public.key_results WHERE id = $1', [resultId]);
    await record(client, user, 'goal.result_removed', 'goal', goalId, { title: current.title });
  });
  return getGoal(user, goalId);
}

/** Works out the new value of a key result without saving it. */
export function planResultUpdate(goal, resultId, input) {
  const result = goal.results.find(({ id }) => id === resultId);
  if (!result) throw httpError(404, 'This key result does not exist.');
  const next = { ...result };
  if (result.kind === 'TASKS' || result.kind === 'PROJECT') throw httpError(409, 'This key result follows its tasks. Complete the tasks to change it.');
  if (result.kind === 'STEPS') {
    const done = new Set(readList(input.done, 'The finished steps', { max: 30 }).map((index) => readNumber(index, 'A step', { min: 0, max: result.steps.length - 1, whole: true, required: true })));
    next.steps = result.steps.map((step, index) => ({ ...step, isDone: done.has(index) }));
  } else if (result.kind === 'DONE') next.current = input.isDone === true || Number(input.value) === 1 ? 1 : 0;
  else next.current = readNumber(input.value, 'The value', { required: true, ...(result.kind === 'NUMERIC' ? { min: -1e11, max: 1e11 } : { min: 0, max: 100 }) });
  const planned = { ...next, ...progressOfResult(next) };
  return { before: result, after: planned, goalProgress: progressOfGoal(goal.results.map((item) => (item.id === resultId ? planned : item))) };
}
async function saveResultUpdate(client, user, goalId, plan, note) {
  const { before, after, goalProgress } = plan;
  await client.query('UPDATE public.key_results SET current_value = $2, steps = $3, updated_by = $4, updated_at = now() WHERE id = $1', [after.id, after.current, JSON.stringify(after.steps), user.id]);
  await client.query('INSERT INTO public.key_result_updates (key_result_id, goal_id, before_text, after_text, goal_progress, note, author_id) VALUES ($1, $2, $3, $4, $5, $6, $7)', [after.id, goalId, before.value, after.value, goalProgress, note, user.id]);
}
/** Adds to the value of a key result, for automations. Returns the work for a transaction of the caller and the title of the result. */
export async function planAddition(user, goalId, resultId, amount) {
  const goal = await requireManaged(user, goalId);
  const result = goal.results.find(({ id }) => id === resultId);
  if (!['NUMERIC', 'PERCENT', 'MANUAL'].includes(result?.kind)) throw httpError(409, 'An automation can only add to a key result with a number or a percentage.');
  return {
    title: `${goal.title}: ${result.title}`,
    async run(client) {
      await requireOpen(client, goalId);
      // Read again behind the lock: another automation may have added something in the meantime.
      const { rows: [{ value }] } = await client.query('SELECT current_value::float AS value FROM public.key_results WHERE id = $1', [resultId]);
      const next = result.kind === 'NUMERIC' ? value + amount : Math.min(100, Math.max(0, value + amount));
      await saveResultUpdate(client, user, goalId, planResultUpdate(goal, resultId, { value: next }), 'Added by an automation');
    }
  };
}
export async function updateResult(user, goalId, resultId, input) {
  const goal = await requireManaged(user, goalId);
  const plan = planResultUpdate(goal, resultId, input);
  const note = readText(input.note, 'The note', { max: 1000 });
  await transaction(async (client) => {
    await requireOpen(client, goalId);
    await saveResultUpdate(client, user, goalId, plan, note);
  });
  return getGoal(user, goalId);
}

// ---------------------------------------------------------------------------
// Check-ins
// ---------------------------------------------------------------------------
export async function checkIn(user, goalId, input) {
  let goal = await requireManaged(user, goalId);
  const values = {
    confidence: readChoice(input.confidence, CONFIDENCE, 'The confidence'), achievements: readText(input.achievements, 'What was achieved', { max: 2000 }), blockers: readText(input.blockers, 'What blocks', { max: 2000 }),
    risks: readText(input.risks, 'The risks', { max: 2000 }), nextSteps: readText(input.nextSteps, 'The next steps', { max: 2000 })
  };
  const plans = [];
  for (const { id, ...change } of readList(input.results, 'The key results', { max: 20 })) {
    const plan = planResultUpdate(goal, id, change);
    if (plan.after.value !== plan.before.value || JSON.stringify(plan.after.steps) !== JSON.stringify(plan.before.steps)) plans.push(plan);
    goal = { ...goal, results: goal.results.map((item) => (item.id === id ? { ...item, ...plan.after } : item)) };
  }
  // The figure comes from the key results, not from the person.
  const progress = progressOfGoal(goal.results);
  await transaction(async (client) => {
    await requireOpen(client, goalId);
    for (const plan of plans) await saveResultUpdate(client, user, goalId, plan, 'Check-in');
    await client.query('INSERT INTO public.goal_checkins (goal_id, author_id, progress, confidence, achievements, blockers, risks, next_steps) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)', [goalId, user.id, progress, values.confidence, values.achievements, values.blockers, values.risks, values.nextSteps]);
    if (values.confidence === 'LOW' || values.blockers) {
      await notify(client, { to: [goal.createdBy, goal.owner?.id, goal.department?.managerId], from: user.id, kind: 'goals', type: 'GOAL_NEEDS_HELP', title: 'A goal needs attention', message: `"${goal.title}" is at ${progress}%.${values.blockers ? ` Blocked: ${values.blockers}` : ' The confidence is low.'}`, link: goalLink(goalId), referenceId: goalId });
    }
  });
  return getGoal(user, goalId);
}

/** Tells the owner once when a goal is due within a week. Runs in the background. */
export async function remindOfGoals(client) {
  const today = await workspaceToday(client);
  const { rows } = await client.query("UPDATE public.goals SET deadline_reminded_at = now() WHERE status = 'ACTIVE' AND deadline_reminded_at IS NULL AND target_on <= $1 RETURNING id, title, owner_id, target_on::text AS target", [addDays(today, 7)]);
  for (const goal of rows) {
    await notify(client, { to: goal.owner_id, kind: 'goals', type: 'GOAL_DUE', title: goal.target < today ? 'A goal is overdue' : 'A goal is due soon', message: `"${goal.title}" is due on ${goal.target}. Please check in.`, link: goalLink(goal.id), referenceId: goal.id });
  }
  return rows.length;
}
