import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, X } from 'lucide-react';
import { useDialog } from '../../hooks/useDialog';
import { describeError } from '../../utils/notices';

export const FIELD = 'w-full rounded-xl border border-neutral-800 bg-neutral-900 px-3.5 py-2.5 text-sm font-normal text-white placeholder-neutral-500 outline-none transition focus:border-white disabled:opacity-60';

export const Field = ({ label, optional = false, children }) => (
  <label className="block space-y-1.5 text-xs font-semibold text-neutral-300">
    <span>{label}{optional && <span className="font-normal text-neutral-500"> (optional)</span>}</span>
    {children}
  </label>
);

export const CheckField = ({ label, hint, checked, onChange }) => (
  <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-neutral-800 bg-neutral-900/60 p-3 text-xs transition hover:border-neutral-700">
    <span>
      <span className="block font-semibold text-white">{label}</span>
      {hint && <span className="text-[11px] text-neutral-400">{hint}</span>}
    </span>
    <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 shrink-0 cursor-pointer accent-white" />
  </label>
);

/** A form in a dialog. `onSubmit` may throw: the message is shown and the dialog stays open. It also stays open when it returns false. */
export const FormDialog = ({ title, submitLabel, failure, canSubmit = true, onSubmit, onClose, children }) => {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const close = () => { if (!saving) onClose(); };
  const dialogRef = useDialog(true, close);

  const submit = async (event) => {
    event.preventDefault();
    // React passes events through portals, so a form that opened this dialog would be sent as well.
    event.stopPropagation();
    setSaving(true);
    setError('');
    try {
      if (await onSubmit() === false) setSaving(false);
      else onClose();
    } catch (err) {
      setError(describeError(err, failure));
      setSaving(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-always-black/80 animate-fadeIn sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <form ref={dialogRef} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} onSubmit={submit} className="flex max-h-[92vh] w-full max-w-lg flex-col rounded-t-3xl border border-neutral-800 bg-neutral-950 outline-none sm:rounded-3xl">
        <header className="flex shrink-0 items-center justify-between border-b border-neutral-800 px-5 py-4">
          <h2 className="text-lg font-bold text-white">{title}</h2>
          <button type="button" onClick={close} aria-label="Close" className="rounded-lg p-1.5 text-neutral-400 transition hover:bg-neutral-900 hover:text-white"><X className="h-5 w-5" /></button>
        </header>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">{children}</div>
        <footer className="shrink-0 space-y-3 border-t border-neutral-800 px-5 py-4">
          {error && <p role="alert" className="text-xs font-medium text-red-300">{error}</p>}
          <button type="submit" disabled={saving || !canSubmit} className="flex w-full items-center justify-center gap-2 rounded-xl bg-white py-2.5 text-sm font-bold text-black transition hover:bg-neutral-200 disabled:opacity-50">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} {submitLabel}
          </button>
        </footer>
      </form>
    </div>,
    document.body
  );
};
