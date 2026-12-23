import React, { useState } from 'react';
import { ArrowRight, ArrowRightLeft } from 'lucide-react';
import { collaborationApi } from '../../api/collaborationApi';
import { useAuth } from '../../hooks/useAuth';
import { showError } from '../../utils/notices';
import Avatar from '../common/Avatar';
import PersonLink from '../common/PersonLink';
import { FIELD } from '../common/FormDialog';
import { CardFrame, CardText } from './CardFrame';
import { useLiveCard } from './useLiveCard';

const STATUS_LABELS = { PENDING: 'waiting for an answer', ACCEPTED: 'accepted', REJECTED: 'declined', CANCELLED: 'cancelled' };
const BUTTON = 'rounded-lg px-3 py-1.5 font-semibold transition disabled:opacity-50';
const QUIET = `${BUTTON} border border-neutral-700 text-neutral-300 hover:bg-neutral-900 hover:text-white`;
const MAIN = `${BUTTON} bg-white text-black hover:bg-neutral-200`;

const Party = ({ person }) => (
  <PersonLink person={person} className="flex min-w-0 items-center gap-2 font-semibold text-white">
    <Avatar src={person?.avatar_url} name={person?.full_name} size="xs" rounded="rounded-full" />
    <span className="truncate">{person?.full_name}</span>
  </PersonLink>
);

const TaskTransferCard = ({ transfer: copy, onOpenTask, onChanged }) => {
  const { profile, isFounder, isAdmin } = useAuth();
  const [transfer, setTransfer] = useLiveCard(copy, collaborationApi.getTransfer);
  const [saving, setSaving] = useState(false);
  const [isDeclining, setIsDeclining] = useState(false);
  const [reason, setReason] = useState('');

  const isPending = transfer.status === 'PENDING';
  const canAnswer = isPending && transfer.to_user_id === profile.id;
  const canCancel = isPending && !canAnswer && (transfer.from_user_id === profile.id || isFounder || isAdmin);

  const answer = async (request) => {
    setSaving(true);
    try {
      setTransfer(await request());
      setIsDeclining(false);
      onChanged?.();
    } catch (error) {
      showError(error, 'Your answer could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <CardFrame icon={ArrowRightLeft} kind={`Task handover, ${STATUS_LABELS[transfer.status]}`} title={transfer.task?.title || 'Task'} createdAt={transfer.created_at} onOpenTask={onOpenTask && (() => onOpenTask(transfer.task_id))}>
      <div className="flex items-center gap-2"><Party person={transfer.from_user} /><ArrowRight aria-label="hands over to" className="h-4 w-4 shrink-0 text-neutral-500" /><Party person={transfer.to_user} /></div>
      <CardText label="Why" text={transfer.reason} />
      <CardText label="Done so far" text={transfer.work_completed} />
      <CardText label="Still to do" text={transfer.remaining_work} />
      <CardText label="Good to know" text={transfer.blockers} />
      <CardText label="Declined because" text={transfer.rejection_reason} tone="text-red-300" />

      {canAnswer && !isDeclining && (
        <div className="flex justify-end gap-2">
          <button type="button" disabled={saving} onClick={() => setIsDeclining(true)} className={QUIET}>Decline</button>
          <button type="button" disabled={saving} onClick={() => answer(() => collaborationApi.acceptTransfer(transfer.id))} className={MAIN}>Take over the task</button>
        </div>
      )}
      {canAnswer && isDeclining && (
        <form onSubmit={(e) => { e.preventDefault(); answer(() => collaborationApi.rejectTransfer(transfer.id, reason)); }} className="space-y-2">
          <textarea autoFocus required rows={2} maxLength={4000} aria-label="Why can you not take it over?" placeholder="Why can you not take it over?" value={reason} onChange={(e) => setReason(e.target.value)} className={`${FIELD} resize-none`} />
          <div className="flex justify-end gap-2">
            <button type="button" disabled={saving} onClick={() => setIsDeclining(false)} className={QUIET}>Back</button>
            <button type="submit" disabled={saving || !reason.trim()} className={MAIN}>Decline</button>
          </div>
        </form>
      )}
      {canCancel && <div className="flex justify-end"><button type="button" disabled={saving} onClick={() => answer(() => collaborationApi.cancelTransfer(transfer.id))} className={QUIET}>Cancel the request</button></div>}
    </CardFrame>
  );
};

export default TaskTransferCard;
