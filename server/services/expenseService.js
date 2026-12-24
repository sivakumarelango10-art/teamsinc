/**
 * Expenses and what is paid back. People write down what they spent, the Approval Centre decides, and an Admin writes
 * down when the money was paid back. TeamSinc moves no money itself. The limits are what the administrators set (054).
 */
import { query, readAs, transaction } from '../db.js';
import { showMoney } from '../../src/utils/clients.js';
import { ABOVE_LIMIT, ACCEPTED, EXPENSE_STATUSES, expenseReference, isAboveLimit, PAID_BY, UNDECIDED } from '../../src/utils/expenses.js';
import { isId, readChoice, readDay, readId, readIds, readLimit, readNumber, readText } from '../utils/fields.js';
import { httpError } from '../utils/httpError.js';
import { cancelRequestIn, insertRequest, onDecision, resubmitRequestIn } from './requestService.js';
import { attachFiles, claimQueuedFiles, FILES_OF, historyOf, idsWithRole, isInProject, isLeader, isManager, notify, person, record } from './workspaceService.js';

const MAX_LISTED = 200;
const MAX_REPORTED = 5000;
const VIEWS = {
  mine: 'e.profile_id = $1',
  team: "e.profile_id IS DISTINCT FROM $1 AND e.status <> 'DRAFT'",
  payable: "e.status = 'REIMBURSEMENT_PENDING'"
};
export const expenseLink = (id) => `/expenses?expense=${id}`;
const NOT_FOUND = 'This expense does not exist or you do not have access to it.';
const requireManager = (user, message) => { if (!isManager(user)) throw httpError(403, message); };
const readCurrency = (value) => {
  const currency = readText(value, 'The currency', { max: 3, required: true }).toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw httpError(400, 'The currency must have three letters, for example INR.');
  return currency;
};
const readAmount = (value, name = 'The amount', max = 9_999_999_999) => Math.round(readNumber(value, name, { min: 0.01, max, required: true }) * 100) / 100;

const SELECT_EXPENSES = `
  SELECT e.id, 'EXP-' || lpad(e.number::text, 4, '0') AS reference, e.title, e.purpose, e.description, e.amount::float8 AS amount, e.currency, e.spent_on::text AS "spentOn", e.paid_by AS "paidBy", e.status,
    e.submitted_at AS "submittedAt", e.decided_at AS "decidedAt", e.reimbursed_on::text AS "reimbursedOn", e.reimbursement_note AS "reimbursementNote", e.request_id AS "requestId", e.profile_id = $1 AS "isMine", ${person('p')} AS person,
    json_build_object('id', c.id, 'name', c.name) AS category, (r.status = 'CHANGES_REQUESTED') IS TRUE AS "needsChanges",
    CASE WHEN x.id IS NULL THEN NULL ELSE json_build_object('id', x.id, 'name', x.name) END AS project, CASE WHEN d.id IS NULL THEN NULL ELSE json_build_object('id', d.id, 'name', d.name) END AS department
  FROM public.expenses e JOIN public.expense_categories c ON c.id = e.category_id LEFT JOIN public.profiles p ON p.id = e.profile_id LEFT JOIN public.projects x ON x.id = e.project_id
  LEFT JOIN public.departments d ON d.id = e.department_id LEFT JOIN public.requests r ON r.id = e.request_id`;

