import React, { useCallback, useState } from 'react';
import { BarChart3, Download } from 'lucide-react';
import { format } from 'date-fns';
import { expensesApi } from '../../api/expensesApi';
import { useLoaded } from '../../hooks/useLoaded';
import { addDays, monthOf, today } from '../../utils/calendarDays';
import { showMoney } from '../../utils/clients';
import { downloadCsv } from '../../utils/downloadCsv';
import { ACCEPTED, EXPENSE_STATUSES, groupExpenses, PAID_BY, sumByMonth, sumExpenses, UNDECIDED } from '../../utils/expenses';
import { Bar, Figures, Loaded, Nothing, Panel, Person, QUIET, Select, toDate } from '../workspace/ui';
import { Columns } from '../workspace/Columns';
import { BudgetLine } from './ExpenseView';

const year = () => today().slice(0, 4);
const PERIODS = {
  month: ['This month', () => monthOf(today())], lastMonth: ['Last month', () => monthOf(addDays(monthOf(today())[0], -1))], quarter: ['Last 3 months', () => [monthOf(addDays(monthOf(today())[0], -32))[0], today()]],
  year: ['This year', () => [`${year()}-01-01`, today()]], lastYear: ['Last year', () => [`${year() - 1}-01-01`, `${year() - 1}-12-31`]]
};

const Shares = ({ title, rows, currency }) => {
  const largest = Math.max(...rows.map(({ sum }) => sum), 1);
  return (
    <Panel title={title}>
      <ul className="space-y-3 p-4">
        {rows.map(({ key, name, sum }) => (
          <li key={key} className="text-xs text-neutral-200">
            <span className="mb-1.5 flex justify-between gap-3"><span className="min-w-0 truncate">{name}</span><span className="tabular-nums text-neutral-400">{showMoney(sum, currency)}</span></span>
            <Bar value={(sum / largest) * 100} label={typeof name === 'string' ? name : 'Share'} />
          </li>
        ))}
      </ul>
    </Panel>
  );
};

/** Expenses of a period, by month, category, project, department and person. Every currency is shown for itself. */
export const ExpenseReport = ({ settings, version, onShowBudgets }) => {
  const [period, setPeriod] = useState('year');
  const [scope, setScope] = useState(settings.scopes[0]?.key || 'mine');
  const [wanted, setWanted] = useState('');
  const load = useCallback(() => { const [from, to] = PERIODS[period][1](); return expensesApi.getReport({ from, to, scope }); }, [period, scope]);
  const state = useLoaded(load, { tables: ['expenses'], version, failure: 'The report could not be loaded.' });
  const loadBudgets = useCallback(() => expensesApi.getBudgets(), []);
  const budgets = useLoaded(loadBudgets, { version, failure: 'The budgets could not be loaded.' });
  const all = state.data?.expenses || [];
  const currencies = sumExpenses(all).map(([currency]) => currency);
  const currency = currencies.includes(wanted) ? wanted : currencies[0];
  const expenses = all.filter((expense) => expense.currency === currency);
  const accepted = expenses.filter(({ status }) => ACCEPTED.includes(status));
  const sum = (...statuses) => { const rows = expenses.filter(({ status }) => statuses.includes(status)); return [showMoney(sumExpenses(rows)[0]?.[1] || 0, currency), rows.length === 1 ? '1 expense' : `${rows.length} expenses`]; };
  const shares = (keyOf) => groupExpenses(accepted, keyOf).map(({ key, name, sums }) => ({ key, name, sum: sums[0][1] }));
  const months = sumByMonth(accepted, currency, ...PERIODS[period][1]()).map(({ month, sum: total }) => ({ key: month, label: format(toDate(`${month}-01`), 'MMM'), name: format(toDate(`${month}-01`), 'MMMM yyyy'), value: total }));
  const save = () => downloadCsv(`expenses-${period}.csv`, ['Number', 'Title', 'Person', 'Category', 'Day', 'Amount', 'Currency', 'Paid with', 'Status', 'Project', 'Department', 'Business purpose', 'Paid back on', 'Reference'],
    all.map((e) => [e.reference, e.title, e.person?.full_name || '', e.category.name, e.spentOn, e.amount.toFixed(2), e.currency, PAID_BY[e.paidBy], EXPENSE_STATUSES[e.status][0], e.project?.name || '', e.department?.name || '', e.purpose, e.reimbursedOn || '', e.reimbursementNote]));
  const shownBudgets = (budgets.data || []).filter(({ projectId }) => scope === 'all' || scope === `project:${projectId}`);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Select label="Period" value={period} onChange={setPeriod} options={Object.entries(PERIODS).map(([key, [name]]) => [key, name])} />
        {settings.scopes.length > 0 && <Select label="Whose expenses" value={scope} onChange={setScope} options={[...settings.scopes.map(({ key, name }) => [key, key.startsWith('department') ? `Department: ${name}` : key.startsWith('project') ? `Project: ${name}` : name]), ['mine', 'Only mine']]} />}
        {currencies.length > 1 && <Select label="Currency" value={currency} onChange={setWanted} options={currencies.map((key) => [key, key])} />}
        <button type="button" disabled={!all.length} className={`${QUIET} sm:ml-auto`} onClick={save}><Download className="h-3.5 w-3.5" /> CSV</button>
      </div>
      {state.data?.isCut && <p className="text-xs text-amber-300">These are more than 5,000 expenses. Choose a shorter period to see all of them.</p>}
      {shownBudgets.length > 0 && <Panel title="Budgets" actions={settings.canManage && <button type="button" className={QUIET} onClick={onShowBudgets}>Change budgets</button>}><ul className="grid gap-5 p-4 sm:grid-cols-2">{shownBudgets.map((budget) => <li key={`${budget.projectId}${budget.currency}`}><p className="mb-1.5 truncate text-xs font-semibold text-white">{budget.projectName}</p><BudgetLine budget={budget} /></li>)}</ul></Panel>}
      <Loaded {...state} isEmpty={!all.length} empty={<Nothing icon={BarChart3} title="No expenses in this period">Choose another period to look further back.</Nothing>}>
        {currency && <>
          <Figures items={[['Approved', ...sum(...ACCEPTED)], ['Waits for a decision', ...sum(...UNDECIDED)], ['To be paid back', ...sum('REIMBURSEMENT_PENDING')], ['Paid back', ...sum('REIMBURSED')]]} />
          {accepted.length > 0 ? (
            <div className="grid items-start gap-4 lg:grid-cols-2">
              {months.length > 1 && <Panel title="Approved by month"><Columns label="Approved by month" rows={months} show={(value) => showMoney(value, currency)} /></Panel>}
              <Shares title="By category" currency={currency} rows={shares(({ category }) => [category.id, category.name])} />
              <Shares title="By project" currency={currency} rows={shares(({ project }) => [project?.id || '', project?.name || 'Without a project'])} />
              <Shares title="By department" currency={currency} rows={shares(({ department }) => [department?.id || '', department?.name || 'Without a department'])} />
              {scope !== 'mine' && <Shares title="By person" currency={currency} rows={shares(({ person }) => [person?.id || '', <Person key="p" person={person} fallback="A former member" />])} />}
            </div>
          ) : <p className="text-xs text-neutral-400">Nothing was approved in this period, so there is nothing to compare yet.</p>}
        </>}
      </Loaded>
    </div>
  );
};
