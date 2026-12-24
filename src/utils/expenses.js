/** Words and rules about expenses that the pages and the server share. */
import { sumByCurrency } from './clients.js';

export const EXPENSE_STATUSES = {
  DRAFT: ['Draft', 'quiet'], SUBMITTED: ['Submitted', 'info'], IN_REVIEW: ['Under review', 'info'], APPROVED: ['Approved', 'good'], REJECTED: ['Rejected', 'bad'],
  REIMBURSEMENT_PENDING: ['To be paid back', 'warn'], REIMBURSED: ['Paid back', 'good'], CANCELLED: ['Cancelled', 'quiet']
};
export const PAID_BY = { PERSON: 'My own money', COMPANY: 'Money of the company' };
export const ABOVE_LIMIT = { FOUNDER: 'The Founder decides as well', REFUSE: 'It cannot be sent' };
export const describeAboveLimit = (value) => ({ FOUNDER: 'the Founder decides as well', REFUSE: 'it cannot be sent' })[value];
/** Waits for a decision. */
export const UNDECIDED = ['SUBMITTED', 'IN_REVIEW'];
/** The company accepted it, so it counts as spent. */
export const ACCEPTED = ['APPROVED', 'REIMBURSEMENT_PENDING', 'REIMBURSED'];

export const expenseReference = (number) => `EXP-${String(number).padStart(4, '0')}`;

/** [[currency, sum]], largest first. Amounts in different currencies are never added. */
export const sumExpenses = (expenses) => sumByCurrency(expenses.map(({ amount, currency }) => ({ value: amount, currency })));

/** Whether a limit of the category applies. A limit in another currency says nothing about this amount. */
export const isAboveLimit = (category, amount, currency) => Boolean(category?.maxAmount) && category.currency === currency && Number(amount) > category.maxAmount;

/** Accepted expenses in groups, the largest first. `keyOf` gives [key, name]. */
export function groupExpenses(expenses, keyOf) {
  const groups = new Map();
  for (const expense of expenses) {
    const [key, name] = keyOf(expense);
    if (!groups.has(key)) groups.set(key, { key, name, expenses: [] });
    groups.get(key).expenses.push(expense);
  }
  return [...groups.values()].map((group) => ({ ...group, sums: sumExpenses(group.expenses) })).sort((a, b) => (b.sums[0]?.[1] || 0) - (a.sums[0]?.[1] || 0));
}

/** One row for every month from the first to the last day, also for a month without expenses: { month: 'YYYY-MM', sum }. */
export function sumByMonth(expenses, currency, from, to) {
  const months = [];
  for (let [year, month] = from.split('-').map(Number); `${year}-${String(month).padStart(2, '0')}` <= to.slice(0, 7); month === 12 ? (year += 1, month = 1) : month += 1) {
    months.push({ month: `${year}-${String(month).padStart(2, '0')}`, sum: 0 });
  }
  for (const { spentOn, amount, currency: own } of expenses) {
    const row = own === currency && months.find(({ month }) => month === spentOn.slice(0, 7));
    if (row) row.sum += Number(amount);
  }
  return months;
}
