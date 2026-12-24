import React, { useState } from 'react';
import { expensesApi } from '../../api/expensesApi';
import { today } from '../../utils/calendarDays';
import { showMoney } from '../../utils/clients';
import { ABOVE_LIMIT, describeAboveLimit, isAboveLimit, PAID_BY, sumExpenses } from '../../utils/expenses';
import { CheckField, FIELD, Field, FormDialog } from '../common/FormDialog';
import { FileList, FilePicker } from '../workspace/ui';

/** The values of a form and a handler for each field. */
function useValues(start) {
  const [values, setValues] = useState(start);
  const put = (field, value) => setValues((prev) => ({ ...prev, [field]: value }));
  return [values, (field) => (event) => put(field, event.target.value), put];
}
const TWO = 'grid gap-3 sm:grid-cols-2';
const Options = ({ rows }) => rows.map(({ id, name }) => <option key={id} value={id}>{name}</option>);
/** Keeps a choice in the list that is not offered any more, e.g. a completed project. */
const withCurrent = (rows, current) => (current && !rows.some(({ id }) => id === current.id) ? [...rows, current] : rows);

const Money = ({ label, amount, currency, onAmount, onCurrency, ...rest }) => (
  <div className="grid grid-cols-[1fr_6rem] gap-3">
    <Field label={label} optional={!rest.required}><input type="number" min="0.01" step="0.01" inputMode="decimal" value={amount} onChange={onAmount} className={FIELD} {...rest} /></Field>
    <Field label="Currency"><input required pattern="[A-Za-z]{3}" title="Three letters, for example INR" maxLength={3} value={currency} onChange={onCurrency} className={`${FIELD} uppercase`} /></Field>
  </div>
);

/** What the administrators decided about this category, in words. */
const CategoryRules = ({ category, amount, currency }) => {
  const rules = [category?.needsReceipt && 'Needs a receipt.', category?.maxAmount && `Limit ${showMoney(category.maxAmount, category.currency)}. Above it: ${describeAboveLimit(category.aboveLimit)}.`].filter(Boolean);
  if (!category || (!rules.length && !category.description)) return null;
  const isAbove = isAboveLimit(category, amount, currency.toUpperCase());
  return <p className={`text-xs leading-relaxed ${isAbove ? 'text-amber-300' : 'text-neutral-400'}`}>{[category.description, ...rules, isAbove && 'This amount is above the limit.'].filter(Boolean).join(' ')}</p>;
};