// ---------------------------------------------------------------------------
// Reading. Row security decides which expenses exist for the person.
// ---------------------------------------------------------------------------
export async function listExpenses(user, { view = 'mine', status, search, limit = MAX_LISTED } = {}) {
  readChoice(view, Object.keys(VIEWS), 'The list');
  if (view === 'payable') requireManager(user, 'Only the Founder and Admins pay expenses back.');
  const values = [user.id];
  const where = [VIEWS[view]];
  const add = (value, condition) => { if (value) { values.push(value); where.push(condition.replaceAll('?', `$${values.length}`)); } };
  add(status && readChoice(status, Object.keys(EXPENSE_STATUSES), 'The status'), 'e.status = ?');
  const words = readText(search, 'The search', { max: 200 });
  add(words && `%${words.replace(/[\\%_]/g, '\\$&')}%`, "(e.title ILIKE ? OR e.purpose ILIKE ? OR p.full_name ILIKE ? OR x.name ILIKE ? OR 'EXP-' || lpad(e.number::text, 4, '0') ILIKE ?)");
  return readAs(user, (run) => run(`${SELECT_EXPENSES} WHERE ${where.join(' AND ')} ORDER BY ${view === 'payable' ? 'e.decided_at' : 'e.spent_on DESC, e.number DESC'} LIMIT ${readLimit(limit, MAX_LISTED, MAX_LISTED)}`, values));
}

const CATEGORIES = `SELECT id, name, description, needs_receipt AS "needsReceipt", max_amount::float8 AS "maxAmount", currency, above_limit AS "aboveLimit", is_active AS "isActive" FROM public.expense_categories ORDER BY (name = 'Other'), lower(name)`;

/** What the page needs around the lists: kinds, where the person can book an expense, and what they may do. */
export async function getExpenseSettings(user) {
  const [{ rows: categories }, { rows: projects }, { rows: departments }, { rows: led }, { rows: [last] }] = await Promise.all([
    query(CATEGORIES),
    query(`SELECT x.id, x.name FROM public.projects x WHERE x.status NOT IN ('COMPLETED', 'CANCELLED') AND ($2 OR x.owner_id = $1 OR EXISTS (SELECT 1 FROM public.project_members m WHERE m.project_id = x.id AND m.user_id = $1)) ORDER BY x.name`, [user.id, isLeader(user)]),
    query('SELECT d.id, d.name FROM public.departments d WHERE $2 OR d.manager_id = $1 OR EXISTS (SELECT 1 FROM public.department_members m WHERE m.department_id = d.id AND m.user_id = $1) ORDER BY d.name', [user.id, isManager(user)]),
    query(`SELECT 'department:' || d.id AS key, d.name, 1 AS rank FROM public.departments d WHERE $2 OR d.manager_id = $1
      UNION ALL SELECT 'project:' || x.id, x.name, 2 FROM public.projects x WHERE $2 OR x.owner_id = $1 ORDER BY rank, name`, [user.id, isManager(user)]),
    query('SELECT e.currency FROM public.expenses e WHERE e.profile_id = $1 ORDER BY e.created_at DESC LIMIT 1', [user.id])
  ]);
  // Whose expenses the person may look at, besides their own.
  const scopes = [...(isManager(user) ? [{ key: 'all', name: 'The whole workspace' }] : []), ...led.map(({ key, name }) => ({ key, name }))];
  return { categories, projects, departments, scopes, canManage: isManager(user), currency: last?.currency || 'INR' };
}

/** The budgets this person may see, with what was accepted and what still waits for a decision. */
export const listBudgets = (user, projectId = null) => readAs(user, (run) => run(
  `SELECT b.project_id AS "projectId", x.name AS "projectName", b.currency, b.amount::float8 AS amount, COALESCE(s.spent, 0)::float8 AS spent, COALESCE(s.waiting, 0)::float8 AS waiting
   FROM public.project_budgets b JOIN public.projects x ON x.id = b.project_id
   LEFT JOIN LATERAL (SELECT sum(e.amount) FILTER (WHERE e.status = ANY($2)) AS spent, sum(e.amount) FILTER (WHERE e.status = ANY($3)) AS waiting FROM public.expenses e WHERE e.project_id = b.project_id AND e.currency = b.currency) s ON true
   WHERE $1::uuid IS NULL OR b.project_id = $1 ORDER BY x.name, b.currency`, [readId(projectId, 'The project'), ACCEPTED, UNDECIDED]));

