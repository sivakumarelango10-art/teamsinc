import React, { useCallback, useState } from 'react';
import { ClipboardCheck, Pencil } from 'lucide-react';
import { Link } from 'react-router-dom';
import { expensesApi } from '../../api/expensesApi';
import { useLoaded } from '../../hooks/useLoaded';
import { showMoney } from '../../utils/clients';
import { EXPENSE_STATUSES, PAID_BY } from '../../utils/expenses';
import { ActionButton, Bar, Chip, DANGER, Facts, FileList, Heading, History, Loaded, Person, PRIMARY, QUIET, RecordDialog, showDay } from '../workspace/ui';
import { ExpenseDialog, PayDialog, UnpaidDialog } from './ExpenseForms';

export const StatusChip = ({ expense }) => {
  const [label, tone] = expense.needsChanges ? ['Changes needed', 'warn'] : EXPENSE_STATUSES[expense.status];
  return <Chip tone={tone}>{label}</Chip>;
};

const WORDS = {
  'expense.created': () => 'wrote it down', 'expense.submitted': ({ detail }) => `sent it for approval${detail.aboveLimit ? '. It is above the limit of the category' : ''}`, 'expense.resubmitted': () => 'corrected it and sent it again',
  'expense.step_approved': () => 'approved the first part', 'expense.approved': ({ detail }) => `approved it${detail.note ? `: ${detail.note}` : ''}`, 'expense.rejected': ({ detail }) => `rejected it: ${detail.note}`,
  'expense.changes_requested': ({ detail }) => `asked for changes: ${detail.note}`, 'expense.cancelled': () => 'cancelled it', 'expense.reimbursed': ({ detail }) => `paid it back on ${showDay(detail.on)}${detail.note ? ` (${detail.note})` : ''}`,
  'expense.payment_undone': ({ detail }) => `took the payment back: ${detail.reason}`
};
const inWords = (entry) => WORDS[entry.action]?.(entry);

export const BudgetLine = ({ budget }) => {
  const { amount, spent, waiting, currency } = budget;
  return (
    <div className="space-y-1.5 text-xs">
      <Bar value={(spent / amount) * 100} label={`Budget of ${budget.projectName}`} tone={spent > amount ? 'bg-red-400' : 'bg-white'} />
      <p className={`tabular-nums ${spent > amount ? 'text-red-300' : 'text-neutral-400'}`}>{showMoney(spent, currency)} of {showMoney(amount, currency)}{spent > amount && `, ${showMoney(spent - amount, currency)} too much`}{waiting > 0 && `. ${showMoney(waiting, currency)} waits for a decision`}</p>
    </div>
  );
};

/** One expense with its receipts, what happened to it, and what this person may do. */
export const ExpenseView = ({ id, settings, onChanged, onOpen, onClose }) => {
  const [dialog, setDialog] = useState(null);
  const load = useCallback(() => expensesApi.getExpense(id), [id]);
  const state = useLoaded(load, { tables: ['expenses'], failure: 'This expense could not be loaded.' });
  const expense = state.data;
  const changed = async () => { await state.reload(); onChanged(); };
  const isWaiting = ['SUBMITTED', 'IN_REVIEW'].includes(expense?.status) && !expense?.needsChanges;

  return (
    <RecordDialog
      title={expense?.title || 'Expense'} subtitle={expense && <span className="flex flex-wrap items-center gap-2">{expense.reference}<StatusChip expense={expense} /></span>} onClose={onClose}
      footer={expense && <>
        {expense.canCancel && <ActionButton className={DANGER} failure="The expense could not be cancelled." done="The expense is cancelled." onAction={async () => { await expensesApi.cancel(id); await changed(); }}>Cancel expense</ActionButton>}
        {expense.isMine && expense.status === 'DRAFT' && <ActionButton className={DANGER} failure="The draft could not be deleted." done="The draft is deleted." onAction={async () => { await expensesApi.remove(id); onChanged(); onClose(); }}>Delete draft</ActionButton>}
        {expense.canEdit && settings && <button type="button" className={PRIMARY} onClick={() => setDialog('edit')}><Pencil className="h-3.5 w-3.5" /> {expense.needsChanges ? 'Correct it' : 'Change or send'}</button>}
        {expense.requestId && !expense.isMine && isWaiting && <Link to={`/requests?request=${expense.requestId}`} className={PRIMARY}><ClipboardCheck className="h-3.5 w-3.5" /> Go to the decision</Link>}
        {expense.canUndoPayment && <button type="button" className={QUIET} onClick={() => setDialog('unpaid')}>Not paid after all</button>}
        {expense.canPay && <button type="button" className={PRIMARY} onClick={() => setDialog('pay')}>Mark as paid back</button>}
      </>}
    >
      <Loaded {...state} isEmpty={!expense} empty={null}>
        {expense && <>
          <p className="text-3xl font-extrabold tabular-nums tracking-tight text-white">{showMoney(expense.amount, expense.currency)}</p>
          {expense.answer && ['IN_REVIEW', 'REJECTED'].includes(expense.status) && <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-300">{expense.answer}</p>}
          {expense.similar.length > 0 && !expense.isMine && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-300">
              The same amount was spent on the same day. Check that it is not the same receipt:{' '}
              {expense.similar.map(({ id: other, reference, title, personName }, index) => <React.Fragment key={other}>{index > 0 && ', '}<button type="button" className="font-semibold underline" onClick={() => onOpen(other)}>{reference} {title}{personName && ` (${personName})`}</button></React.Fragment>)}
            </div>
          )}
          <Facts items={[
            ['Business purpose', expense.purpose], ['Spent by', <Person key="person" person={expense.person} fallback="A former member" />], ['Day', showDay(expense.spentOn)], ['Category', expense.category.name], ['Paid with', PAID_BY[expense.paidBy].replace('My own', 'Own')],
            ['Project', expense.project && <Link className="underline" to={`/projects?project=${expense.project.id}`}>{expense.project.name}</Link>], ['Department', expense.department?.name],
            ['Paid back', expense.reimbursedOn && `${showDay(expense.reimbursedOn)}${expense.reimbursementNote ? `, ${expense.reimbursementNote}` : ''}`], ['Description', expense.description && <span className="whitespace-pre-wrap">{expense.description}</span>]
          ]} />
          <section className="space-y-2"><Heading>Receipts</Heading>{expense.files.length ? <FileList files={expense.files} /> : <p className="text-xs text-neutral-400">No receipt was added.</p>}</section>
          {expense.budgets.length > 0 && <section className="space-y-3"><Heading>Budget of the project</Heading>{expense.budgets.map((budget) => <BudgetLine key={budget.currency} budget={budget} />)}</section>}
          <section className="space-y-3"><Heading>History</Heading><History entries={expense.history} words={inWords} /></section>
        </>}
      </Loaded>
      {dialog === 'edit' && <ExpenseDialog expense={expense} settings={settings} onSaved={changed} onClose={() => setDialog(null)} />}
      {dialog === 'pay' && <PayDialog expenses={[expense]} onSaved={changed} onClose={() => setDialog(null)} />}
      {dialog === 'unpaid' && <UnpaidDialog expense={expense} onSaved={changed} onClose={() => setDialog(null)} />}
    </RecordDialog>
  );
};
