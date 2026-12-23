import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, UsersRound, X } from 'lucide-react';
import { groupChatApi, validateGroupDetails } from '../../api/groupChatApi';
import { useDialog } from '../../hooks/useDialog';
import GroupDetailsFields from './GroupDetailsFields';
import MemberPicker from './MemberPicker';

const EMPTY = { name: '', description: '', avatarUrl: null, photo: null };

export const CreateGroupModal = ({ isOpen, onClose, onCreated, members = [], currentUserId, initial = null }) => {
  const [details, setDetails] = useState(EMPTY);
  const [selectedIds, setSelectedIds] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const close = () => { if (!saving) onClose(); };
  const dialogRef = useDialog(isOpen, close);

  const people = useMemo(
    () => members.filter((m) => m.id && m.id !== currentUserId && m.is_active !== false),
    [members, currentUserId]
  );

  useEffect(() => {
    if (!isOpen) return;
    setDetails({ ...EMPTY, name: initial?.name || '', description: initial?.description || '' });
    setSelectedIds(initial?.memberIds || []);
    setError('');
  }, [isOpen, initial]);

  if (!isOpen) return null;

  const submit = async (event) => {
    event.preventDefault();
    const memberIds = selectedIds.filter((id) => people.some((p) => p.id === id));
    const problem = validateGroupDetails(details) || (memberIds.length === 0 ? 'Select at least one other participant.' : '');
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    setError('');
    try {
      const avatarUrl = details.photo ? await groupChatApi.uploadPhoto(details.photo) : null;
      const groupId = await groupChatApi.createGroup({ ...details, avatarUrl, memberIds });
      await onCreated(groupId);
      onClose();
    } catch (err) {
      setError(err.message || 'The group could not be created. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-sm animate-fadeIn sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <form
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-group-title"
        tabIndex={-1}
        onSubmit={submit}
        noValidate
        className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-neutral-800 bg-neutral-950 shadow-2xl outline-none sm:rounded-2xl"
      >
        <header className="flex items-center justify-between border-b border-neutral-800 p-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-violet-800/80 bg-violet-950/60 text-violet-300"><UsersRound className="h-4 w-4" /></span>
            <div>
              <h2 id="create-group-title" className="text-sm font-bold text-white">New group</h2>
              <p className="text-[11px] text-neutral-400">You will be the owner. Only participants can see its messages.</p>
            </div>
          </div>
          <button type="button" onClick={close} aria-label="Close" className="rounded-lg p-1.5 text-neutral-400 hover:bg-neutral-900 hover:text-white"><X className="h-4 w-4" /></button>
        </header>

        <div className="flex-1 space-y-5 overflow-y-auto p-4">
          <GroupDetailsFields value={details} onChange={setDetails} onError={setError} disabled={saving} autoFocus />
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-neutral-300">Participants <span className="font-normal text-neutral-500">({selectedIds.length} selected)</span></p>
            <MemberPicker people={people} selectedIds={selectedIds} onChange={setSelectedIds} disabled={saving} />
          </div>
        </div>

        <footer className="space-y-3 border-t border-neutral-800 p-4">
          {error && <p role="alert" className="rounded-xl border border-red-900/60 bg-red-950/30 px-3 py-2 text-xs text-red-300">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={close} disabled={saving} className="rounded-xl border border-neutral-800 px-4 py-2.5 text-xs font-semibold text-neutral-300 hover:bg-neutral-900 disabled:opacity-50">Cancel</button>
            <button type="submit" disabled={saving} className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-xs font-bold text-black hover:bg-neutral-200 disabled:opacity-50">
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{saving ? 'Creating...' : 'Create group'}
            </button>
          </div>
        </footer>
      </form>
    </div>,
    document.body
  );
};

export default CreateGroupModal;