export async function getExpense(user, id) {
  if (!isId(id)) throw httpError(404, NOT_FOUND);
  const expense = await readAs(user, async (run) => {
    const [row] = await run(`${SELECT_EXPENSES} WHERE e.id = $2`, [user.id, id]);
    if (!row) return null;
    const [{ files }] = await run(`SELECT ${FILES_OF('expense', '$1')} AS files`, [id]);
    // The same amount on the same day can be the same receipt sent twice.
    const similar = await run(
      `SELECT e.id, 'EXP-' || lpad(e.number::text, 4, '0') AS reference, e.title, p.full_name AS "personName" FROM public.expenses e LEFT JOIN public.profiles p ON p.id = e.profile_id
       WHERE e.id <> $1 AND e.amount = $2::numeric AND e.currency = $3 AND e.spent_on = $4 AND e.status NOT IN ('REJECTED', 'CANCELLED') ORDER BY e.number LIMIT 5`, [id, row.amount, row.currency, row.spentOn]);
    const [note] = await run("SELECT s.note FROM public.request_stages s WHERE s.request_id = $1 AND s.status IN ('CHANGES_REQUESTED', 'REJECTED') ORDER BY s.decided_at DESC LIMIT 1", [row.requestId]);
    return { ...row, files, similar, answer: note?.note || '' };
  });
  if (!expense) throw httpError(404, NOT_FOUND);
  const { status, isMine, needsChanges } = expense;
  return {
    ...expense, budgets: expense.project ? await listBudgets(user, expense.project.id) : [], history: await historyOf('expense', id),
    canEdit: isMine && (status === 'DRAFT' || needsChanges), canCancel: isMine && UNDECIDED.includes(status),
    canPay: isManager(user) && !isMine && status === 'REIMBURSEMENT_PENDING', canUndoPayment: isManager(user) && !isMine && status === 'REIMBURSED'
  };
}

/** Expenses of a period for a report: only what the person may see, never drafts. */
export async function getExpenseReport(user, { from, to, scope = 'mine' } = {}) {
  const first = readDay(from, 'The first day', { required: true });
  const last = readDay(to, 'The last day', { required: true });
  if (last < first) throw httpError(400, 'The last day is before the first day.');
  const [kind, target] = String(scope).split(':');
  readChoice(kind, ['mine', 'all', 'department', 'project'], 'The scope of the report');
  const condition = { mine: 'e.profile_id = $1', all: 'true', department: 'e.department_id = $4', project: 'e.project_id = $4' }[kind];
  const values = [user.id, first, last, ...(condition.includes('$4') ? [readId(target, 'The department or project', { required: true })] : [])];
  const rows = await readAs(user, (run) => run(
    `${SELECT_EXPENSES} WHERE e.status NOT IN ('DRAFT', 'CANCELLED') AND e.spent_on BETWEEN $2 AND $3 AND ${condition} ORDER BY e.spent_on DESC, e.number DESC LIMIT ${MAX_REPORTED + 1}`, values));
  return { expenses: rows.slice(0, MAX_REPORTED), isCut: rows.length > MAX_REPORTED };
}

// ---------------------------------------------------------------------------
// Writing down and sending
// ---------------------------------------------------------------------------
/** Locks the request before the expense, in the same order as a decision does. */
async function lockOwn(client, user, id) {
  if (!isId(id)) throw httpError(404, NOT_FOUND);
  await client.query('SELECT 1 FROM public.requests r JOIN public.expenses e ON e.request_id = r.id WHERE e.id = $1 FOR UPDATE OF r', [id]);
  const { rows: [expense] } = await client.query(
    'SELECT e.*, r.status AS request_status FROM public.expenses e LEFT JOIN public.requests r ON r.id = e.request_id WHERE e.id = $1 AND e.profile_id = $2 FOR UPDATE OF e', [id, user.id]);
  if (!expense) throw httpError(404, NOT_FOUND);
  return expense;
}

