import React, { useCallback, useDeferredValue, useState } from 'react';
import { Banknote, Receipt } from 'lucide-react';
import { expensesApi } from '../../api/expensesApi';
import { useLoaded } from '../../hooks/useLoaded';
import { showMoney } from '../../utils/clients';
import { EXPENSE_STATUSES, sumExpenses } from '../../utils/expenses';
import { Loaded, Nothing, Panel, PRIMARY, SearchField, Select, showDay } from '../workspace/ui';
import { PayDialog } from './ExpenseForms';
import { StatusChip } from './ExpenseView';

export const showSumsOf = (expenses) => sumExpenses(expenses).map(([currency, sum]) => showMoney(sum, currency)).join(' + ') || 'None';

const ExpenseRow = ({ expense, withPerson, onOpen }) => (
  <button type="button" onClick={() => onOpen(expense.id)} className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3.5 text-left transition hover:bg-neutral-900/70 sm:grid-cols-[minmax(0,1fr)_9rem_8.5rem]">
    <span className="min-w-0">
      <span className="block truncate text-sm font-semibold text-white">{expense.title}</span>
      <span className="mt-0.5 block truncate text-xs text-neutral-400">{[withPerson && (expense.person?.full_name || 'A former member'), showDay(expense.spentOn), expense.category.name, expense.project?.name].filter(Boolean).join(', ')}</span>
    </span>
    <span className="text-right text-sm font-semibold tabular-nums text-white">{showMoney(expense.amount, expense.currency)}</span>
    <span className="col-span-2 sm:col-span-1 sm:text-right"><StatusChip expense={expense} /></span>
  </button>
);

/** view: 'mine' or 'team' */
export const ExpenseList = ({ view, version, onOpen, action }) => {
  const [status, setStatus] = useState('');
  const [text, setText] = useState('');
  const search = useDeferredValue(text);
  const load = useCallback(() => expensesApi.getExpenses({ view, status, search }), [view, status, search]);
  const state = useLoaded(load, { tables: ['expenses'], version, failure: 'The expenses could not be loaded.' });
  const isFiltered = Boolean(status || search);
  const statuses = Object.entries(EXPENSE_STATUSES).filter(([key]) => view === 'mine' || key !== 'DRAFT');
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <SearchField label={view === 'mine' ? 'Search by title, purpose or number' : 'Search by title, person or project'} value={text} onChange={setText} />
        <Select label="Status" value={status} onChange={setStatus} options={[['', 'Every status'], ...statuses.map(([key, [name]]) => [key, name])]} />
      </div>
      <Loaded {...state} isEmpty={!state.data?.length} empty={isFiltered
        ? <Nothing icon={Receipt} title="Nothing matches">Change the search or the status.</Nothing>
        : <Nothing icon={Receipt} title={view === 'mine' ? 'You have not written down an expense' : 'No expenses of others yet'} action={view === 'mine' && action}>{view === 'mine' ? 'Take a picture of the receipt and send it. You see here when it is approved and paid back.' : 'Expenses appear here as soon as somebody sends one for your department or project.'}</Nothing>}>
        <Panel><ul className="divide-y divide-neutral-800">{state.data?.map((expense) => <li key={expense.id}><ExpenseRow expense={expense} withPerson={view !== 'mine'} onOpen={onOpen} /></li>)}</ul></Panel>
      </Loaded>
    </div>
  );
};

/** What waits to be paid back, for the Founder and Admins. Several can be marked at once. */
export const Payable = ({ version, onOpen }) => {
  const [chosen, setChosen] = useState([]);
  const [isPaying, setIsPaying] = useState(false);
  const load = useCallback(() => expensesApi.getExpenses({ view: 'payable' }), []);
  const state = useLoaded(load, { tables: ['expenses'], version, failure: 'The list could not be loaded.' });
  const expenses = state.data || [];
  const mine = expenses.filter(({ isMine }) => isMine).length;
  const selectable = expenses.filter(({ isMine }) => !isMine);
  const selected = selectable.filter(({ id }) => chosen.includes(id));
  const toggle = (id) => setChosen((prev) => (prev.includes(id) ? prev.filter((other) => other !== id) : [...prev, id]));
  return (
    <Loaded {...state} isEmpty={!expenses.length} empty={<Nothing icon={Banknote} title="Everything is paid back">Approved expenses that somebody paid with their own money appear here.</Nothing>}>
      <Panel title={`${showSumsOf(expenses)} to pay back`} actions={<button type="button" className={PRIMARY} disabled={!selected.length} onClick={() => setIsPaying(true)}>{selected.length ? `Mark ${selected.length} as paid back` : 'Choose expenses'}</button>}>
        {selectable.length > 1 && <label className="flex cursor-pointer items-center gap-3 border-b border-neutral-800 px-4 py-3 text-xs font-semibold text-neutral-300"><input type="checkbox" className="h-4 w-4 accent-white" checked={selected.length === selectable.length} onChange={(e) => setChosen(e.target.checked ? selectable.map(({ id }) => id) : [])} /> All of them{selected.length > 0 && <span className="ml-auto tabular-nums text-white">{showSumsOf(selected)}</span>}</label>}
        <ul className="divide-y divide-neutral-800">
          {expenses.map((expense) => (
            <li key={expense.id} className="flex items-center pl-4">
              <input type="checkbox" className="h-4 w-4 shrink-0 accent-white disabled:opacity-40" disabled={expense.isMine} checked={selected.includes(expense)} onChange={() => toggle(expense.id)} aria-label={`Choose ${expense.title}`} />
              <div className="min-w-0 flex-1"><ExpenseRow expense={expense} withPerson onOpen={onOpen} /></div>
            </li>
          ))}
        </ul>
        {mine > 0 && <p className="border-t border-neutral-800 px-4 py-3 text-xs text-neutral-400">Somebody else has to pay back your own {mine === 1 ? 'expense' : 'expenses'}.</p>}
      </Panel>
      {isPaying && <PayDialog expenses={selected} onSaved={() => { setChosen([]); state.reload(); }} onClose={() => setIsPaying(false)} />}
    </Loaded>
  );
};
