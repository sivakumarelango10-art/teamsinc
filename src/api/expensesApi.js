import { cleanUpDeletedFiles } from './storageCleanupApi.js';
import { callsTo, workspaceFiles } from './workspaceApi.js';

const { get, post, put, remove } = callsTo('/expenses');
const expense = async (call) => (await call).expense;

export const expensesApi = {
  /** { categories, projects, departments, scopes, canManage, currency } */
  getSettings: () => get('/settings'),
  /** view: 'mine', 'team' or 'payable' */
  getExpenses: async (filters) => (await get('', filters)).expenses,
  getExpense: (id) => expense(get(`/${id}`)),
  /** `submit` sends it for approval. `removeFiles` are ids of receipts that go away. */
  async save(id, { files = [], ...values }) {
    const saved = await workspaceFiles.saveWith(files, (uploaded) => expense(id ? put(`/${id}`, { ...values, files: uploaded }) : post('', { ...values, files: uploaded })));
    if (values.removeFiles?.length) cleanUpDeletedFiles();
    return saved;
  },
  async remove(id) {
    await remove(`/${id}`);
    cleanUpDeletedFiles();
  },
  cancel: (id) => expense(post(`/${id}/cancel`)),
  markReimbursed: (values) => post('/reimbursed', values),
  undoReimbursement: (id, reason) => expense(post(`/${id}/unpaid`, { reason })),

  /** { expenses, isCut }. scope: 'mine', 'all', 'department:<id>' or 'project:<id>' */
  getReport: (filters) => get('/report', filters),
  getBudgets: async () => (await get('/budgets')).budgets,
  saveBudget: async (projectId, values) => (await put(`/budgets/${projectId}`, values)).budgets,
  saveCategory: (id, values) => (id ? put(`/categories/${id}`, values) : post('/categories', values)),
  removeCategory: (id) => remove(`/categories/${id}`)
};