async function readExpense(client, user, input) {
  const title = readText(input.title, 'The title', { required: true, max: 160 });
  if (title.length < 2) throw httpError(400, 'The title must have at least 2 characters.');
  const { rows: [{ today }] } = await client.query('SELECT (now() AT TIME ZONE timezone)::date::text AS today FROM public.workspace_settings');
  const spentOn = readDay(input.spentOn, 'The day', { required: true });
  if (spentOn > today) throw httpError(400, 'The day is in the future. Write down an expense after it happened.');
  const projectId = readId(input.projectId, 'The project');
  if (projectId) {
    const { rows } = await client.query('SELECT 1 FROM public.projects WHERE id = $1', [projectId]);
    if (!rows.length || !await isInProject(client, user, projectId)) throw httpError(403, 'Choose a project that you work on.');
  }
  const departmentId = readId(input.departmentId, 'The department');
  if (departmentId) {
    const { rows } = await client.query('SELECT 1 FROM public.departments d WHERE d.id = $1 AND ($3 OR d.manager_id = $2 OR EXISTS (SELECT 1 FROM public.department_members m WHERE m.department_id = d.id AND m.user_id = $2))', [departmentId, user.id, isManager(user)]);
    if (!rows.length) throw httpError(403, 'Choose one of your departments.');
  }
  return {
    category_id: readId(input.categoryId, 'The category', { required: true }), title, purpose: readText(input.purpose, 'The business purpose', { max: 1000 }), description: readText(input.description, 'The description', { max: 4000 }),
    amount: readAmount(input.amount), currency: readCurrency(input.currency), spent_on: spentOn, paid_by: readChoice(input.paidBy, Object.keys(PAID_BY), 'Who paid', 'PERSON'), project_id: projectId, department_id: departmentId
  };
}

const describe = (expense, category) => [`${showMoney(expense.amount, expense.currency)} for ${category.name}, spent on ${expense.spent_on}, paid with ${expense.paid_by === 'PERSON' ? 'own money' : 'money of the company'}.`, expense.purpose, expense.description].filter(Boolean).join('\n\n');

/** Checks the rules of the category and hands the expense to the Approval Centre. */
async function send(client, user, id) {
  const { rows: [expense] } = await client.query('SELECT *, amount::float8 AS amount, spent_on::text AS spent_on FROM public.expenses WHERE id = $1', [id]);
  const { rows: [category] } = await client.query('SELECT name, needs_receipt, max_amount::float8 AS "maxAmount", currency, above_limit, is_active FROM public.expense_categories WHERE id = $1', [expense.category_id]);
  if (!category.is_active) throw httpError(409, `The category "${category.name}" is not used any more. Choose another one.`);
  if (!expense.purpose) throw httpError(400, 'Write down the business purpose before you send the expense.');
  if (category.needs_receipt) {
    const { rows } = await client.query("SELECT 1 FROM public.workspace_files WHERE entity_type = 'expense' AND entity_id = $1 LIMIT 1", [id]);
    if (!rows.length) throw httpError(400, `Add the receipt. The category "${category.name}" needs one.`);
  }
  const isAbove = isAboveLimit(category, expense.amount, expense.currency);
  if (isAbove && category.above_limit === 'REFUSE') throw httpError(409, `The limit for "${category.name}" is ${showMoney(category.maxAmount, category.currency)}.`);
  const description = describe(expense, category);
  if (expense.request_id && expense.status === 'IN_REVIEW') {
    await client.query('UPDATE public.requests SET title = $2 WHERE id = $1', [expense.request_id, expense.title]);
    await resubmitRequestIn(client, user, expense.request_id, { description });
    return;
  }
  const { rows: [{ stages }] } = await client.query("SELECT stages FROM public.request_categories WHERE kind = 'EXPENSE'");
  const request = await insertRequest(client, user, {
    kind: 'EXPENSE', subjectId: id, title: expense.title, description, projectId: expense.project_id, departmentId: expense.department_id,
    stages: isAbove && !stages.some(({ approver }) => approver === 'FOUNDER') ? [...stages, { approver: 'FOUNDER' }] : stages
  });
  await client.query("UPDATE public.expenses SET status = 'SUBMITTED', request_id = $2, submitted_at = now(), updated_at = now() WHERE id = $1", [id, request.id]);
  await record(client, user, 'expense.submitted', 'expense', id, isAbove ? { aboveLimit: ABOVE_LIMIT.FOUNDER } : {});
}

