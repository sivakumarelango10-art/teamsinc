import React, { useCallback, useState } from 'react';
import { Check, CornerUpRight, MessageSquareWarning, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { requestsApi } from '../../api/requestsApi';
import { useLoaded } from '../../hooks/useLoaded';
import { showNotice } from '../../utils/notices';
import { FIELD, Field, FormDialog } from '../common/FormDialog';
import { ActionButton, Ago, Chip, DANGER, Facts, FileList, FilePicker, Heading, History, Person, PRIMARY, PriorityChip, QUIET, RecordDialog, showTime } from '../workspace/ui';
import { approverName, REQUEST_STATUS, STAGE_STATUS } from './requestText';

const HISTORY = {
  'request.created': () => 'made the request',
  'request.approved': ({ detail }) => `approved step ${detail.step} of ${detail.steps}${detail.note ? `: ${detail.note}` : ''}`,
  'request.rejected': ({ detail }) => `rejected it: ${detail.note}`,
  'request.changes_requested': ({ detail }) => `asked for changes: ${detail.note}`,
  'request.forwarded': ({ detail }) => `forwarded it to ${detail.to}${detail.note ? `: ${detail.note}` : ''}`,
  'request.resubmitted': () => 'sent it again',
  'request.cancelled': () => 'cancelled it'
};
const SUBJECT_PAGES = {
  LEAVE: () => ['/leave?view=calendar', 'See who is away'], TIMESHEET: (id) => [`/time?sheet=${id}`, 'Open the timesheet'],
  EXPENSE: (id) => [`/expenses?expense=${id}`, 'Open the expense with its receipts'],
  DOCUMENT: (id) => [`/knowledge?article=${id}`, 'Open the article'], WORKFLOW: (id) => [`/automation?run=${id}`, 'Open the automation']
};

const NoteDialog = ({ title, label, submitLabel, required, onSave, onClose, children }) => {
  const [note, setNote] = useState('');
  return (
    <FormDialog title={title} submitLabel={submitLabel} failure="The decision could not be saved." canSubmit={!required || Boolean(note.trim())} onSubmit={() => onSave(note)} onClose={onClose}>
      {children}
      <Field label={label} optional={!required}><textarea data-autofocus rows={4} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} className={FIELD} /></Field>
    </FormDialog>
  );
};

