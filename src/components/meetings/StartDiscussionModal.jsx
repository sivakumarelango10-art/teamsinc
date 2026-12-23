import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, X } from 'lucide-react';
import { attendanceApi } from '../../api/attendanceApi';
import { useDialog } from '../../hooks/useDialog';
import { describeError } from '../../utils/notices';
import FounderAttendanceVerificationModal from './FounderAttendanceVerificationModal';

const FIELD = 'w-full rounded-xl border border-neutral-800 bg-neutral-900 px-3.5 py-2.5 text-sm text-white placeholder-neutral-500 outline-none transition focus:border-white';

/** Takes attendance for a discussion that was not scheduled. It becomes a meeting that starts now. */
export const StartDiscussionModal = ({ departments, onClose, onStarted }) => {
  const [title, setTitle] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const close = () => { if (!saving) onClose(); };
  const dialogRef = useDialog(!isVerifying, close);

  const start = async () => {
    setIsVerifying(false);
    setSaving(true);
    setError('');
    try {
      const { meetingId } = await attendanceApi.startDiscussion({ title: title.trim(), departmentId: departmentId || undefined });
      onStarted(meetingId);
    } catch (err) {
      setError(describeError(err, 'Attendance could not be started.'));
      setSaving(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-always-black/80 animate-fadeIn sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <form ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="discussion-title" tabIndex={-1} onSubmit={(e) => { e.preventDefault(); setIsVerifying(true); }} className="w-full max-w-md space-y-4 rounded-t-3xl border border-neutral-800 bg-neutral-950 p-5 outline-none sm:rounded-3xl">
        <header className="flex items-center justify-between">
          <h2 id="discussion-title" className="text-lg font-bold text-white">Take attendance now</h2>
          <button type="button" onClick={close} aria-label="Close" className="rounded-lg p-1.5 text-neutral-400 transition hover:bg-neutral-900 hover:text-white"><X className="h-5 w-5" /></button>
        </header>
        <p className="text-sm text-neutral-400">For a discussion that is not in the calendar. Everyone you choose gets five minutes to mark themselves present.</p>
        <label className="block text-xs font-semibold text-neutral-300">What is it about?
          <input data-autofocus required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} className={`mt-1.5 font-normal ${FIELD}`} />
        </label>
        <label className="block text-xs font-semibold text-neutral-300">Who is expected?
          <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className={`mt-1.5 font-normal ${FIELD}`}>
            <option value="">All members and admins</option>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        {error && <p role="alert" className="text-xs font-medium text-red-300">{error}</p>}
        <button type="submit" disabled={saving || !title.trim()} className="flex w-full items-center justify-center gap-2 rounded-xl bg-white py-2.5 text-sm font-bold text-black transition hover:bg-neutral-200 disabled:opacity-50">
          {saving && <Loader2 className="h-4 w-4 animate-spin" />} Start attendance
        </button>
      </form>
      <FounderAttendanceVerificationModal isOpen={isVerifying} onClose={() => setIsVerifying(false)} onVerified={start} />
    </div>,
    document.body
  );
};
