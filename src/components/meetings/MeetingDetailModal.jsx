import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, Pencil, Trash2, Video, X } from 'lucide-react';
import { meetingsApi } from '../../api/meetingsApi';
import { useDialog } from '../../hooks/useDialog';
import { formatMeetingTime, getAudienceLabel, getMeetingTypeLabel } from '../../utils/meetings';
import { showError } from '../../utils/notices';
import { ROLE_LABELS } from '../../utils/roles';
import Avatar from '../common/Avatar';
import ConfirmModal from '../common/ConfirmModal';
import { FIELD } from '../common/FormDialog';
import { Link } from 'react-router-dom';
import PersonLink from '../common/PersonLink';
import { LiveCountdown } from './LiveCountdown';
import { MeetingAttendance } from './MeetingAttendance';
import { MeetingFormModal } from './MeetingFormModal';

const ANSWERS = [{ value: 'ACCEPTED', label: 'Going' }, { value: 'TENTATIVE', label: 'Maybe' }, { value: 'DECLINED', label: "Can't go" }];
const TABS = [{ id: 'details', label: 'Details' }, { id: 'attendance', label: 'Attendance' }];
const QUIET = 'inline-flex items-center gap-1.5 rounded-xl border border-neutral-700 px-3 py-2 text-xs font-semibold text-neutral-300 transition hover:bg-neutral-900 hover:text-white disabled:opacity-50';

const TextSection = ({ label, text }) => (text ? (
  <section>
    <h3 className="text-xs font-semibold text-neutral-400">{label}</h3>
    <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-neutral-200">{text}</p>
  </section>
) : null);