/** Writes down, changes or corrects an expense. A returned one can only be sent again. */
export const ExpenseDialog = ({ expense, settings, onSaved, onClose }) => {
  const isReturned = Boolean(expense?.needsChanges);
  const [values, on] = useValues({
    title: expense?.title || '', amount: expense?.amount ?? '', currency: expense?.currency || settings.currency, spentOn: expense?.spentOn || today(), categoryId: expense?.category.id || '', paidBy: expense?.paidBy || 'PERSON', purpose: expense?.purpose || '',
    description: expense?.description || '', projectId: expense?.project?.id || '', departmentId: expense ? expense.department?.id || '' : settings.departments.length === 1 ? settings.departments[0].id : ''
  });
  const [files, setFiles] = useState([]);
  const [removed, setRemoved] = useState([]);
  const [isDraft, setIsDraft] = useState(false);
  const categories = withCurrent(settings.categories.filter(({ isActive }) => isActive), expense?.category);
  const save = async () => onSaved(await expensesApi.save(expense?.id, { ...values, files, removeFiles: removed, submit: !isDraft }));
  return (
    <FormDialog title={isReturned ? 'Correct the expense' : expense ? 'Change the draft' : 'New expense'} submitLabel={isDraft ? 'Save draft' : isReturned ? 'Send again' : 'Send for approval'} failure="The expense could not be saved." onSubmit={save} onClose={onClose}>
      {isReturned && expense.answer && <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-300">{expense.answer}</p>}
      <Field label="What did you pay for?"><input data-autofocus required minLength={2} maxLength={160} value={values.title} onChange={on('title')} className={FIELD} placeholder="Train to Chennai" /></Field>
      <Money label="Amount" required amount={values.amount} currency={values.currency} onAmount={on('amount')} onCurrency={on('currency')} />
      <div className={TWO}>
        <Field label="Category"><select required value={values.categoryId} onChange={on('categoryId')} className={FIELD}><option value="">Choose</option><Options rows={categories} /></select></Field>
        <Field label="Day"><input type="date" required max={today()} value={values.spentOn} onChange={on('spentOn')} className={FIELD} /></Field>
      </div>
      <CategoryRules category={settings.categories.find(({ id }) => id === values.categoryId)} amount={values.amount} currency={values.currency} />
      <Field label="Business purpose" optional={isDraft}><textarea required={!isDraft} rows={2} maxLength={1000} value={values.purpose} onChange={on('purpose')} className={FIELD} placeholder="Meeting with the owner of the venue" /></Field>
      <Field label="Paid with"><select value={values.paidBy} onChange={on('paidBy')} className={FIELD}>{Object.entries(PAID_BY).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>
      <div className={TWO}>
        <Field label="Project" optional><select value={values.projectId} onChange={on('projectId')} className={FIELD}><option value="">None</option><Options rows={withCurrent(settings.projects, expense?.project)} /></select></Field>
        <Field label="Department" optional><select value={values.departmentId} onChange={on('departmentId')} className={FIELD}><option value="">None</option><Options rows={withCurrent(settings.departments, expense?.department)} /></select></Field>
      </div>
      <Field label="Description" optional><textarea rows={2} maxLength={4000} value={values.description} onChange={on('description')} className={FIELD} /></Field>
      <FileList files={expense?.files.filter(({ id }) => !removed.includes(id))} onRemove={({ id }) => setRemoved((prev) => [...prev, id])} />
      <FilePicker files={files} onChange={setFiles} label="Add receipts" />
      {!isReturned && <CheckField label="Only save it as a draft" hint="Nobody else sees a draft." checked={isDraft} onChange={setIsDraft} />}
    </FormDialog>
  );
};

/** Writes down that the money was paid. TeamSinc itself pays nothing. */
export const PayDialog = ({ expenses, onSaved, onClose }) => {
  const [values, on] = useValues({ paidOn: today(), note: '' });
  const people = [...new Set(expenses.map(({ person }) => person?.full_name || 'a former member'))];
  const sums = sumExpenses(expenses).map(([currency, sum]) => showMoney(sum, currency)).join(' + ');
  return (
    <FormDialog title="Mark as paid back" submitLabel={expenses.length === 1 ? 'Mark as paid back' : `Mark ${expenses.length} expenses`} failure="This could not be saved." onSubmit={async () => { await expensesApi.markReimbursed({ ids: expenses.map(({ id }) => id), ...values }); onSaved(); }} onClose={onClose}>
      <p className="text-sm leading-relaxed text-neutral-200">{sums} to {people.join(', ')}.</p>
      <p className="text-xs leading-relaxed text-neutral-400">TeamSinc does not move money. Pay it with your bank first, then write it down here. The person is told.</p>
      <Field label="Paid on"><input type="date" required max={today()} value={values.paidOn} onChange={on('paidOn')} className={FIELD} /></Field>
      <Field label="Reference of the payment" optional><input data-autofocus maxLength={200} value={values.note} onChange={on('note')} className={FIELD} /></Field>
    </FormDialog>
  );
};

export const UnpaidDialog = ({ expense, onSaved, onClose }) => {
  const [values, on] = useValues({ reason: '' });
  return (
    <FormDialog title="The money was not paid after all" submitLabel="Put it back on the list" failure="This could not be saved." onSubmit={async () => onSaved(await expensesApi.undoReimbursement(expense.id, values.reason))} onClose={onClose}>
      <Field label="What happened?"><textarea data-autofocus required rows={3} maxLength={500} value={values.reason} onChange={on('reason')} className={FIELD} /></Field>
      <p className="text-xs text-neutral-400">{expense.person?.full_name || 'The person'} is told.</p>
    </FormDialog>
  );
};

export const CategoryDialog = ({ category, onSaved, onClose }) => {
  const [values, on, put] = useValues({ name: '', description: '', needsReceipt: false, aboveLimit: 'FOUNDER', isActive: true, ...category, maxAmount: category?.maxAmount ?? '', currency: category?.currency || 'INR' });
  return (
    <FormDialog title={category ? 'Change the category' : 'New category'} submitLabel="Save" failure="The category could not be saved." onSubmit={async () => { await expensesApi.saveCategory(category?.id, values); await onSaved(); }} onClose={onClose}>
      <Field label="Name"><input data-autofocus required minLength={2} maxLength={80} value={values.name} onChange={on('name')} className={FIELD} /></Field>
      <Field label="What belongs here" optional><input maxLength={500} value={values.description} onChange={on('description')} className={FIELD} /></Field>
      <CheckField label="A receipt is needed" checked={values.needsReceipt} onChange={(value) => put('needsReceipt', value)} />
      <Money label="Limit for one expense" amount={values.maxAmount} currency={values.currency} onAmount={on('maxAmount')} onCurrency={on('currency')} />
      {values.maxAmount !== '' && <Field label="Above the limit"><select value={values.aboveLimit} onChange={on('aboveLimit')} className={FIELD}>{Object.entries(ABOVE_LIMIT).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>}
      <CheckField label="Can be used" checked={values.isActive} onChange={(value) => put('isActive', value)} />
    </FormDialog>
  );
};

export const BudgetDialog = ({ budget, projects, onSaved, onClose }) => {
  const [values, on] = useValues({ projectId: budget?.projectId || '', amount: budget?.amount ?? '', currency: budget?.currency || 'INR' });
  return (
    <FormDialog title={budget ? `Budget of ${budget.projectName}` : 'Set a budget'} submitLabel="Save" failure="The budget could not be saved." onSubmit={async () => { await expensesApi.saveBudget(values.projectId, values); await onSaved(); }} onClose={onClose}>
      {!budget && <Field label="Project"><select data-autofocus required value={values.projectId} onChange={on('projectId')} className={FIELD}><option value="">Choose a project</option><Options rows={projects} /></select></Field>}
      <Money label="Budget" required amount={values.amount} currency={values.currency} onAmount={on('amount')} onCurrency={on('currency')} />
      <p className="text-xs leading-relaxed text-neutral-400">The budget is shown next to the expenses of the project. It does not stop anybody.</p>
    </FormDialog>
  );
};
