import React, { useCallback, useState } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { expensesApi } from '../../api/expensesApi';
import { requestsApi } from '../../api/requestsApi';
import { useLoaded } from '../../hooks/useLoaded';
import { showMoney } from '../../utils/clients';
import { describeAboveLimit } from '../../utils/expenses';
import { CategoryDialog as StepsDialog } from '../requests/RequestForms';
import { APPROVER_KINDS } from '../requests/requestText';
import { ActionButton, Chip, Loaded, Panel, QUIET } from '../workspace/ui';
import { BudgetDialog, CategoryDialog } from './ExpenseForms';
import { BudgetLine } from './ExpenseView';

const ICON = 'rounded-lg p-2 text-neutral-400 transition hover:bg-neutral-900 hover:text-white';
const APPROVERS = Object.fromEntries(APPROVER_KINDS);

/** What the Founder and Admins decide: who approves, which categories exist, and what projects may cost. */
export const ExpenseRules = ({ settings, isFounder, reload }) => {
  const [dialog, setDialog] = useState(null);
  const close = () => setDialog(null);
  const approval = useLoaded(requestsApi.getOverview, { failure: 'The approval steps could not be loaded.' });
  const loadBudgets = useCallback(() => expensesApi.getBudgets(), []);
  const budgets = useLoaded(loadBudgets, { failure: 'The budgets could not be loaded.' });
  const { categories = [], approvers = [] } = approval.data || {};
  const kind = categories.find((category) => category.kind === 'EXPENSE');
  const projects = settings.scopes.filter(({ key }) => key.startsWith('project:')).map(({ key, name }) => ({ id: key.slice(8), name }));
  return (
    <div className="space-y-5">
      <Loaded {...approval} isEmpty={!kind} empty={null}>
        {kind && <Panel title="Who approves" actions={<button type="button" className={QUIET} onClick={() => setDialog({ type: 'steps' })}><Pencil className="h-3.5 w-3.5" /> Change</button>}>
          <ol className="flex flex-wrap gap-x-6 gap-y-2 px-4 py-3.5 text-xs text-neutral-200">{kind.stages.map((stage, index) => <li key={index}><span className="mr-1.5 tabular-nums text-neutral-400">{index + 1}.</span>{stage.approver === 'PERSON' ? approvers.find(({ id }) => id === stage.personId)?.full_name || 'One person' : APPROVERS[stage.approver]}</li>)}</ol>
          <p className="border-t border-neutral-800 px-4 py-3 text-xs leading-relaxed text-neutral-400">Without a department manager the Founder and Admins decide. Nobody decides about their own expenses{kind.allowSelfApproval ? ', except where the Founder allowed it' : ''}. Managers of departments are set in Departments.</p>
        </Panel>}
      </Loaded>

      <Panel title="Categories" actions={<button type="button" className={QUIET} onClick={() => setDialog({ type: 'category' })}><Plus className="h-3.5 w-3.5" /> Category</button>}>
        <ul className="divide-y divide-neutral-800">
          {settings.categories.map((category) => (
            <li key={category.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
              <div className="min-w-0 flex-1 basis-44"><p className="text-sm font-semibold text-white">{category.name}</p><p className="text-xs text-neutral-400">{[category.description, category.needsReceipt && 'Receipt needed', category.maxAmount ? `Limit ${showMoney(category.maxAmount, category.currency)}, above it: ${describeAboveLimit(category.aboveLimit)}` : 'No limit'].filter(Boolean).join('. ')}</p></div>
              {!category.isActive && <Chip>Off</Chip>}
              <div className="flex">
                <button type="button" className={ICON} onClick={() => setDialog({ type: 'category', category })} aria-label={`Change ${category.name}`}><Pencil className="h-3.5 w-3.5" /></button>
                <ActionButton className={ICON} failure="The category could not be deleted." aria-label={`Delete ${category.name}`} onAction={async () => { await expensesApi.removeCategory(category.id); await reload(); }}><Trash2 className="h-3.5 w-3.5" /></ActionButton>
              </div>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel title="Budgets of projects" actions={<button type="button" className={QUIET} disabled={!projects.length} onClick={() => setDialog({ type: 'budget' })}><Plus className="h-3.5 w-3.5" /> Budget</button>}>
        <Loaded {...budgets} isEmpty={!budgets.data?.length} empty={<p className="px-4 py-3.5 text-xs leading-relaxed text-neutral-400">No project has a budget. With one, the owner of the project and everybody who decides see how much is left.</p>}>
          <ul className="divide-y divide-neutral-800">
            {budgets.data?.map((budget) => (
              <li key={`${budget.projectId}${budget.currency}`} className="flex items-center gap-3 px-4 py-3.5">
                <div className="min-w-0 flex-1"><p className="mb-1.5 truncate text-sm font-semibold text-white">{budget.projectName}</p><BudgetLine budget={budget} /></div>
                <div className="flex">
                  <button type="button" className={ICON} onClick={() => setDialog({ type: 'budget', budget })} aria-label={`Change the budget of ${budget.projectName}`}><Pencil className="h-3.5 w-3.5" /></button>
                  <ActionButton className={ICON} failure="The budget could not be removed." aria-label={`Remove the budget of ${budget.projectName}`} onAction={async () => { await expensesApi.saveBudget(budget.projectId, { currency: budget.currency, amount: '' }); await budgets.reload(); }}><Trash2 className="h-3.5 w-3.5" /></ActionButton>
                </div>
              </li>
            ))}
          </ul>
        </Loaded>
      </Panel>
      {dialog?.type === 'steps' && <StepsDialog category={kind} people={approvers} isFounder={isFounder} onSaved={approval.reload} onClose={close} />}
      {dialog?.type === 'category' && <CategoryDialog category={dialog.category} onSaved={reload} onClose={close} />}
      {dialog?.type === 'budget' && <BudgetDialog budget={dialog.budget} projects={projects} onSaved={budgets.reload} onClose={close} />}
    </div>
  );
};
