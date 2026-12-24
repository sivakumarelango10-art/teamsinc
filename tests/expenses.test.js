import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTestDatabase } from './helpers/testDatabase.js';
import { startTestApi } from './helpers/testApi.js';
import { groupExpenses, isAboveLimit, sumByMonth, sumExpenses } from '../src/utils/expenses.js';

describe('Rules about expenses', () => {
  it('never adds different currencies, and applies a limit only in its own currency', () => {
    const rows = [{ amount: 10.1, currency: 'INR' }, { amount: 5, currency: 'EUR' }, { amount: 0.2, currency: 'INR' }];
    assert.deepEqual(sumExpenses(rows).map(([currency, sum]) => [currency, sum.toFixed(2)]), [['INR', '10.30'], ['EUR', '5.00']]);
    assert.deepEqual([isAboveLimit({ maxAmount: 100, currency: 'INR' }, 100.01, 'INR'), isAboveLimit({ maxAmount: 100, currency: 'INR' }, 100, 'INR'), isAboveLimit({ maxAmount: 100, currency: 'INR' }, 999, 'EUR'), isAboveLimit({ maxAmount: null }, 999, 'EUR')], [true, false, false, false]);
  });
  it('groups them, and shows a month without expenses too', () => {
    const rows = [{ spentOn: '2026-11-30', amount: 5, currency: 'INR', kind: 'a' }, { spentOn: '2027-01-01', amount: 7, currency: 'INR', kind: 'b' }, { spentOn: '2027-01-02', amount: 9, currency: 'EUR', kind: 'a' }];
    assert.deepEqual(sumByMonth(rows, 'INR', '2026-11-15', '2027-01-31'), [{ month: '2026-11', sum: 5 }, { month: '2026-12', sum: 0 }, { month: '2027-01', sum: 7 }]);
    assert.deepEqual(groupExpenses(rows, ({ kind }) => [kind, kind]).map(({ key, expenses }) => [key, expenses.length]), [['a', 2], ['b', 1]]);
  });
});

