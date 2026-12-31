/**
 * The Approval Centre. Every module that needs a decision creates its request here and registers what happens
 * with the decision through onDecision(), so there is one inbox, one history and one set of rules.
 */
import { query, readAs, transaction } from '../db.js';
import { isId, readChoice, readDay, readId, readLimit, readList, readNumber, readText } from '../utils/fields.js';
import { httpError } from '../utils/httpError.js';
import { todayIn } from '../utils/workdays.js';
import { attachFiles, FILES_OF, getWorkspaceSettings, historyOf, idsWithRole, isManager, notify, person, PRIORITIES, record } from './workspaceService.js';

const APPROVERS = ['MANAGER', 'PROJECT_OWNER', 'ADMIN', 'FOUNDER', 'PERSON'];
const DECISIONS = ['APPROVE', 'REJECT', 'REQUEST_CHANGES'];
const BOXES = ['inbox', 'mine', 'approved', 'rejected', 'overdue', 'recent', 'all'];
const MAX_LISTED = 200;
const DAY_MS = 86_400_000;

const handlers = {};
// Kinds that also want to know when a step was approved and the next one waits (outcome STEP_APPROVED).
const kindsWithSteps = new Set();
/** `handler(client, { request, outcome, user, note })` runs in the transaction of the decision. outcome: APPROVED, REJECTED, CHANGES_REQUESTED, RESUBMITTED or CANCELLED. */
export const onDecision = (kind, handler, { hearsSteps = false } = {}) => { handlers[kind] = handler; if (hearsSteps) kindsWithSteps.add(kind); };

const referenceOf = (number) => `REQ-${String(number).padStart(4, '0')}`;
export const requestLink = (id) => `/requests?request=${id}`;

// $1 is the person, $2 their role. The Founder can decide everything, the inbox only shows what is addressed to them.
const IS_OPEN_TO = `(r.requester_id <> $1 OR c.allow_self_approval)`;
const IS_ADDRESSED = `(s.approver_id = $1 OR (s.approver_role = 'ADMIN' AND $2 IN ('FOUNDER', 'ADMIN')) OR (s.approver_role = 'FOUNDER' AND $2 = 'FOUNDER') OR (s.approver_id IS NULL AND s.approver_role IS NULL AND $2 IN ('FOUNDER', 'ADMIN')))`;
const SELECT_REQUESTS = `
  SELECT r.id, 'REQ-' || lpad(r.number::text, 4, '0') AS reference, r.title, r.description, r.priority, r.status, r.due_at AS "dueAt", r.submitted_at AS "submittedAt", r.decided_at AS "decidedAt",
    r.updated_at AS "updatedAt", r.subject_id AS "subjectId", (r.status = 'PENDING' AND r.due_at < now()) AS "isOverdue",
    json_build_object('id', c.id, 'name', c.name, 'kind', c.kind) AS category, ${person('q')} AS requester,
    CASE WHEN pr.id IS NULL THEN NULL ELSE json_build_object('id', pr.id, 'name', pr.name) END AS project,
    CASE WHEN d.id IS NULL THEN NULL ELSE json_build_object('id', d.id, 'name', d.name) END AS department,
    s.id AS "stageId", ${person('a')} AS approver, s.approver_role AS "approverRole",
    (r.status = 'PENDING' AND ${IS_OPEN_TO} AND (${IS_ADDRESSED} OR $2 = 'FOUNDER')) AS "canDecide", r.requester_id = $1 AS "isMine"
  FROM public.requests r
  JOIN public.request_categories c ON c.id = r.category_id
  JOIN public.profiles q ON q.id = r.requester_id
  LEFT JOIN public.projects pr ON pr.id = r.project_id
  LEFT JOIN public.departments d ON d.id = r.department_id
  LEFT JOIN public.request_stages s ON s.request_id = r.id AND s.status = 'CURRENT'
  LEFT JOIN public.profiles a ON a.id = s.approver_id`;

