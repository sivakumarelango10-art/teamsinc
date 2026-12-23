import React, { useState } from 'react';
import { profileApi } from '../../api/profileApi';
import { showNotice } from '../../utils/notices';
import { formatPhone } from '../../utils/phone';
import { compareWithProfile, parseField, PROFILE_FIELDS, STUDY_YEARS, toForm } from '../../utils/profileForm';
import { FormDialog } from '../common/FormDialog';
import { ProfileFieldEditor } from './ProfileFieldEditor';

const labels = (fields) => fields.map((field) => PROFILE_FIELDS[field].label).join(', ');

const describe = (field, value, person) => {
  if (field === 'phone') return formatPhone(person.phone);
  if (field === 'study_year') return STUDY_YEARS[value - 1];
  return Array.isArray(value) ? value.map((entry) => entry.title).join(', ') : value;
};

/** What was read in the resume, to be corrected and approved field by field. Existing values stay unless they are ticked. */
export const ResumeReviewModal = ({ person, found, onClose, onSaved }) => {
  const [current] = useState(() => toForm(person));
  const [{ changes, same, missing }] = useState(() => compareWithProfile(current, found.values));
  const [values, setValues] = useState(() => Object.fromEntries(changes.map(({ field, value }) => [field, value])));
  const [chosen, setChosen] = useState(() => changes.filter(({ isNew }) => isNew).map(({ field }) => field));
  const toggle = (field) => setChosen(chosen.includes(field) ? chosen.filter((name) => name !== field) : [...chosen, field]);

  const save = async () => {
    await profileApi.saveFields(person, Object.fromEntries(chosen.map((field) => [field, parseField(field, values[field])])));
    await onSaved();
    showNotice('Your profile was updated from your resume.', 'success');
  };

  return (
    <FormDialog
      title="Check what we found" failure="Your profile could not be saved." canSubmit={chosen.length > 0} onSubmit={save} onClose={onClose}
      submitLabel={chosen.length ? `Save ${chosen.length} ${chosen.length === 1 ? 'field' : 'fields'}` : 'Choose what to save'}
    >
      <p className="text-xs leading-relaxed text-neutral-400">
        {changes.length > 0
          ? `Read by ${found.provider}, which can make mistakes. Correct anything that is wrong. Only ticked fields are saved.`
          : 'Everything in your resume is already on your profile.'}
      </p>
      {changes.map(({ field, isNew }) => {
        const isChosen = chosen.includes(field);
        return (
          <section key={field} aria-label={PROFILE_FIELDS[field].label} className="space-y-2 border-t border-neutral-800 pt-4">
            <label className="flex cursor-pointer items-center gap-3 text-xs font-semibold text-white">
              <input type="checkbox" checked={isChosen} onChange={() => toggle(field)} className="h-4 w-4 shrink-0 cursor-pointer accent-white" />
              {PROFILE_FIELDS[field].label}
              {!isNew && <span className="font-normal text-amber-300">{Array.isArray(values[field]) || field === 'skills' || field === 'certifications' ? 'adds to your list' : 'replaces your value'}</span>}
            </label>
            {!isNew && <p className="break-words text-xs text-neutral-400">On your profile now: {describe(field, current[field], person)}</p>}
            <fieldset disabled={!isChosen} className={isChosen ? '' : 'opacity-60'}>
              <ProfileFieldEditor field={field} value={values[field]} onChange={(value) => setValues((prev) => ({ ...prev, [field]: value }))} />
            </fieldset>
          </section>
        );
      })}
      <div className="space-y-2 border-t border-neutral-800 pt-4 text-xs leading-relaxed text-neutral-400">
        {found.email && found.email.toLowerCase() !== person.email.toLowerCase() && <p>Your resume shows {found.email}. Your profile keeps {person.email}, because you sign in with it.</p>}
        {same.length > 0 && <p>Already on your profile: {labels(same)}.</p>}
        {missing.length > 0 && <p>Not found in the resume: {labels(missing)}. You can add these with Edit profile.</p>}
      </div>
    </FormDialog>
  );
};