describe('Expenses', () => {
  let t, api, founder, admin, manager, member, outsider, owner, department, project, travel, expense;
  const today = new Date().toISOString().slice(0, 10);
  before(async () => {
    t = await useTestDatabase();
    api = await startTestApi();
    [founder, admin, manager, member, outsider, owner] = await Promise.all([t.createUser('Boss', 'FOUNDER'), t.createUser('Asha', 'ADMIN'), t.createUser('Lead'), t.createUser('Mina'), t.createUser('Outsider'), t.createUser('Owner')]);
    department = (await t.query("INSERT INTO public.departments (name, manager_id) VALUES ('Events', $1) RETURNING id", [manager.id])).rows[0].id;
    for (const person of [manager, member]) await t.query('INSERT INTO public.department_members (department_id, user_id) VALUES ($1, $2)', [department, person.id]);
    project = (await t.query("INSERT INTO public.projects (name, owner_id) VALUES ('Meetup', $1) RETURNING id", [owner.id])).rows[0].id;
    await t.query('INSERT INTO public.project_members (project_id, user_id) VALUES ($1, $2)', [project, member.id]);
    travel = (await ok(member, 'GET', '/settings')).categories.find(({ name }) => name === 'Travel').id;
  });
  after(() => api.close());
  const send = (user, method, url, body) => api.request(user, method, `/api/v1/expenses${url}`, body);
  const ok = async (user, method, url, body) => { const { status, body: answer } = await send(user, method, url, body); assert.ok(status < 300, `${status} ${answer.error}`); return answer; };
  const status = async (...args) => (await send(...args)).status;
  const bell = async (user) => (await t.query('SELECT type FROM public.collaboration_notifications WHERE recipient_id = $1 ORDER BY created_at', [user.id])).rows.map(({ type }) => type);
  const upload = async (user) => {
    const { rows: [{ auth_user_id: folder }] } = await t.query('SELECT auth_user_id FROM public.profiles WHERE id = $1', [user.id]);
    const path = `${folder}/${crypto.randomUUID()}.jpg`;
    await t.query("INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('workspace-files', $1, '{\"size\": 10}')", [path]);
    return { path, name: 'ticket.jpg' };
  };
  const values = (more = {}) => ({ title: 'Train to Chennai', categoryId: travel, amount: '1200.50', currency: 'inr', spentOn: today, purpose: 'Meeting with the venue', departmentId: department, projectId: project, paidBy: 'PERSON', ...more });
  const decide = async (user, id, decision, note, code = 200) => {
    const { rows: [stage] } = await t.query("SELECT r.id, s.id AS stage FROM public.expenses e JOIN public.requests r ON r.id = e.request_id JOIN public.request_stages s ON s.request_id = r.id AND s.status = 'CURRENT' WHERE e.id = $1", [id]);
    const answer = await api.request(user, 'POST', `/api/v1/requests/${stage.id}/decision`, { stageId: stage.stage, decision, note });
    assert.equal(answer.status, code, answer.body.error);
  };
  const stateOf = async (id) => (await t.query('SELECT status FROM public.expenses WHERE id = $1', [id])).rows[0].status;
  const visible = async (user, id = expense) => (await t.as(user, 'SELECT 1 FROM public.expenses WHERE id = $1', [id])).rows.length;

  it('offers a report only for what somebody leads', async () => {
    const scopes = async (user) => (await ok(user, 'GET', '/settings')).scopes.map(({ key }) => key).filter((key) => key === 'all' || key.includes(department) || key.includes(project));
    assert.deepEqual([await scopes(member), await scopes(manager), await scopes(owner), await scopes(admin)], [[], [`department:${department}`], [`project:${project}`], ['all', `department:${department}`, `project:${project}`]]);
  });

  it('keeps a draft to the person who writes it', async () => {
    const receipt = await upload(member);
    const { expense: draft } = await ok(member, 'POST', '', values({ files: [receipt] }));
    expense = draft.id;
    assert.deepEqual([draft.status, draft.amount, draft.currency, draft.files.length, draft.canEdit, draft.canCancel], ['DRAFT', 1200.5, 'INR', 1, true, false]);
    for (const user of [founder, admin, manager, owner, outsider]) { assert.equal(await visible(user), 0); assert.equal(await status(user, 'GET', `/${expense}`), 404); }
    assert.equal(await status(admin, 'PUT', `/${expense}`, values()), 404);
    assert.equal(await status(admin, 'DELETE', `/${expense}`), 404);
    assert.equal((await t.as(founder, 'SELECT 1 FROM storage.objects WHERE name = $1', [receipt.path])).rows.length, 0, 'the receipt of a draft is private too');
  });

  it('refuses what cannot be right', async () => {
    for (const wrong of [{ amount: 0 }, { amount: -5 }, { amount: 'many' }, { currency: 'RS' }, { spentOn: '2999-01-01' }, { spentOn: '2026-02-31' }, { title: ' ' }, { categoryId: '' }, { paidBy: 'FRIEND' }]) assert.equal(await status(member, 'POST', '', values(wrong)), 400, JSON.stringify(wrong));
    assert.equal(await status(outsider, 'POST', '', values({ departmentId: null })), 403, 'a project of others');
    assert.equal(await status(outsider, 'POST', '', values({ projectId: null })), 403, 'a department of others');
    assert.equal(await status(member, 'POST', '', values({ purpose: '', submit: true })), 400);
    assert.equal((await ok(member, 'GET', '')).expenses.length, 1, 'nothing is left of what was refused');
    await assert.rejects(t.as(member, "UPDATE public.expenses SET status = 'APPROVED' WHERE id = $1", [expense]), /permission denied/);
  });

  it('shows a sent expense to those who decide or are responsible, and to nobody else', async () => {
    await ok(member, 'PUT', `/${expense}`, values({ submit: true }));
    assert.equal(await stateOf(expense), 'SUBMITTED');
    assert.deepEqual(await bell(manager), ['REQUEST_TO_DECIDE']);
    for (const user of [founder, admin, manager, owner]) assert.equal(await visible(user), 1);
    assert.equal(await visible(outsider), 0);
    assert.equal((await ok(outsider, 'GET', '?view=team')).expenses.length, 0);
    assert.equal(await status(member, 'PUT', `/${expense}`, values({ amount: 9999 })), 409, 'the amount cannot change under a decision');
    assert.equal(await status(member, 'DELETE', `/${expense}`), 409);
  });

  it('comes back for a correction, and pays back what was paid with own money', async () => {
    await decide(member, expense, 'APPROVE', '', 403);
    await decide(manager, expense, 'REQUEST_CHANGES', 'The amount does not fit the ticket.');
    const { expense: returned } = await ok(member, 'GET', `/${expense}`);
    assert.deepEqual([returned.status, returned.needsChanges, returned.answer, returned.canEdit], ['IN_REVIEW', true, 'The amount does not fit the ticket.', true]);
    assert.equal(await status(member, 'PUT', `/${expense}`, values({ amount: 1100 })), 400, 'it has to be sent');
    await ok(member, 'PUT', `/${expense}`, values({ amount: 1100, submit: true }));
    assert.match((await t.query('SELECT r.description FROM public.requests r JOIN public.expenses e ON e.request_id = r.id WHERE e.id = $1', [expense])).rows[0].description, /1,100/);
    await decide(manager, expense, 'APPROVE');
    assert.equal(await stateOf(expense), 'REIMBURSEMENT_PENDING');
    assert.ok((await bell(founder)).includes('EXPENSE_TO_PAY'));
  });

  it('lets only an Admin pay back, never their own expense, and never twice', async () => {
    const pay = (user, ids = [expense]) => status(user, 'POST', '/reimbursed', { ids, paidOn: today, note: 'Transfer 77' });
    assert.equal(await pay(member), 403);
    assert.equal(await pay(manager), 403);
    assert.equal(await status(member, 'GET', '?view=payable'), 403);
    assert.deepEqual((await ok(admin, 'GET', '?view=payable')).expenses.map(({ id }) => id), [expense]);
    const answers = await Promise.all([pay(admin), pay(founder)]);
    assert.deepEqual(answers.sort(), [200, 409]);
    const { expense: paid } = await ok(member, 'GET', `/${expense}`);
    assert.deepEqual([paid.status, paid.reimbursedOn, paid.reimbursementNote], ['REIMBURSED', today, 'Transfer 77']);
    assert.ok((await bell(member)).includes('EXPENSE_REIMBURSED'));
    assert.equal(await status(member, 'POST', `/${expense}/unpaid`, { reason: 'x' }), 403);
    await ok(admin, 'POST', `/${expense}/unpaid`, { reason: 'The bank sent it back' });
    assert.equal(await stateOf(expense), 'REIMBURSEMENT_PENDING');

    const { expense: own } = await ok(admin, 'POST', '', values({ projectId: null, submit: true }));
    await decide(admin, own.id, 'APPROVE', '', 403);
    await decide(founder, own.id, 'APPROVE');
    assert.equal(await pay(admin, [own.id]), 403);
    assert.equal(await pay(founder, [own.id]), 200);
  });

  it('follows the rules that the administrators set', async () => {
    assert.equal(await status(member, 'POST', '/categories', { name: 'Gifts' }), 403);
    assert.equal(await status(admin, 'POST', '/categories', { name: 'travel' }), 409);
    const { id } = await ok(admin, 'POST', '/categories', { name: 'Hotel', needsReceipt: true, maxAmount: 500, currency: 'INR', aboveLimit: 'REFUSE' });
    const hotel = (more) => send(member, 'POST', '', values({ categoryId: id, submit: true, ...more }));
    assert.match((await hotel({ amount: 100 })).body.error, /Add the receipt/);
    assert.match((await hotel({ amount: 501, files: [await upload(member)] })).body.error, /limit/);
    await ok(admin, 'PUT', `/categories/${id}`, { name: 'Hotel', maxAmount: 500, currency: 'INR', aboveLimit: 'FOUNDER' });
    const { body: { expense: above } } = await hotel({ amount: 501 });
    await decide(manager, above.id, 'APPROVE');
    assert.equal(await stateOf(above.id), 'IN_REVIEW', 'the first of two steps');
    await decide(founder, above.id, 'REJECT', 'Take the other hotel next time.');
    assert.equal(await stateOf(above.id), 'REJECTED');
    assert.equal(await status(admin, 'DELETE', `/categories/${id}`), 409);
    await ok(admin, 'PUT', `/categories/${id}`, { name: 'Hotel', isActive: false });
    assert.equal((await hotel({ amount: 5 })).status, 409);
  });

  it('leaves out the payment when the company paid, and lets people cancel and delete', async () => {
    const { expense: card } = await ok(member, 'POST', '', values({ paidBy: 'COMPANY', submit: true }));
    await decide(manager, card.id, 'APPROVE');
    assert.equal(await stateOf(card.id), 'APPROVED');
    const { expense: wrong } = await ok(member, 'POST', '', values({ submit: true, files: [await upload(member)] }));
    assert.equal(wrong.similar.length, 1, 'the same amount on the same day');
    assert.equal(await status(outsider, 'POST', `/${wrong.id}/cancel`), 404);
    await ok(member, 'POST', `/${wrong.id}/cancel`);
    assert.equal(await stateOf(wrong.id), 'CANCELLED');
    const receipt = await upload(member);
    const { expense: draft } = await ok(member, 'POST', '', values({ files: [receipt] }));
    await ok(member, 'PUT', `/${draft.id}`, values({ removeFiles: [draft.files[0].id], files: [await upload(member)] }));
    await ok(member, 'DELETE', `/${draft.id}`);
    assert.equal((await t.query('SELECT 1 FROM private.storage_cleanup_queue WHERE name = $1', [receipt.path])).rows.length, 1);
    assert.equal((await t.query("SELECT 1 FROM public.workspace_files WHERE entity_type = 'expense' AND entity_id = $1", [draft.id])).rows.length, 0);
  });

  it('reports only what the person may see, and keeps budgets to the owner and the Admins', async () => {
    const report = async (user, scope) => (await ok(user, 'GET', `/report?from=${today}&to=${today}&scope=${scope}`)).expenses;
    assert.equal((await report(member, 'mine')).length, 3);
    assert.equal((await report(outsider, 'all')).length, 0);
    assert.equal((await report(outsider, `project:${project}`)).length, 0);
    assert.ok((await report(owner, `project:${project}`)).length > 0);
    assert.equal((await report(admin, 'all')).length, 4);
    assert.equal(await status(member, 'GET', `/report?from=${today}&to=2020-01-01`), 400);
    assert.equal(await status(owner, 'PUT', `/budgets/${project}`, { amount: 5000, currency: 'INR' }), 403);
    const { budgets: [budget] } = await ok(admin, 'PUT', `/budgets/${project}`, { amount: 5000, currency: 'INR' });
    assert.deepEqual([budget.amount, budget.spent, budget.waiting], [5000, 1100 + 1200.5, 0]);
    assert.equal((await ok(owner, 'GET', '/budgets')).budgets.length, 1);
    assert.equal((await ok(member, 'GET', '/budgets')).budgets.length, 0);
    assert.deepEqual((await ok(member, 'GET', `/${expense}`)).expense.budgets, []);
    assert.equal((await ok(admin, 'PUT', `/budgets/${project}`, { amount: '', currency: 'INR' })).budgets.length, 0);
  });

  it('tells automations about each step once', async () => {
    for (const trigger of ['EXPENSE_SUBMITTED', 'EXPENSE_APPROVED', 'EXPENSE_REIMBURSED']) {
      await t.query("INSERT INTO public.workflows (name, owner_id, status, trigger, draft, live) VALUES ('Watch it', $1, 'ACTIVE', $2, '{}', '{}')", [founder.id, trigger]);
    }
    const { expense: sent } = await ok(member, 'POST', '', values({ submit: true }));
    await decide(manager, sent.id, 'APPROVE');
    for (const action of ['reimbursed', 'unpaid', 'reimbursed']) await ok(admin, 'POST', action === 'unpaid' ? `/${sent.id}/unpaid` : '/reimbursed', { ids: [sent.id], paidOn: today, reason: 'Sent back' });
    assert.deepEqual((await t.query("SELECT event FROM public.workflow_events WHERE entity_id = $1 ORDER BY id", [sent.id])).rows.map(({ event }) => event), ['EXPENSE_SUBMITTED', 'EXPENSE_APPROVED', 'EXPENSE_REIMBURSED', 'EXPENSE_REIMBURSED']);
  });
});