const IN_BOX = {
  inbox: `r.status = 'PENDING' AND ${IS_OPEN_TO} AND ${IS_ADDRESSED}`,
  mine: 'r.requester_id = $1',
  approved: "r.status = 'APPROVED'",
  rejected: "r.status = 'REJECTED'",
  overdue: "r.status = 'PENDING' AND r.due_at < now()",
  recent: "r.status IN ('APPROVED', 'REJECTED', 'CANCELLED') AND r.decided_at > now() - interval '30 days'",
  all: 'true'
};

/** The requests a person may see. Row security limits them. */
export async function listRequests(user, { box = 'inbox', search, category, priority, limit = MAX_LISTED } = {}) {
  readChoice(box, BOXES, 'The list');
  const values = [user.id, user.role];
  const where = [IN_BOX[box]];
  const add = (value, condition) => { if (value) { values.push(value); where.push(condition.replaceAll('?', `$${values.length}`)); } };
  add(readId(category, 'The category'), 'c.id = ?');
  add(priority && readChoice(priority, PRIORITIES, 'The priority'), 'r.priority = ?');
  const words = readText(search, 'The search', { max: 200 });
  add(words && `%${words.replace(/[\\%_]/g, '\\$&')}%`, "(r.title ILIKE ? OR r.description ILIKE ? OR q.full_name ILIKE ? OR 'REQ-' || lpad(r.number::text, 4, '0') ILIKE ?)");
  const order = box === 'inbox' || box === 'overdue' ? 'r.due_at' : 'r.submitted_at DESC';
  return readAs(user, (run) => run(`${SELECT_REQUESTS} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT ${readLimit(limit, MAX_LISTED, MAX_LISTED)}`, values));
}

/** How many requests wait in each list. */
export const countRequests = (user) => readAs(user, async (run) => (await run(
  `SELECT ${BOXES.filter((box) => box !== 'all').map((box) => `(count(*) FILTER (WHERE ${IN_BOX[box]}))::int AS ${box}`).join(', ')}
   FROM public.requests r JOIN public.request_categories c ON c.id = r.category_id LEFT JOIN public.request_stages s ON s.request_id = r.id AND s.status = 'CURRENT'`, [user.id, user.role]))[0]);

export async function getRequest(user, id) {
  if (!isId(id)) throw httpError(404, 'This request does not exist or you do not have access to it.');
  const request = await readAs(user, async (run) => {
    const [row] = await run(`${SELECT_REQUESTS} WHERE r.id = $3`, [user.id, user.role, id]);
    if (!row) return null;
    const stages = await run(
      `SELECT s.id, s.position, s.status, s.note, s.decided_at AS "decidedAt", ${person('a')} AS approver, s.approver_role AS "approverRole", ${person('b')} AS "decidedBy"
       FROM public.request_stages s LEFT JOIN public.profiles a ON a.id = s.approver_id LEFT JOIN public.profiles b ON b.id = s.decided_by WHERE s.request_id = $1 ORDER BY s.position`, [id]);
    const comments = await run(
      `SELECT m.id, m.body, m.created_at AS "at", ${person('p')} AS author FROM public.request_comments m LEFT JOIN public.profiles p ON p.id = m.author_id WHERE m.request_id = $1 ORDER BY m.created_at`, [id]);
    const [{ files }] = await run(`SELECT ${FILES_OF('request', '$1')} AS files`, [id]);
    return { ...row, stages, comments, files };
  });
  if (!request) throw httpError(404, 'This request does not exist or you do not have access to it.');
  return { ...request, history: await historyOf('request', id) };
}

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------
export const listCategories = async () => (await query(
  `SELECT id, key, name, description, kind, stages, due_days AS "dueDays", allow_self_approval AS "allowSelfApproval", is_active AS "isActive"
   FROM public.request_categories ORDER BY (key = 'other'), name`)).rows;

