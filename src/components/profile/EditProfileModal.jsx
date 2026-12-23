import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, X } from 'lucide-react';
import { profileApi } from '../../api/profileApi';
import { useDialog } from '../../hooks/useDialog';
import { describeError } from '../../utils/notices';
import { NETWORKS, parseHandle, parsePhone, VISIBILITY } from '../../utils/profileFields';

const FIELD = 'w-full rounded-xl border border-neutral-800 bg-neutral-900 px-3.5 py-2.5 text-sm text-white placeholder-neutral-500 outline-none transition focus:border-white';
const LABEL = 'mb-1.5 block text-xs font-semibold text-neutral-300';

const VisibilitySelect = ({ label, value, onChange }) => (
  <label className="flex items-center justify-between gap-3 text-xs text-neutral-300">
    {label}
    <select value={value} onChange={onChange} className="rounded-lg border border-neutral-800 bg-neutral-900 px-2.5 py-2 text-xs text-white outline-none focus:border-white">
      {VISIBILITY.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  </label>
);

export const EditProfileModal = ({ person, onClose, onSaved }) => {
  const [form, setForm] = useState(() => ({
    full_name: person.full_name, bio: person.bio, phone: person.phone || '',
    instagram: person.instagram || '', github: person.github || '', linkedin: person.linkedin || '',
    visibility: person.visibility
  }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const close = () => { if (!saving) onClose(); };
  const dialogRef = useDialog(true, close);
  const set = (field) => (event) => setForm((prev) => ({ ...prev, [field]: event.target.value }));
  const setVisibility = (field) => (event) => setForm((prev) => ({ ...prev, visibility: { ...prev.visibility, [field]: event.target.value } }));

  const submit = async (event) => {
    event.preventDefault();
    setError('');
    setSaving(true);
    try {
      const fullName = form.full_name.trim();
      if (fullName.length < 2) throw new Error('Enter your name.');
      const details = { bio: form.bio.trim(), phone: parsePhone(form.phone) };
      for (const network of Object.keys(NETWORKS)) details[network] = parseHandle(network, form[network]);
      for (const [field, value] of Object.entries(form.visibility)) details[`${field}_visibility`] = value;

      await profileApi.saveDetails(person.id, details);
      if (fullName !== person.full_name) await profileApi.updateProfile(person.id, { full_name: fullName });
      await onSaved();
      onClose();
    } catch (err) {
      setError(describeError(err, 'Your profile could not be saved.'));
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 animate-fadeIn sm:items-center sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <form ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="edit-profile-title" tabIndex={-1} onSubmit={submit} className="flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-3xl border border-neutral-800 bg-neutral-950 outline-none sm:rounded-3xl">
        <header className="flex items-center justify-between border-b border-neutral-800 px-5 py-4">
          <h2 id="edit-profile-title" className="text-lg font-bold text-white">Edit profile</h2>
          <button type="button" onClick={close} aria-label="Close" className="rounded-lg p-1.5 text-neutral-400 transition hover:bg-neutral-900 hover:text-white"><X className="h-5 w-5" /></button>
        </header>

        <div className="space-y-5 overflow-y-auto px-5 py-5">
          <div>
            <label htmlFor="edit-name" className={LABEL}>Name</label>
            <input id="edit-name" data-autofocus value={form.full_name} onChange={set('full_name')} maxLength={60} required autoComplete="name" className={FIELD} />
          </div>
          <div>
            <label htmlFor="edit-bio" className={LABEL}>Bio</label>
            <textarea id="edit-bio" value={form.bio} onChange={set('bio')} maxLength={300} rows={3} placeholder="What you work on" className={`${FIELD} resize-none`} />
            <p className="mt-1 text-right text-[11px] text-neutral-500">{form.bio.length} / 300</p>
          </div>
          <div>
            <label htmlFor="edit-phone" className={LABEL}>Phone</label>
            <input id="edit-phone" type="tel" value={form.phone} onChange={set('phone')} autoComplete="tel" placeholder="+91 98765 43210" className={FIELD} />
          </div>
          {Object.entries(NETWORKS).map(([network, { label }]) => (
            <div key={network}>
              <label htmlFor={`edit-${network}`} className={LABEL}>{label}</label>
              <input id={`edit-${network}`} value={form[network]} onChange={set(network)} autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder="Account name or profile link" className={FIELD} />
            </div>
          ))}

          <fieldset className="space-y-3 border-t border-neutral-800 pt-5">
            <legend className="float-left mb-3 w-full text-sm font-bold text-white">Who can see it</legend>
            <VisibilitySelect label="Phone" value={form.visibility.phone} onChange={setVisibility('phone')} />
            <VisibilitySelect label="Links" value={form.visibility.links} onChange={setVisibility('links')} />
            <VisibilitySelect label="Resume" value={form.visibility.resume} onChange={setVisibility('resume')} />
            <VisibilitySelect label="Photos and videos" value={form.visibility.media} onChange={setVisibility('media')} />
            <p className="text-[11px] text-neutral-500">Your name, picture, email, role and bio are visible to the whole team.</p>
          </fieldset>
        </div>

        <footer className="border-t border-neutral-800 px-5 py-4">
          {error && <p role="alert" className="mb-3 text-xs font-medium text-red-300">{error}</p>}
          <button type="submit" disabled={saving} className="flex w-full items-center justify-center gap-2 rounded-xl bg-white py-2.5 text-sm font-bold text-black transition hover:bg-neutral-200 disabled:opacity-50">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Save changes
          </button>
        </footer>
      </form>
    </div>,
    document.body
  );
};
