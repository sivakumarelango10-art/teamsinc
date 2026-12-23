import React from 'react';
import { Loader2 } from 'lucide-react';

const TITLES = { CREATE_TASK: 'Create a task', CREATE_BUG: 'Send a bug report', UPDATE_TASK_STATUS: 'Change the status of a task', RESOLVE_ISSUE: 'Mark a problem as solved' };
const STATUS = {
  PENDING: ['Needs your confirmation', 'text-amber-300'], RUNNING: ['Working', 'text-neutral-300'],
  DONE: ['Done', 'text-emerald-300'], CANCELLED: ['Cancelled', 'text-neutral-400']
};
const DETAILS = [['assigneeName', 'Person'], ['departmentName', 'Department'], ['priority', 'Priority'], ['deadline', 'Deadline'], ['change', 'Status'], ['category', 'Where']];

/** What the Copilot prepared. Nothing happens before "Confirm". */
const ActionConfirmationCard = ({ action, onConfirm, onCancel }) => {
  const { type, preview, status, error } = action;
  const [label, colour] = STATUS[status];
  return (
    <section aria-label={TITLES[type]} className="mt-3 rounded-xl border border-neutral-700 bg-neutral-950 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-bold text-white">{TITLES[type]}</h3>
        <span role="status" className={`flex items-center gap-1.5 text-[11px] font-semibold ${colour}`}>
          {status === 'RUNNING' && <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />}{label}
        </span>
      </div>
      <p className="mt-2 break-words text-xs font-semibold text-neutral-100">{preview.title}</p>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
        {DETAILS.filter(([key]) => preview[key]).map(([key, name]) => (
          <React.Fragment key={key}><dt className="text-neutral-400">{name}</dt><dd className="min-w-0 break-words text-neutral-200">{preview[key]}</dd></React.Fragment>
        ))}
      </dl>
      {error && <p role="alert" className="mt-2 text-[11px] text-red-300">{error}</p>}
      {status === 'PENDING' && (
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className="rounded-lg border border-neutral-700 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-neutral-900">Cancel</button>
          <button type="button" onClick={onConfirm} className="rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-black transition hover:bg-neutral-200">Confirm</button>
        </div>
      )}
    </section>
  );
};

export default ActionConfirmationCard;