export async function saveCategory(user, id, input) {
  if (!isManager(user)) throw httpError(403, 'Only the Founder and Admins can change the kinds of requests.');
  const name = readText(input.name, 'The name', { required: true, max: 80 });
  if (name.length < 2) throw httpError(400, 'The name must have at least 2 characters.');
  const stages = readList(input.stages, 'The approval steps', { max: 5 }).map(({ approver, personId }) => ({
    approver: readChoice(approver, APPROVERS, 'The approver'), ...(approver === 'PERSON' && { personId: readId(personId, 'The person who approves', { required: true }) })
  }));
  if (!stages.length) throw httpError(400, 'Choose at least one person or role that approves.');
  return transaction(async (client) => {
    const { rows: [current] } = id ? await client.query('SELECT * FROM public.request_categories WHERE id = $1 FOR UPDATE', [readId(id, 'The category')]) : { rows: [] };
    if (id && !current) throw httpError(404, 'This kind of request does not exist.');
    const selfApproval = Boolean(input.allowSelfApproval);
    // Letting people decide their own requests is a policy of the company, so only the Founder sets it.
    if (selfApproval !== Boolean(current?.allow_self_approval) && user.role !== 'FOUNDER') throw httpError(403, 'Only the Founder can allow people to approve their own requests.');
    const values = [name, readText(input.description, 'The description', { max: 500 }), JSON.stringify(stages),
      readNumber(input.dueDays, 'The days until it is due', { min: 1, max: 90, whole: true, fallback: 5 }), selfApproval, input.isActive !== false];
    const { rows: [saved] } = current
      ? await client.query('UPDATE public.request_categories SET name = $1, description = $2, stages = $3, due_days = $4, allow_self_approval = $5, is_active = $6, updated_at = now() WHERE id = $7 RETURNING id', [...values, id])
      : await client.query("INSERT INTO public.request_categories (key, name, description, stages, due_days, allow_self_approval, is_active) VALUES ('custom-' || gen_random_uuid(), $1, $2, $3, $4, $5, $6) RETURNING id", values);
    await record(client, user, current ? 'category.changed' : 'category.created', 'request_category', saved.id, { name, stages, selfApproval });
    return saved.id;
  });
}

// ---------------------------------------------------------------------------
// Who decides
// ---------------------------------------------------------------------------
/** Turns the steps of a category into people or roles. A step without a possible person goes to the Admins. */
async function resolveStages(client, stages, { requesterId, departmentId, projectId, allowsSelf }) {
  const isUsable = (id) => id && (id !== requesterId || allowsSelf);
  const resolved = [];
  for (const { approver, personId } of stages) {
    let stage = { role: 'ADMIN' };
    if (approver === 'FOUNDER') {
      const founders = await idsWithRole(client, ['FOUNDER']);
      if (founders.some(isUsable)) stage = { role: 'FOUNDER' };
    } else if (approver !== 'ADMIN') {
      const sql = {
        MANAGER: `SELECT p.id FROM public.departments d JOIN public.department_members m ON m.department_id = d.id JOIN public.profiles p ON p.id = d.manager_id
          WHERE m.user_id = $1 AND p.is_active AND ($3 OR p.id <> $1) ORDER BY (d.id = $2) DESC NULLS LAST, d.name LIMIT 1`,
        PROJECT_OWNER: 'SELECT p.id FROM public.projects x JOIN public.profiles p ON p.id = x.owner_id WHERE x.id = $2 AND p.is_active AND ($3 OR p.id <> $1)',
        PERSON: 'SELECT p.id FROM public.profiles p WHERE p.id = $2 AND p.is_active AND ($3 OR p.id <> $1)'
      }[approver];
      const reference = { MANAGER: departmentId, PROJECT_OWNER: projectId, PERSON: personId }[approver];
      const { rows: [found] } = await client.query(sql.replaceAll('$1', '$1::uuid').replaceAll('$2', '$2::uuid').replaceAll('$3', '$3::boolean'), [requesterId, reference || null, allowsSelf]);
      if (found) stage = { personId: found.id };
    }
    if (stage.role === 'ADMIN' && !(await idsWithRole(client, ['FOUNDER', 'ADMIN'])).some(isUsable)) {
      throw httpError(409, 'Nobody else can approve this. Ask the Founder to add another Admin or to allow approving your own requests of this kind.');
    }
    const last = resolved.at(-1);
    if (!last || last.role !== stage.role || last.personId !== stage.personId) resolved.push(stage);
  }
  return resolved;
}