/** One meeting. `onChanged` runs after it was changed, cancelled or deleted. */
const MeetingDetailModal = ({ meeting: opened, initialTab = 'details', departments, canManage, onClose, onChanged }) => {
  const [meeting, setMeeting] = useState(opened);
  const [tab, setTab] = useState(initialTab);
  const [step, setStep] = useState(null); // 'edit' | 'cancel' | 'delete'
  const [reason, setReason] = useState('');
  const [isCopied, setIsCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  const dialogRef = useDialog(step !== 'edit' && step !== 'delete', onClose);
  const isOver = meeting.status !== 'SCHEDULED' || new Date(meeting.endTime) <= new Date();

  const run = async (request, failure) => {
    setSaving(true);
    try {
      await request();
    } catch (error) {
      showError(error, failure);
    } finally {
      setSaving(false);
    }
  };
  const answer = (status) => run(async () => setMeeting(await meetingsApi.respondToInvitation(meeting.id, status)), 'Your answer could not be saved.');
  const cancel = () => run(async () => {
    await meetingsApi.cancelMeeting(meeting.id, reason);
    onChanged();
  }, 'The meeting could not be cancelled.');
  const remove = () => run(async () => {
    await meetingsApi.deleteMeeting(meeting.id);
    onChanged();
  }, 'The meeting could not be deleted.');
  const copyLink = () => run(async () => {
    await navigator.clipboard.writeText(meeting.meetingLink);
    setIsCopied(true);
  }, 'The link could not be copied.');

  return createPortal(
    <>
      <div className="fixed inset-0 z-50 flex items-end justify-center bg-always-black/80 animate-fadeIn sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="meeting-title" tabIndex={-1} className="flex max-h-[92vh] w-full max-w-2xl flex-col rounded-t-3xl border border-neutral-800 bg-neutral-950 outline-none sm:rounded-3xl">
          <header className="flex shrink-0 items-start justify-between gap-3 border-b border-neutral-800 px-5 py-4">
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-400">
                {getMeetingTypeLabel(meeting.meetingType)}
                <LiveCountdown startTime={meeting.startTime} endTime={meeting.endTime} status={meeting.status} />
              </div>
              <h2 id="meeting-title" className="break-words text-xl font-bold text-white">{meeting.title}</h2>
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-neutral-400 transition hover:bg-neutral-900 hover:text-white"><X className="h-5 w-5" /></button>
          </header>

          {canManage && (
            <div role="tablist" className="flex shrink-0 gap-2 border-b border-neutral-800 px-5">
              {TABS.map(({ id, label }) => (
                <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`border-b-2 px-2 py-3 text-xs font-semibold transition ${tab === id ? 'border-white text-white' : 'border-transparent text-neutral-400 hover:text-white'}`}>{label}</button>
              ))}
            </div>
          )}

          <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
            {tab === 'attendance' ? <MeetingAttendance meetingId={meeting.id} /> : (
              <>
                {meeting.status === 'CANCELLED' && (
                  <p className="rounded-xl border border-red-900 bg-red-950/40 p-3 text-sm text-red-200">This meeting was cancelled.{meeting.cancellationReason && ` Reason: ${meeting.cancellationReason}`}</p>
                )}
                <div>
                  <p className="text-sm font-semibold text-white">{new Date(meeting.startTime).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</p>
                  <p className="text-sm text-neutral-300">{formatMeetingTime(meeting)}</p>
                  <p className="mt-1 text-xs text-neutral-400">For: {getAudienceLabel(meeting.visibility)}</p>
                </div>
                {meeting.meetingLink && !isOver && (
                  <div className="flex flex-wrap gap-2">
                    <a href={meeting.meetingLink} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-2 text-sm font-bold text-black transition hover:bg-neutral-200"><Video className="h-4 w-4" /> Join</a>
                    <button type="button" onClick={copyLink} className={QUIET}>{isCopied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {isCopied ? 'Copied' : 'Copy link'}</button>
                  </div>
                )}
                <Link to={`/meetings/${meeting.id}`} onClick={onClose} className={`${QUIET} inline-flex w-fit items-center`}>Agenda, notes and tasks</Link>
                <TextSection label="Agenda" text={meeting.agenda} />
                <TextSection label="Notes" text={meeting.description} />

                {meeting.creator?.id && (
                  <PersonLink person={meeting.creator} className="flex items-center gap-3">
                    <Avatar src={meeting.creator.avatar_url} name={meeting.creator.full_name} size="sm" rounded="rounded-full" />
                    <span>
                      <span className="block text-sm font-semibold text-white">{meeting.creator.full_name}</span>
                      <span className="block text-xs text-neutral-400">Organizer, {ROLE_LABELS[meeting.creator.role]}</span>
                    </span>
                  </PersonLink>
                )}
                {!isOver && (
                  <div role="group" aria-label="Will you be there?" className="flex flex-wrap items-center gap-2">
                    <span className="mr-1 text-xs text-neutral-400">Will you be there?</span>
                    {ANSWERS.map(({ value, label }) => (
                      <button key={value} type="button" disabled={saving} aria-pressed={meeting.myResponse === value} onClick={() => answer(value)} className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${meeting.myResponse === value ? 'border-white bg-white text-black' : 'border-neutral-700 text-neutral-300 hover:text-white'}`}>{label}</button>
                    ))}
                  </div>
                )}
                {meeting.responses && <p className="text-xs text-neutral-400">Answers: {ANSWERS.map(({ value, label }) => `${label} ${meeting.responses[value] || 0}`).join(', ')}</p>}

                {step === 'cancel' && (
                  <form onSubmit={(e) => { e.preventDefault(); cancel(); }} className="space-y-3 rounded-2xl border border-neutral-800 bg-neutral-900/60 p-4">
                    <label className="block space-y-1.5 text-xs font-semibold text-neutral-300">
                      <span>Why is it cancelled? <span className="font-normal text-neutral-500">(optional)</span></span>
                      <input autoFocus maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} className={FIELD} />
                    </label>
                    <p className="text-xs text-neutral-400">Everyone this meeting is for gets a notification.</p>
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setStep(null)} className={QUIET}>Keep it</button>
                      <button type="submit" disabled={saving} className="rounded-xl bg-red-600 px-3 py-2 text-xs font-bold text-always-white transition hover:bg-red-500 disabled:opacity-50">Cancel the meeting</button>
                    </div>
                  </form>
                )}
              </>
            )}
          </div>

          {canManage && tab === 'details' && step !== 'cancel' && (
            <footer className="flex shrink-0 flex-wrap gap-2 border-t border-neutral-800 px-5 py-4">
              {!isOver && <button type="button" onClick={() => setStep('edit')} className={QUIET}><Pencil className="h-3.5 w-3.5" /> Change</button>}
              {!isOver && <button type="button" onClick={() => setStep('cancel')} className={QUIET}>Cancel the meeting</button>}
              <button type="button" onClick={() => setStep('delete')} className={`${QUIET} ml-auto`}><Trash2 className="h-3.5 w-3.5" /> Delete</button>
            </footer>
          )}
        </div>
      </div>
      <ConfirmModal isOpen={step === 'delete'} title="Delete this meeting?" message="Its answers, attendance and attendance photos are deleted for good." loading={saving} onConfirm={remove} onCancel={() => setStep(null)} />
      {step === 'edit' && <MeetingFormModal meeting={meeting} departments={departments} onClose={() => setStep(null)} onSaved={onChanged} />}
    </>,
    document.body
  );
};

export default MeetingDetailModal;
