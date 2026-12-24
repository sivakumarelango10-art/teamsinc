import React, { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { tasksApi } from '../../api/tasksApi';
import { showError } from '../../utils/notices';
import TaskDetailsModal from '../tasks/TaskDetailsModal';

const STATUS = { waiting: ['Needs your confirmation', 'text-amber-300'], done: ['Done', 'text-emerald-300'], cancelled: ['Cancelled', 'text-neutral-400'] };
const LINK = 'rounded-lg border border-neutral-700 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-neutral-900 disabled:opacity-50';

/** What the Copilot did, or wants to do. The server decides the status; nothing is drawn as done before it says so. */
const ActionCard = ({ action, onDecide }) => {
  const [task, setTask] = useState(null);
  const [isOpening, setIsOpening] = useState(false);
  const { title, status, card, error, isBusy } = action;
  const [label, colour] = STATUS[status];
  const isWaiting = status === 'waiting';

  const openTask = async () => {
    setIsOpening(true);
    try {
      setTask(await tasksApi.getTaskById(card.link.id));
    } catch (err) {
      showError(err, 'This task can no longer be opened.');
    } finally {
      setIsOpening(false);
    }
  };

  return (
    <section aria-label={title} className="mt-3 rounded-xl border border-neutral-700 bg-neutral-950 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-bold text-white">{title}</h3>
        <span role="status" className={`flex items-center gap-1.5 text-[11px] font-semibold ${isBusy ? 'text-neutral-300' : colour}`}>
          {isBusy && <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />}{isBusy ? 'Working' : label}
        </span>
      </div>
      <p className="mt-2 break-words text-xs font-semibold text-neutral-100">{card.title}</p>
      {card.text && <p className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-neutral-900 px-3 py-2 text-xs text-neutral-200">{card.text}</p>}
      {card.details?.length > 0 && (
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
          {card.details.map(([name, value]) => <React.Fragment key={name}><dt className="text-neutral-400">{name}</dt><dd className="min-w-0 break-words text-neutral-200">{value}</dd></React.Fragment>)}
        </dl>
      )}
      {isWaiting && card.reason && <p className="mt-2 text-[11px] text-amber-300">{card.reason}</p>}
      {error && <p role="alert" className="mt-2 text-[11px] text-red-300">{error}</p>}
      {isWaiting && (
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" onClick={() => onDecide(action.id, false)} disabled={isBusy} className={LINK}>Cancel</button>
          <button type="button" onClick={() => onDecide(action.id, true)} disabled={isBusy} className="rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-black transition hover:bg-neutral-200 disabled:opacity-50">Confirm</button>
        </div>
      )}
      {status === 'done' && card.link && (
        <div className="mt-3 flex justify-end">
          {card.link.kind === 'task' ? <button type="button" onClick={openTask} disabled={isOpening} className={LINK}>Open task</button> : /^https:\/\//.test(card.link.to) ? <a href={card.link.to} target="_blank" rel="noopener noreferrer" className={LINK}>{card.link.label}</a> : <Link to={card.link.to} className={LINK}>{card.link.label}</Link>}
        </div>
      )}
      {task && <TaskDetailsModal task={task} onClose={() => setTask(null)} />}
    </section>
  );
};

export default ActionCard;
