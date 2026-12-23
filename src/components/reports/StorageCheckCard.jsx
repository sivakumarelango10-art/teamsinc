import React, { useState } from 'react';
import { HardDrive, Loader2 } from 'lucide-react';
import { checkUnusedStorage } from '../../api/storageCleanupApi';
import { formatFileSize } from '../../utils/fileSize';
import { describeError, showNotice } from '../../utils/notices';
import ConfirmModal from '../common/ConfirmModal';

/** Founder only: finds files and empty groups that no record uses any more. */
export const StorageCheckCard = () => {
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);

  const check = async (remove) => {
    setBusy(true);
    setError('');
    try {
      const found = await checkUnusedStorage({ remove });
      if (remove) showNotice(`Removed ${found.file_count} unused files and ${found.empty_groups} empty groups.`, 'success');
      setResult(remove ? await checkUnusedStorage() : found);
    } catch (err) {
      setError(describeError(err, 'The storage could not be checked.'));
    } finally {
      setBusy(false);
      setIsConfirmOpen(false);
    }
  };

  const hasUnused = result && (result.file_count > 0 || result.empty_groups > 0);
  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-neutral-800 bg-neutral-950 p-6 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <h3 className="flex items-center gap-2 text-base font-bold text-white"><HardDrive className="h-4 w-4" /> Storage check</h3>
        <p className="mt-1 text-xs text-neutral-400" aria-live="polite">
          {!result && 'Finds files no message, profile or meeting uses any more, and groups without members.'}
          {result && !hasUnused && 'Everything stored is in use.'}
          {hasUnused && `${result.file_count} unused files (${formatFileSize(Number(result.total_bytes))}) and ${result.empty_groups} empty groups.`}
        </p>
        {error && <p role="alert" className="mt-1 text-xs text-red-300">{error}</p>}
      </div>
      <div className="flex shrink-0 gap-2">
        <button type="button" onClick={() => check(false)} disabled={busy} className="flex items-center gap-2 rounded-xl border border-neutral-700 px-4 py-2 text-xs font-semibold text-white transition hover:bg-neutral-900 disabled:opacity-50">
          {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Check now
        </button>
        {hasUnused && (
          <button type="button" onClick={() => setIsConfirmOpen(true)} disabled={busy} className="rounded-xl bg-white px-4 py-2 text-xs font-bold text-black transition hover:bg-neutral-200 disabled:opacity-50">
            Remove them
          </button>
        )}
      </div>
      <ConfirmModal
        isOpen={isConfirmOpen}
        title="Remove unused files?"
        message="Files that are still in use are not touched. Removed files cannot be restored."
        confirmText="Remove"
        onConfirm={() => check(true)}
        onCancel={() => setIsConfirmOpen(false)}
        loading={busy}
      />
    </section>
  );
};
