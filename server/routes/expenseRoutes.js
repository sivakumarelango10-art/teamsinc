import express from 'express';
import { requireUserAuth } from '../middleware/auth.js';
import * as expenses from '../services/expenseService.js';
import { answer, withBody } from '../utils/answer.js';

const router = express.Router();
router.use(requireUserAuth, withBody);
const done = (run) => answer(null, async (req) => { await run(req); return {}; });

router.get('/', answer('expenses', ({ user, query }) => expenses.listExpenses(user, query)));
router.post('/', answer('expense', ({ user, body }) => expenses.saveExpense(user, null, body), 201));
router.get('/settings', answer(null, ({ user }) => expenses.getExpenseSettings(user)));
router.get('/report', answer(null, ({ user, query }) => expenses.getExpenseReport(user, query)));
router.post('/reimbursed', answer('count', ({ user, body }) => expenses.markReimbursed(user, body)));

router.post('/categories', answer('id', ({ user, body }) => expenses.saveExpenseCategory(user, null, body), 201));
router.put('/categories/:id', answer('id', ({ user, params, body }) => expenses.saveExpenseCategory(user, params.id, body)));
router.delete('/categories/:id', done(({ user, params }) => expenses.deleteExpenseCategory(user, params.id)));
router.get('/budgets', answer('budgets', ({ user, query }) => expenses.listBudgets(user, query.project)));
router.put('/budgets/:projectId', answer('budgets', ({ user, params, body }) => expenses.saveBudget(user, params.projectId, body)));

router.get('/:id', answer('expense', ({ user, params }) => expenses.getExpense(user, params.id)));
router.put('/:id', answer('expense', ({ user, params, body }) => expenses.saveExpense(user, params.id, body)));
router.delete('/:id', done(({ user, params }) => expenses.deleteExpense(user, params.id)));
router.post('/:id/cancel', answer('expense', ({ user, params }) => expenses.cancelExpense(user, params.id)));
router.post('/:id/unpaid', answer('expense', ({ user, params, body }) => expenses.undoReimbursement(user, params.id, body)));

export default router;
