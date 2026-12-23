import React, { useState } from 'react';
import { BarChart2 } from 'lucide-react';
import { collaborationApi } from '../../api/collaborationApi';
import { showError } from '../../utils/notices';
import ConfirmModal from '../common/ConfirmModal';
import { CardFrame } from './CardFrame';
import { useLiveCard } from './useLiveCard';

const REFRESH_MS = 15_000;

const PollCard = ({ poll: copy }) => {
  const [isOpen, setIsOpen] = useState(!copy.is_closed);
  const [poll, setPoll] = useLiveCard(copy, async (id) => {
    const current = await collaborationApi.getPoll(id);
    setIsOpen(!current.is_closed);
    return current;
  }, isOpen ? REFRESH_MS : 0);
  const [choice, setChoice] = useState(null); // null until the person picks something else than their vote
  const [saving, setSaving] = useState(false);
  const [isClosing, setIsClosing] = useState(false);

  const options = poll.options || [];
  const voted = options.filter((option) => option.hasVoted).map((option) => option.id);
  const selected = choice ?? voted;
  const canVote = isOpen && (!voted.length || poll.allow_vote_change);

  const pick = (id) => {
    if (!poll.is_multiple_choice) setChoice([id]);
    else setChoice(selected.includes(id) ? selected.filter((other) => other !== id) : [...selected, id]);
  };
  const save = async (request, failure) => {
    setSaving(true);
    try {
      const saved = await request();
      setPoll(saved);
      setIsOpen(!saved.is_closed);
      setChoice(null);
    } catch (error) {
      showError(error, failure);
    } finally {
      setSaving(false);
      setIsClosing(false);
    }
  };

  return (
    <CardFrame
      icon={BarChart2}
      kind={[poll.is_anonymous ? 'Anonymous poll' : 'Poll', poll.is_multiple_choice && 'several answers possible', !isOpen && 'closed'].filter(Boolean).join(', ')}
      title={poll.question}
      createdAt={poll.created_at}
    >
      {poll.description && <p className="whitespace-pre-wrap break-words text-neutral-400">{poll.description}</p>}
      <fieldset disabled={!canVote || saving} className="space-y-2">
        <legend className="sr-only">{poll.question}</legend>
        {options.map((option) => (
          <label key={option.id} title={option.voters?.map((voter) => voter.name).join(', ')} className={`relative block overflow-hidden rounded-xl border border-neutral-800 has-[:checked]:border-white has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-white ${canVote ? 'cursor-pointer hover:border-neutral-600' : ''}`}>
            <span aria-hidden="true" className="absolute inset-y-0 left-0 bg-neutral-800 transition-[width]" style={{ width: `${option.percentage || 0}%` }} />
            <span className="relative flex items-center gap-2.5 p-2.5">
              <input type={poll.is_multiple_choice ? 'checkbox' : 'radio'} name={`poll-${poll.id}`} checked={selected.includes(option.id)} onChange={() => pick(option.id)} className="h-4 w-4 shrink-0 accent-white" />
              <span className="min-w-0 flex-1 break-words">{option.text}</span>
              <span className="shrink-0 text-[11px] text-neutral-300">{option.voteCount || 0} ({option.percentage || 0}%)</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-neutral-400">{poll.totalVotersCount || 0} {poll.totalVotersCount === 1 ? 'person' : 'people'} voted</span>
        <div className="flex gap-2">
          {isOpen && poll.canClose && <button type="button" disabled={saving} onClick={() => setIsClosing(true)} className="rounded-lg border border-neutral-700 px-3 py-1.5 font-semibold text-neutral-300 transition hover:bg-neutral-900 hover:text-white">Close poll</button>}
          {canVote && choice && (
            <button type="button" disabled={saving || !choice.length} onClick={() => save(() => collaborationApi.votePoll(poll.id, choice), 'Your vote could not be saved.')} className="rounded-lg bg-white px-3 py-1.5 font-bold text-black transition hover:bg-neutral-200 disabled:opacity-50">
              {voted.length ? 'Change vote' : 'Vote'}
            </button>
          )}
        </div>
      </div>
      <ConfirmModal isOpen={isClosing} title="Close this poll?" message="Nobody can vote any more." confirmText="Close poll" loading={saving} onCancel={() => setIsClosing(false)} onConfirm={() => save(() => collaborationApi.closePoll(poll.id), 'The poll could not be closed.')} />
    </CardFrame>
  );
};

export default PollCard;