const approversOf = async (client, stage, requesterId) => (stage.approver_id ? [stage.approver_id]
  : (await idsWithRole(client, stage.approver_role === 'FOUNDER' ? ['FOUNDER'] : ['FOUNDER', 'ADMIN'])).filter((id) => id !== requesterId));

async function announceStage(client, request, stage) {
  await notify(client, {
    to: await approversOf(client, stage, request.requester_id), from: request.requester_id, kind: 'requests', type: 'REQUEST_TO_DECIDE',
    title: 'A request waits for you', message: `${referenceOf(request.number)} "${request.title}" waits for your decision.`, link: requestLink(request.id), referenceId: request.id
  });
}

// ---------------------------------------------------------------------------
// Creating and changing
// ---------------------------------------------------------------------------
/**
 * Creates a request in a transaction of the caller. Modules pass `kind` with `subjectId`; people pass `categoryId`.
 * `stages` replaces the steps of the category, e.g. for the owner of a knowledge space.
 */
export async function insertRequest(client, user, { kind, categoryId, title, description = '', priority = 'MEDIUM', projectId = null, departmentId = null, fromDepartmentId = null, subjectId = null, dueAt = null, stages, files }) {
  const { rows: [category] } = await client.query(
    'SELECT * FROM public.request_categories WHERE ($1::uuid IS NOT NULL AND id = $1) OR ($1::uuid IS NULL AND kind = $2) ORDER BY created_at LIMIT 1', [categoryId || null, kind || null]);
  if (!category) throw httpError(404, 'This kind of request does not exist.');
  if (!category.is_active) throw httpError(409, `Requests of the kind "${category.name}" are switched off.`);
  const resolved = await resolveStages(client, stages || category.stages, { requesterId: user.id, departmentId: fromDepartmentId || departmentId, projectId, allowsSelf: category.allow_self_approval });
  const { rows: [request] } = await client.query(
    `INSERT INTO public.requests (category_id, requester_id, title, description, priority, project_id, department_id, from_department_id, subject_id, due_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
    [category.id, user.id, title.slice(0, 200), description, priority, projectId, departmentId, fromDepartmentId, subjectId, dueAt || new Date(Date.now() + category.due_days * DAY_MS)]);
  let first;
  for (const [position, stage] of resolved.entries()) {
    const { rows: [saved] } = await client.query(
      'INSERT INTO public.request_stages (request_id, position, approver_id, approver_role, status) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [request.id, position, stage.personId || null, stage.role || null, position === 0 ? 'CURRENT' : 'WAITING']);
    first ??= saved;
  }
  await attachFiles(client, user, 'request', request.id, files);
  await record(client, user, 'request.created', 'request', request.id, { title, category: category.name });
  await announceStage(client, request, first);
  return request;
}

/** A request that a person writes in the Approval Centre. */
export async function createRequest(user, input) {
  const categoryId = readId(input.categoryId, 'The kind of request', { required: true });
  const { rows: [category] } = await query('SELECT kind, name FROM public.request_categories WHERE id = $1', [categoryId]);
  if (!category) throw httpError(404, 'This kind of request does not exist.');
  if (!['GENERAL', 'PROJECT_ACCESS', 'DEPARTMENT_TRANSFER'].includes(category.kind)) throw httpError(400, `A request of the kind "${category.name}" is created on its own page.`);
  const title = readText(input.title, 'The title', { required: true, max: 200 });
  if (title.length < 2) throw httpError(400, 'The title must have at least 2 characters.');
  const due = readDay(input.dueOn, 'The date you need it by');
  if (due && due < todayIn((await getWorkspaceSettings()).timezone)) throw httpError(400, 'The date you need it by is in the past.');
  const wanted = {
    categoryId, title, description: readText(input.description, 'The description', { max: 8000 }), priority: readChoice(input.priority, PRIORITIES, 'The priority', 'MEDIUM'),
    projectId: readId(input.projectId, 'The project', { required: category.kind === 'PROJECT_ACCESS' }),
    departmentId: readId(input.departmentId, 'The department', { required: category.kind === 'DEPARTMENT_TRANSFER' }),
    fromDepartmentId: category.kind === 'DEPARTMENT_TRANSFER' ? readId(input.fromDepartmentId, 'Your current department') : null,
    dueAt: due ? `${due}T18:00:00Z` : null, files: input.files
  };
  const id = await transaction(async (client) => {
    const exists = async (sql, ids) => (await client.query(sql, ids)).rows.length > 0;
    if (wanted.projectId && !await exists('SELECT 1 FROM public.projects WHERE id = $1', [wanted.projectId])) throw httpError(404, 'This project does not exist.');
    if (wanted.departmentId && !await exists('SELECT 1 FROM public.departments WHERE id = $1', [wanted.departmentId])) throw httpError(404, 'This department does not exist.');
    if (category.kind === 'PROJECT_ACCESS' && await exists('SELECT 1 FROM public.project_members WHERE project_id = $1 AND user_id = $2', [wanted.projectId, user.id])) throw httpError(409, 'You are already in the team of this project.');
    if (category.kind === 'DEPARTMENT_TRANSFER') {
      if (await exists('SELECT 1 FROM public.department_members WHERE department_id = $1 AND user_id = $2', [wanted.departmentId, user.id])) throw httpError(409, 'You are already in this department.');
      if (wanted.fromDepartmentId && !await exists('SELECT 1 FROM public.department_members WHERE department_id = $1 AND user_id = $2', [wanted.fromDepartmentId, user.id])) throw httpError(400, 'You are not in the department you want to leave.');
    }
    return (await insertRequest(client, user, wanted)).id;
  });
  return getRequest(user, id);
}

/** Locks the request, so two decisions at the same moment cannot both count. */
async function lockRequest(client, user, id) {
  if (!isId(id)) throw httpError(404, 'This request does not exist or you do not have access to it.');
  const { rows: [request] } = await client.query(
    'SELECT r.*, c.kind, c.name AS category_name, c.allow_self_approval FROM public.requests r JOIN public.request_categories c ON c.id = r.category_id WHERE r.id = $1 FOR UPDATE OF r', [id]);
  const { rows: stages } = await client.query('SELECT * FROM public.request_stages WHERE request_id = $1 ORDER BY position', [id]);
  const isInvolved = request && (request.requester_id === user.id || isManager(user) || stages.some((stage) => [stage.approver_id, stage.decided_by].includes(user.id)));
  if (!isInvolved) throw httpError(404, 'This request does not exist or you do not have access to it.');
  return { request, stages, current: stages.find((stage) => stage.status === 'CURRENT') };
}

function requireDecider(user, { request, current }, stageId) {
  if (request.status !== 'PENDING' || !current) throw httpError(409, 'This request does not wait for a decision any more.');
  if (stageId && stageId !== current.id) throw httpError(409, 'Somebody already decided this step. Please look at the request again.');
  if (request.requester_id === user.id && !request.allow_self_approval) throw httpError(403, 'You cannot approve your own request.');
  const role = current.approver_role || (current.approver_id ? null : 'ADMIN');
  const isApprover = current.approver_id === user.id || user.role === 'FOUNDER' || (role === 'ADMIN' && user.role === 'ADMIN');
  if (!isApprover) throw httpError(403, 'This request waits for somebody else.');
}

const runHandler = (client, request, outcome, user, note) => {
  const handler = handlers[request.kind];
  if (!handler && request.kind !== 'GENERAL') throw new Error(`No handler is registered for requests of the kind ${request.kind}.`);
  return handler?.(client, { request, outcome, user, note });
};

const finish = (client, id, status) => client.query(
  'UPDATE public.requests SET status = $2, updated_at = now(), decided_at = CASE WHEN $3 THEN now() END WHERE id = $1', [id, status, ['APPROVED', 'REJECTED', 'CANCELLED'].includes(status)]);

/** Decides the current step inside a transaction of the caller. */
async function decideRequest(client, user, id, { stageId, decision, note = '' }) {
  readChoice(decision, DECISIONS, 'The decision');
  const text = readText(note, 'The note', { max: 2000, required: decision !== 'APPROVE' });
  const locked = await lockRequest(client, user, id);
  requireDecider(user, locked, stageId);
  const { request, stages, current } = locked;
  const reference = referenceOf(request.number);
  const next = decision === 'APPROVE' ? stages.find((stage) => stage.position > current.position && stage.status === 'WAITING') : null;
  const stageStatus = { APPROVE: 'APPROVED', REJECT: 'REJECTED', REQUEST_CHANGES: 'CHANGES_REQUESTED' }[decision];
  await client.query('UPDATE public.request_stages SET status = $2, decided_by = $3, decided_at = now(), note = $4 WHERE id = $1', [current.id, stageStatus, user.id, text]);
  await record(client, user, `request.${stageStatus.toLowerCase()}`, 'request', id, { step: current.position + 1, steps: stages.length, note: text });

  if (next) {
    await client.query("UPDATE public.request_stages SET status = 'CURRENT' WHERE id = $1", [next.id]);
    await client.query('UPDATE public.requests SET updated_at = now() WHERE id = $1', [id]);
    if (kindsWithSteps.has(request.kind)) await runHandler(client, request, 'STEP_APPROVED', user, text);
    await announceStage(client, request, next);
    return 'PENDING';
  }
  await finish(client, id, stageStatus);
  if (decision === 'REJECT') await client.query("UPDATE public.request_stages SET status = 'CLOSED' WHERE request_id = $1 AND status = 'WAITING'", [id]);
  await runHandler(client, request, stageStatus, user, text);
  const words = { APPROVED: ['Request approved', `${user.full_name} approved ${reference} "${request.title}".`], REJECTED: ['Request rejected', `${user.full_name} rejected ${reference} "${request.title}": ${text}`],
    CHANGES_REQUESTED: ['More information needed', `${user.full_name} asks for changes to ${reference} "${request.title}": ${text}`] }[stageStatus];
  await notify(client, { to: request.requester_id, from: user.id, kind: 'requests', type: `REQUEST_${stageStatus}`, title: words[0], message: words[1], link: requestLink(id), referenceId: id });
  return stageStatus;
}

export async function decide(user, id, input) {
  await transaction((client) => decideRequest(client, user, id, input));
  return getRequest(user, id);
}

/** Hands the decision to somebody else who may approve: the Founder, Admins, managers of departments and owners of projects. */
export async function forwardRequest(user, id, { stageId, personId, note }) {
  const text = readText(note, 'The note', { max: 2000 });
  await transaction(async (client) => {
    const locked = await lockRequest(client, user, id);
    requireDecider(user, locked, stageId);
    const { request, current } = locked;
    const { rows: [target] } = await client.query(
      `SELECT p.id, p.full_name FROM public.profiles p WHERE p.id = $1 AND p.is_active AND (p.role IN ('FOUNDER', 'ADMIN')
         OR EXISTS (SELECT 1 FROM public.departments d WHERE d.manager_id = p.id) OR EXISTS (SELECT 1 FROM public.projects x WHERE x.owner_id = p.id))`, [readId(personId, 'The person', { required: true })]);
    if (!target) throw httpError(400, 'This person cannot approve requests. Choose the Founder, an Admin or somebody who manages a department.');
    if (target.id === request.requester_id) throw httpError(400, 'A request cannot be forwarded to the person who made it.');
    if (target.id === current.approver_id) throw httpError(409, 'The request already waits for this person.');
    await client.query('UPDATE public.request_stages SET approver_id = $2, approver_role = NULL WHERE id = $1', [current.id, target.id]);
    await client.query('UPDATE public.requests SET updated_at = now() WHERE id = $1', [id]);
    await record(client, user, 'request.forwarded', 'request', id, { to: target.full_name, note: text });
    await notify(client, { to: target.id, from: user.id, kind: 'requests', type: 'REQUEST_TO_DECIDE', title: 'A request was forwarded to you',
      message: `${user.full_name} forwarded ${referenceOf(request.number)} "${request.title}" to you.${text ? ` ${text}` : ''}`, link: requestLink(id), referenceId: id });
  });
  // The person who forwarded it may not see it any more.
  return getRequest(user, id).catch((err) => { if (err.statusCode === 404) return null; throw err; });
}

/** Answers "changes requested": the requester corrects the text and the same step decides again. */
export async function resubmitRequestIn(client, user, id, input = {}) {
  const { request, stages } = await lockRequest(client, user, id);
  if (request.requester_id !== user.id) throw httpError(403, 'Only the person who made the request can send it again.');
  if (request.status !== 'CHANGES_REQUESTED') throw httpError(409, 'Nobody asked for changes to this request.');
  const stage = stages.find(({ status }) => status === 'CHANGES_REQUESTED');
  const description = input.description === undefined ? request.description : readText(input.description, 'The description', { max: 8000 });
  await runHandler(client, request, 'RESUBMITTED', user);
  await client.query("UPDATE public.request_stages SET status = 'CURRENT', decided_by = NULL, decided_at = NULL WHERE id = $1", [stage.id]);
  await client.query(
    `UPDATE public.requests SET status = 'PENDING', description = $2, updated_at = now(), overdue_notified_at = NULL,
       due_at = GREATEST(due_at, now() + (SELECT due_days FROM public.request_categories WHERE id = category_id) * interval '1 day') WHERE id = $1`, [id, description]);
  await attachFiles(client, user, 'request', id, input.files);
  await record(client, user, 'request.resubmitted', 'request', id);
  await announceStage(client, request, stage);
}

export async function resubmitRequest(user, id, input) {
  await transaction((client) => resubmitRequestIn(client, user, id, input));
  return getRequest(user, id);
}

/** Cancels an open request inside a transaction of the caller. */
export async function cancelRequestIn(client, user, id) {
  const { request, current } = await lockRequest(client, user, id);
  if (request.requester_id !== user.id && user.role !== 'FOUNDER') throw httpError(403, 'Only the person who made the request can cancel it.');
  if (!['PENDING', 'CHANGES_REQUESTED'].includes(request.status)) throw httpError(409, 'This request was already decided.');
  await finish(client, id, 'CANCELLED');
  await client.query("UPDATE public.request_stages SET status = 'CLOSED' WHERE request_id = $1 AND status IN ('CURRENT', 'WAITING', 'CHANGES_REQUESTED')", [id]);
  await runHandler(client, request, 'CANCELLED', user);
  await record(client, user, 'request.cancelled', 'request', id);
  if (current?.approver_id) {
    await notify(client, { to: current.approver_id, from: user.id, kind: 'requests', type: 'REQUEST_CANCELLED', title: 'Request cancelled',
      message: `${user.full_name} cancelled ${referenceOf(request.number)} "${request.title}".`, link: requestLink(id), referenceId: id });
  }
}

export async function cancelRequest(user, id) {
  await transaction((client) => cancelRequestIn(client, user, id));
  return getRequest(user, id);
}

export async function commentOnRequest(user, id, body) {
  const text = readText(body, 'The comment', { required: true });
  await transaction(async (client) => {
    const { request, stages } = await lockRequest(client, user, id);
    await client.query('INSERT INTO public.request_comments (request_id, author_id, body) VALUES ($1, $2, $3)', [id, user.id, text]);
    const { rows: authors } = await client.query('SELECT DISTINCT author_id FROM public.request_comments WHERE request_id = $1', [id]);
    await notify(client, {
      to: [request.requester_id, ...stages.map(({ approver_id: approver }) => approver), ...authors.map(({ author_id: author }) => author)], from: user.id, kind: 'requests', type: 'REQUEST_COMMENT',
      title: 'New comment on a request', message: `${user.full_name} on ${referenceOf(request.number)}: ${text}`, link: requestLink(id), referenceId: id
    });
  });
  return getRequest(user, id);
}

/** People to whom a request can be forwarded. */
export const listApprovers = async (user) => (await query(
  `SELECT p.id, p.full_name, p.email, p.role, p.avatar_url FROM public.profiles p WHERE p.is_active AND p.id <> $1 AND (p.role IN ('FOUNDER', 'ADMIN')
     OR EXISTS (SELECT 1 FROM public.departments d WHERE d.manager_id = p.id) OR EXISTS (SELECT 1 FROM public.projects x WHERE x.owner_id = p.id)) ORDER BY p.full_name`, [user.id])).rows;

/** Tells the approvers once when a request is late. Runs in the background. */
export async function notifyOverdueRequests(client) {
  const { rows } = await client.query(
    `UPDATE public.requests SET overdue_notified_at = now() WHERE id IN (
       SELECT id FROM public.requests WHERE status = 'PENDING' AND due_at < now() AND overdue_notified_at IS NULL ORDER BY due_at LIMIT 50 FOR UPDATE SKIP LOCKED) RETURNING *`);
  for (const request of rows) {
    const { rows: [stage] } = await client.query("SELECT * FROM public.request_stages WHERE request_id = $1 AND status = 'CURRENT'", [request.id]);
    if (!stage) continue;
    await notify(client, { to: [request.requester_id, ...await approversOf(client, stage, request.requester_id)], kind: 'requests', type: 'REQUEST_OVERDUE', title: 'A request is overdue',
      message: `${referenceOf(request.number)} "${request.title}" is past its date and still waits for a decision.`, link: requestLink(request.id), referenceId: request.id });
  }
  return rows.length;
}

// ---------------------------------------------------------------------------
// What an approval does for the kinds that belong to no other module
// ---------------------------------------------------------------------------
onDecision('PROJECT_ACCESS', async (client, { request, outcome }) => {
  if (outcome !== 'APPROVED') return;
  if (!request.project_id) throw httpError(409, 'The project of this request was deleted.');
  await client.query("INSERT INTO public.project_members (project_id, user_id, member_role) VALUES ($1, $2, 'CONTRIBUTOR') ON CONFLICT (project_id, user_id) DO NOTHING", [request.project_id, request.requester_id]);
});
onDecision('DEPARTMENT_TRANSFER', async (client, { request, outcome }) => {
  if (outcome !== 'APPROVED') return;
  if (!request.department_id) throw httpError(409, 'The department of this request was deleted.');
  await client.query('INSERT INTO public.department_members (department_id, user_id) VALUES ($1, $2) ON CONFLICT (department_id, user_id) DO NOTHING', [request.department_id, request.requester_id]);
  if (request.from_department_id) await client.query('DELETE FROM public.department_members WHERE department_id = $1 AND user_id = $2', [request.from_department_id, request.requester_id]);
});