/** Creates or changes an expense, and with `submit` sends it. Receipts can be added and removed on the way. */
export async function saveExpense(user, id, input) {
  const savedId = await transaction(async (client) => {
    const current = id ? await lockOwn(client, user, id) : null;
    if (current && current.status !== 'DRAFT' && current.request_status !== 'CHANGES_REQUESTED') throw httpError(409, 'This expense was already sent. Cancel it to write a new one.');
    // Between "changes needed" and sending it again there is no half state that somebody could decide about.
    if (current && current.status !== 'DRAFT' && !input.submit) throw httpError(400, 'Send the corrected expense again.');
    const values = await readExpense(client, user, input);
    const { rows: [category] } = await client.query('SELECT is_active FROM public.expense_categories WHERE id = $1', [values.category_id]);
    if (!category) throw httpError(404, 'This category does not exist.');
    const columns = Object.keys(values);
    const { rows: [{ id: saved }] } = current
      ? await client.query(`UPDATE public.expenses SET ${columns.map((column, i) => `${column} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1 RETURNING id`, [id, ...Object.values(values)])
      : await client.query(`INSERT INTO public.expenses (profile_id, ${columns.join(', ')}) VALUES ($1, ${columns.map((_, i) => `$${i + 2}`).join(', ')}) RETURNING id`, [user.id, ...Object.values(values)]);
    const removed = readIds(input.removeFiles, 'The files', { max: 50 });
    if (removed.length) {
      await client.query("DELETE FROM public.workspace_files WHERE id = ANY($1) AND entity_type = 'expense' AND entity_id = $2", [removed, saved]);
      await claimQueuedFiles(client, user);
    }
    await attachFiles(client, user, 'expense', saved, input.files);
    if (!current) await record(client, user, 'expense.created', 'expense', saved);
    if (input.submit) await send(client, user, saved);
    return saved;
  });
  return getExpense(user, savedId);
}

export async function deleteExpense(user, id) {
  await transaction(async (client) => {
    const expense = await lockOwn(client, user, id);
    if (expense.status !== 'DRAFT') throw httpError(409, 'Only a draft can be deleted. An expense that was sent stays in the records.');
    await client.query('DELETE FROM public.expenses WHERE id = $1', [id]);
    await claimQueuedFiles(client, user);
  });
}

export async function cancelExpense(user, id) {
  await transaction(async (client) => {
    const expense = await lockOwn(client, user, id);
    if (!UNDECIDED.includes(expense.status)) throw httpError(409, 'Only an expense that waits for a decision can be cancelled.');
    await cancelRequestIn(client, user, expense.request_id);
  });
  return getExpense(user, id);
}

onDecision('EXPENSE', async (client, { request, outcome, user, note }) => {
  const { rows: [expense] } = await client.query('SELECT id, number, title, profile_id, paid_by FROM public.expenses WHERE id = $1 FOR UPDATE', [request.subject_id]);
  if (!expense) throw httpError(409, 'The expense of this request no longer exists.');
  const status = { STEP_APPROVED: 'IN_REVIEW', CHANGES_REQUESTED: 'IN_REVIEW', RESUBMITTED: 'SUBMITTED', APPROVED: expense.paid_by === 'PERSON' ? 'REIMBURSEMENT_PENDING' : 'APPROVED', REJECTED: 'REJECTED', CANCELLED: 'CANCELLED' }[outcome];
  await client.query('UPDATE public.expenses SET status = $2, updated_at = now(), decided_at = CASE WHEN $3 THEN now() END WHERE id = $1', [expense.id, status, ['APPROVED', 'REJECTED'].includes(outcome)]);
  await record(client, user, `expense.${outcome.toLowerCase()}`, 'expense', expense.id, note ? { note } : {});
  if (status === 'REIMBURSEMENT_PENDING') {
    await notify(client, {
      to: (await idsWithRole(client, ['FOUNDER', 'ADMIN'])).filter((to) => to !== expense.profile_id), from: user.id, kind: 'expenses', type: 'EXPENSE_TO_PAY', title: 'An expense is to be paid back',
      message: `${expenseReference(expense.number)} "${expense.title}" was approved.`, link: '/expenses?tab=payable', referenceId: expense.id
    });
  }
}, { hearsSteps: true });

// ---------------------------------------------------------------------------
// Paying back
// ---------------------------------------------------------------------------
/** Writes down that the money was paid. Nobody does that for their own expenses. */
export async function markReimbursed(user, { ids: input, paidOn, note }) {
  requireManager(user, 'Only the Founder and Admins pay expenses back.');
  const ids = readIds(input, 'The expenses', { max: 100, required: true });
  const day = readDay(paidOn, 'The day of the payment', { required: true });
  const text = readText(note, 'The note', { max: 200 });
  return transaction(async (client) => {
    const { rows: [{ today }] } = await client.query('SELECT (now() AT TIME ZONE timezone)::date::text AS today FROM public.workspace_settings');
    if (day > today) throw httpError(400, 'The day of the payment is in the future.');
    const { rows } = await client.query('SELECT id, number, title, status, profile_id, amount::float8 AS amount, currency, decided_at FROM public.expenses WHERE id = ANY($1) ORDER BY id FOR UPDATE', [ids]);
    if (rows.length !== ids.length || rows.some(({ status }) => status !== 'REIMBURSEMENT_PENDING')) throw httpError(409, 'One of these expenses does not wait for a payment any more. Please look at the list again.');
    if (rows.some(({ profile_id: owner }) => owner === user.id)) throw httpError(403, 'Somebody else has to pay back your own expenses.');
    await client.query("UPDATE public.expenses SET status = 'REIMBURSED', reimbursed_on = $2, reimbursed_by = $3, reimbursement_note = $4, updated_at = now() WHERE id = ANY($1)", [ids, day, user.id, text]);
    for (const expense of rows) {
      await record(client, user, 'expense.reimbursed', 'expense', expense.id, { on: day, note: text });
      await notify(client, { to: expense.profile_id, from: user.id, kind: 'expenses', type: 'EXPENSE_REIMBURSED', title: 'An expense was paid back',
        message: `${showMoney(expense.amount, expense.currency)} for ${expenseReference(expense.number)} "${expense.title}".${text ? ` ${text}` : ''}`, link: expenseLink(expense.id), referenceId: expense.id });
    }
    return rows.length;
  });
}

/** The payment did not happen after all. */
export async function undoReimbursement(user, id, { reason } = {}) {
  requireManager(user, 'Only the Founder and Admins pay expenses back.');
  const text = readText(reason, 'The reason', { required: true, max: 500 });
  await transaction(async (client) => {
    const { rows: [expense] } = await client.query('SELECT id, number, title, status, profile_id FROM public.expenses WHERE id = $1 FOR UPDATE', [readId(id, 'The expense', { required: true })]);
    if (!expense) throw httpError(404, NOT_FOUND);
    if (expense.profile_id === user.id) throw httpError(403, 'Somebody else has to change payments of your own expenses.');
    if (expense.status !== 'REIMBURSED') throw httpError(409, 'This expense was not paid back yet.');
    await client.query("UPDATE public.expenses SET status = 'REIMBURSEMENT_PENDING', reimbursed_on = NULL, reimbursed_by = NULL, reimbursement_note = '', updated_at = now() WHERE id = $1", [id]);
    await record(client, user, 'expense.payment_undone', 'expense', id, { reason: text });
    await notify(client, { to: expense.profile_id, from: user.id, kind: 'expenses', type: 'EXPENSE_PAYMENT_UNDONE', title: 'An expense is not paid back yet', message: `${expenseReference(expense.number)} "${expense.title}": ${text}`, link: expenseLink(id), referenceId: id });
  });
  return getExpense(user, id);
}

// ---------------------------------------------------------------------------
// Rules of the administrators
// ---------------------------------------------------------------------------
export async function saveExpenseCategory(user, id, input) {
  requireManager(user, 'Only the Founder and Admins can change the categories.');
  const name = readText(input.name, 'The name', { required: true, max: 80 });
  if (name.length < 2) throw httpError(400, 'The name must have at least 2 characters.');
  const hasLimit = ![undefined, null, ''].includes(input.maxAmount);
  const values = [name, readText(input.description, 'The description', { max: 500 }), Boolean(input.needsReceipt), hasLimit ? readAmount(input.maxAmount, 'The limit') : null, hasLimit ? readCurrency(input.currency) : null,
    readChoice(input.aboveLimit, Object.keys(ABOVE_LIMIT), 'What happens above the limit', 'FOUNDER'), input.isActive !== false];
  return transaction(async (client) => {
    const { rows: [taken] } = await client.query('SELECT 1 FROM public.expense_categories WHERE lower(name) = lower($1) AND id IS DISTINCT FROM $2', [name, id && readId(id, 'The category')]);
    if (taken) throw httpError(409, 'There is already a category with this name.');
    const { rows: [saved] } = id
      ? await client.query('UPDATE public.expense_categories SET name = $1, description = $2, needs_receipt = $3, max_amount = $4, currency = $5, above_limit = $6, is_active = $7 WHERE id = $8 RETURNING id', [...values, id])
      : await client.query('INSERT INTO public.expense_categories (name, description, needs_receipt, max_amount, currency, above_limit, is_active) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id', values);
    if (!saved) throw httpError(404, 'This category does not exist.');
    await record(client, user, id ? 'expense_category.changed' : 'expense_category.created', 'expense_category', saved.id, { name, needsReceipt: values[2], maxAmount: values[3], currency: values[4], aboveLimit: values[5], isActive: values[6] });
    return saved.id;
  });
}

export async function deleteExpenseCategory(user, id) {
  requireManager(user, 'Only the Founder and Admins can change the categories.');
  await transaction(async (client) => {
    const { rows: [category] } = await client.query('SELECT name, EXISTS (SELECT 1 FROM public.expenses e WHERE e.category_id = c.id) AS "isUsed" FROM public.expense_categories c WHERE id = $1 FOR UPDATE', [readId(id, 'The category', { required: true })]);
    if (!category) throw httpError(404, 'This category does not exist.');
    if (category.isUsed) throw httpError(409, 'There are expenses in this category. Switch it off instead.');
    await client.query('DELETE FROM public.expense_categories WHERE id = $1', [id]);
    await record(client, user, 'expense_category.deleted', 'expense_category', id, { name: category.name });
  });
}

/** Sets the budget of a project in one currency. No amount removes it. */
export async function saveBudget(user, projectId, input) {
  requireManager(user, 'Only the Founder and Admins can set budgets.');
  const currency = readCurrency(input.currency);
  const amount = [undefined, null, ''].includes(input.amount) ? null : readAmount(input.amount, 'The budget', 999_999_999_999);
  await transaction(async (client) => {
    const { rows: [project] } = await client.query('SELECT name FROM public.projects WHERE id = $1', [readId(projectId, 'The project', { required: true })]);
    if (!project) throw httpError(404, 'This project does not exist.');
    if (amount === null) await client.query('DELETE FROM public.project_budgets WHERE project_id = $1 AND currency = $2', [projectId, currency]);
    else await client.query('INSERT INTO public.project_budgets (project_id, currency, amount, updated_by) VALUES ($1, $2, $3, $4) ON CONFLICT (project_id, currency) DO UPDATE SET amount = EXCLUDED.amount, updated_by = EXCLUDED.updated_by, updated_at = now()', [projectId, currency, amount, user.id]);
    await record(client, user, 'project.budget', 'project', projectId, { currency, amount });
  });
  return listBudgets(user);
}
