import React, { useState } from 'react';
import { contentReportsApi } from '../../api/contentReportsApi';
import { needsNote, REPORT_REASONS, REPORT_TITLES } from '../../utils/contentReports';
import { showNotice } from '../../utils/notices';
import { Field, FIELD, FormDialog } from './FormDialog';

/** Reports one thing to the Founder and Admins. subject: { kind, subjectId } or, for the Copilot, { kind, content, model }. */
const ReportDialog = ({ subject, onClose }) => {
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const isNoteNeeded = needsNote(subject.kind, reason);
  const send = async () => {
    await contentReportsApi.send({ ...subject, reason, note });
    showNotice('Thank you. The Founder and Admins will look at it.', 'success');
  };
  return (
    <FormDialog title={REPORT_TITLES[subject.kind]} submitLabel="Send report" failure="The report could not be sent." canSubmit={Boolean(reason && (note.trim() || !isNoteNeeded))} onSubmit={send} onClose={onClose}>
      <Field label="What is wrong?">
        <select data-autofocus required value={reason} onChange={(e) => setReason(e.target.value)} className={FIELD}>
          <option value="">Choose a reason</option>
          {Object.entries(REPORT_REASONS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </Field>
      <Field label="What happened?" optional={!isNoteNeeded}>
        <textarea rows={4} maxLength={1000} required={isNoteNeeded} value={note} onChange={(e) => setNote(e.target.value)} className={FIELD} />
      </Field>
      <p className="text-xs leading-relaxed text-neutral-400">
        {subject.kind === 'PROFILE' ? 'The Founder and Admins see your name and which profile it is.' : 'The Founder and Admins see your name and a copy of this, but nothing else from the chat.'}
        {subject.kind !== 'AI_ANSWER' && ' The other person is not told. They cannot see the report, even if they are an Admin or the Founder.'}
      </p>
    </FormDialog>
  );
};

export default ReportDialog;