const ForwardDialog = ({ request, approvers, onSave, onClose }) => {
  const [personId, setPersonId] = useState('');
  return (
    <NoteDialog title="Forward to somebody else" label="Note" submitLabel="Forward request" onSave={(note) => onSave(personId, note)} onClose={onClose}>
      <Field label="Who decides instead">
        <select required value={personId} onChange={(e) => setPersonId(e.target.value)} className={FIELD}>
          <option value="">Choose a person</option>
          {approvers.filter(({ id }) => id !== request.requester.id && id !== request.approver?.id).map(({ id, full_name: name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </Field>
    </NoteDialog>
  );
};

const ResubmitDialog = ({ request, onSave, onClose }) => {
  const [description, setDescription] = useState(request.description);
  const [files, setFiles] = useState([]);
  return (
    <FormDialog title="Send it again" submitLabel="Send again" failure="The request could not be sent." onSubmit={() => onSave({ description, files })} onClose={onClose}>
      <Field label="Description"><textarea data-autofocus rows={6} maxLength={8000} value={description} onChange={(e) => setDescription(e.target.value)} className={FIELD} /></Field>
      <FilePicker files={files} onChange={setFiles} />
    </FormDialog>
  );
};

/** One request with everything that happened to it, and the buttons this person may use. */
export const RequestDialog = ({ id, approvers = [], onChanged, onClose }) => {
  const load = useCallback(() => requestsApi.getRequest(id), [id]);
  const { data: request, error, reload } = useLoaded(load, { tables: ['requests', 'request_comments'], failure: 'The request could not be opened.' });
  const [asking, setAsking] = useState(null); // 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES' | 'forward' | 'resubmit'
  const [comment, setComment] = useState('');

  const after = async (change, notice) => {
    const result = await change;
    showNotice(notice);
    onChanged?.();
    // Someone who forwarded a request may not see it any more.
    if (result) await reload();
    else onClose();
  };
  if (!request) return <RecordDialog title={error ? 'Request' : 'Loading the request'} onClose={onClose}>{error && <p role="alert" className="text-xs text-red-300">{error}</p>}</RecordDialog>;

  const status = REQUEST_STATUS[request.status];
  const [page, pageLabel] = SUBJECT_PAGES[request.category.kind]?.(request.subjectId) || [];
  const canCancel = request.isMine && ['PENDING', 'CHANGES_REQUESTED'].includes(request.status);

  return (
    <>
      <RecordDialog
        title={request.title}
        subtitle={<span className="flex flex-wrap items-center gap-2"><span className="font-mono">{request.reference}</span><Chip tone={status.tone}>{status.label}</Chip>{request.isOverdue && <Chip tone="bad">Overdue</Chip>}<PriorityChip value={request.priority} /></span>}
        onClose={onClose}
        footer={(request.canDecide || canCancel || (request.isMine && request.status === 'CHANGES_REQUESTED')) && (
          <>
            {canCancel && <ActionButton className={DANGER} failure="The request could not be cancelled." onAction={() => after(requestsApi.cancel(id), 'The request is cancelled.')}>Cancel request</ActionButton>}
            {request.isMine && request.status === 'CHANGES_REQUESTED' && <button type="button" className={PRIMARY} onClick={() => setAsking('resubmit')}>Correct and send again</button>}
            {request.canDecide && (
              <>
                <button type="button" className={QUIET} onClick={() => setAsking('forward')}><CornerUpRight className="h-3.5 w-3.5" /> Forward</button>
                <button type="button" className={QUIET} onClick={() => setAsking('REQUEST_CHANGES')}><MessageSquareWarning className="h-3.5 w-3.5" /> Ask for changes</button>
                <button type="button" className={DANGER} onClick={() => setAsking('REJECT')}><X className="h-3.5 w-3.5" /> Reject</button>
                <button type="button" className={PRIMARY} onClick={() => setAsking('APPROVE')}><Check className="h-3.5 w-3.5" /> Approve</button>
              </>
            )}
          </>
        )}
      >
        {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
        {request.description && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-neutral-200">{request.description}</p>}
        <Facts items={[
          ['Kind', request.category.name], ['Requested by', <Person key="p" person={request.requester} />], ['Project', request.project?.name], ['Department', request.department?.name],
          ['Sent', showTime(request.submittedAt)], ['Decision by', showTime(request.dueAt)], ['Decided', request.decidedAt && showTime(request.decidedAt)]
        ]} />
        {page && <Link to={page} onClick={onClose} className="inline-block text-xs font-semibold text-sky-300 hover:underline">{pageLabel}</Link>}
        <FileList files={request.files} />

        <div className="space-y-2">
          <Heading>Approval</Heading>
          <ol className="space-y-1.5">
            {request.stages.map((stage, index) => (
              <li key={stage.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-neutral-800 px-3 py-2.5 text-xs text-neutral-200">
                <span className="tabular-nums text-neutral-400">{index + 1}.</span>
                <span className="min-w-0 flex-1">{stage.decidedBy ? <Person person={stage.decidedBy} /> : stage.approver ? <Person person={stage.approver} /> : approverName(stage)}</span>
                <Chip tone={STAGE_STATUS[stage.status].tone}>{STAGE_STATUS[stage.status].label}</Chip>
              </li>
            ))}
          </ol>
        </div>

        <div className="space-y-3">
          <Heading>Comments</Heading>
          {request.comments.map((item) => (
            <div key={item.id} className="text-xs text-neutral-200">
              <p className="flex items-center gap-2"><Person person={item.author} fallback="Former member" /><span className="text-[11px] text-neutral-400"><Ago at={item.at} /></span></p>
              <p className="mt-1 whitespace-pre-wrap break-words pl-7 leading-relaxed">{item.body}</p>
            </div>
          ))}
          <div className="flex items-end gap-2">
            <textarea rows={1} maxLength={4000} value={comment} onChange={(e) => setComment(e.target.value)} aria-label="Write a comment" placeholder="Write a comment" className={FIELD} />
            <ActionButton className={`${QUIET} shrink-0`} disabled={!comment.trim()} failure="The comment could not be sent." onAction={async () => { await requestsApi.comment(id, comment); setComment(''); await reload(); }}>Send</ActionButton>
          </div>
        </div>

        <div className="space-y-3"><Heading>History</Heading><History entries={request.history} words={(entry) => HISTORY[entry.action]?.(entry)} /></div>
      </RecordDialog>

      {asking === 'APPROVE' && <NoteDialog title="Approve this request" label="Note" submitLabel="Approve" onSave={(note) => after(requestsApi.decide(request, 'APPROVE', note), 'Approved.')} onClose={() => setAsking(null)} />}
      {asking === 'REJECT' && <NoteDialog title="Reject this request" label="Reason, visible to the requester" submitLabel="Reject" required onSave={(note) => after(requestsApi.decide(request, 'REJECT', note), 'Rejected.')} onClose={() => setAsking(null)} />}
      {asking === 'REQUEST_CHANGES' && <NoteDialog title="Ask for changes" label="What is missing or has to change" submitLabel="Ask for changes" required onSave={(note) => after(requestsApi.decide(request, 'REQUEST_CHANGES', note), 'The requester was asked for changes.')} onClose={() => setAsking(null)} />}
      {asking === 'forward' && <ForwardDialog request={request} approvers={approvers} onSave={(personId, note) => after(requestsApi.forward(request, personId, note), 'Forwarded.')} onClose={() => setAsking(null)} />}
      {asking === 'resubmit' && <ResubmitDialog request={request} onSave={(input) => after(requestsApi.resubmit(id, input), 'Sent again.')} onClose={() => setAsking(null)} />}
    </>
  );
};
