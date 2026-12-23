import React, { useState } from 'react';
import { profileApi } from '../../api/profileApi';
import { VISIBILITY } from '../../utils/profileFields';
import { parseForm, PROFILE_FIELDS, toForm } from '../../utils/profileForm';
import { FormDialog } from '../common/FormDialog';
import { ProfileFieldEditor } from './ProfileFieldEditor';

const SECTIONS = [
  { title: 'About you', fields: ['full_name', 'bio', 'phone'] },
  { title: 'Links', fields: ['linkedin', 'github', 'instagram'] },
  { title: 'Education', fields: ['college', 'degree', 'specialization', 'study_year', 'graduation_year'] },
  { title: 'Skills and experience', fields: ['skills', 'experience', 'projects', 'certifications'] }
];
const PRIVACY = { phone: 'Phone', links: 'Links', background: 'Education and experience', resume: 'Resume' };
const HINTS = { skills: 'Separate skills with commas.', certifications: 'Write one per line.' };

export const EditProfileModal = ({ person, onClose, onSaved }) => {
  const [form, setForm] = useState(() => toForm(person));
  const [visibility, setVisibility] = useState(person.visibility);

  const save = async () => {
    const privacy = Object.fromEntries(Object.entries(visibility).map(([field, value]) => [`${field}_visibility`, value]));
    await profileApi.saveFields(person, { ...parseForm(form), ...privacy });
    await onSaved();
  };

  return (
    <FormDialog title="Edit profile" submitLabel="Save changes" failure="Your profile could not be saved." onSubmit={save} onClose={onClose}>
      {SECTIONS.map(({ title, fields }, index) => (
        <section key={title} aria-label={title} className={`space-y-4 ${index ? 'border-t border-neutral-800 pt-5' : ''}`}>
          <h3 className="text-sm font-bold text-white">{title}</h3>
          {fields.map((field) => (
            <div key={field}>
              <p className="mb-1.5 text-xs font-semibold text-neutral-300">{PROFILE_FIELDS[field].label}</p>
              <ProfileFieldEditor field={field} value={form[field]} onChange={(value) => setForm((prev) => ({ ...prev, [field]: value }))} {...(field === 'full_name' && { 'data-autofocus': true })} />
              {HINTS[field] && <p className="mt-1 text-[11px] text-neutral-500">{HINTS[field]}</p>}
            </div>
          ))}
        </section>
      ))}
      <section aria-label="Who can see it" className="space-y-3 border-t border-neutral-800 pt-5">
        <h3 className="text-sm font-bold text-white">Who can see it</h3>
        {Object.entries(PRIVACY).map(([field, label]) => (
          <label key={field} className="flex items-center justify-between gap-3 text-xs text-neutral-300">
            {label}
            <select value={visibility[field]} onChange={(event) => setVisibility({ ...visibility, [field]: event.target.value })} className="rounded-lg border border-neutral-800 bg-neutral-900 px-2.5 py-2 text-xs text-white outline-none focus:border-white">
              {VISIBILITY.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
        ))}
        <p className="text-[11px] text-neutral-500">Your name, picture, email, role and bio are visible to the whole team.</p>
      </section>
    </FormDialog>
  );
};
