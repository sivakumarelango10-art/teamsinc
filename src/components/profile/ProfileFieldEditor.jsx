import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { checkLink, NETWORKS } from '../../utils/profileFields';
import { ENTRY_LIMITS, PROFILE_FIELDS, STUDY_YEARS } from '../../utils/profileForm';
import { FIELD } from '../common/FormDialog';
import { PhoneField } from './PhoneField';

const LinkField = ({ network, value, onChange }) => {
  const { problem, suggestion } = checkLink(network, value);
  const hintId = `link-hint-${network}`;
  return (
    <div>
      <input
        inputMode="url" value={value} onChange={(event) => onChange(event.target.value)} aria-label={NETWORKS[network].label} aria-invalid={Boolean(problem)} aria-describedby={problem ? hintId : undefined}
        maxLength={200} autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder={`${NETWORKS[network].home}your-name`} className={FIELD}
      />
      {problem && (
        <div id={hintId} className="mt-1.5 text-xs text-amber-300">
          <p>{problem}</p>
          {suggestion && <button type="button" onClick={() => onChange(suggestion)} className="mt-1 break-all text-left font-semibold text-white underline underline-offset-4 hover:text-neutral-300">Use {suggestion}</button>}
        </div>
      )}
    </div>
  );
};

const EMPTY_ENTRIES = {
  experience: { kind: 'WORK', title: '', organization: '', period: '', description: '' },
  projects: { title: '', description: '' }
};
const ENTRY_NAMES = { experience: 'experience', projects: 'project' };
const PLACEHOLDERS = { title: { experience: 'Role', projects: 'Project name' }, organization: { experience: 'Company' }, period: { experience: 'Dates, such as Jun to Aug 2026' } };

const EntryListField = ({ field, value, onChange }) => {
  const change = (index, key, text) => onChange(value.with(index, { ...value[index], [key]: text }));
  const name = ENTRY_NAMES[field];
  return (
    <div className="space-y-3">
      {value.map((entry, index) => (
        <div key={index} role="group" aria-label={`${name} ${index + 1}`} className="space-y-2 rounded-xl border border-neutral-800 p-3">
          <div className="flex items-center gap-2">
            {field === 'experience'
              ? (
                <select value={entry.kind} onChange={(event) => change(index, 'kind', event.target.value)} aria-label="Kind" className={`${FIELD} !w-auto`}>
                  <option value="WORK">Work</option>
                  <option value="INTERNSHIP">Internship</option>
                </select>
              )
              : <span className="text-xs font-semibold text-neutral-400">Project {index + 1}</span>}
            <button type="button" onClick={() => onChange(value.toSpliced(index, 1))} aria-label={`Remove ${name} ${index + 1}`} className="ml-auto rounded-lg p-2 text-neutral-400 transition hover:bg-neutral-900 hover:text-white"><Trash2 className="h-4 w-4" /></button>
          </div>
          {Object.keys(PLACEHOLDERS).filter((key) => PLACEHOLDERS[key][field]).map((key) => (
            <input key={key} value={entry[key]} onChange={(event) => change(index, key, event.target.value)} maxLength={ENTRY_LIMITS[key]} aria-label={PLACEHOLDERS[key][field]} placeholder={PLACEHOLDERS[key][field]} className={FIELD} />
          ))}
          <textarea value={entry.description} onChange={(event) => change(index, 'description', event.target.value)} maxLength={ENTRY_LIMITS.description} rows={2} aria-label="Description" placeholder="What you did" className={`${FIELD} resize-y`} />
        </div>
      ))}
      {value.length < PROFILE_FIELDS[field].maxItems && (
        <button type="button" onClick={() => onChange([...value, EMPTY_ENTRIES[field]])} className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-neutral-700 py-2 text-xs font-semibold text-neutral-300 transition hover:border-neutral-500 hover:text-white">
          <Plus className="h-3.5 w-3.5" /> Add {name}
        </button>
      )}
    </div>
  );
};

const INPUT_PROPS = {
  full_name: { required: true, autoComplete: 'name' },
  college: { autoComplete: 'organization' },
  degree: { placeholder: 'B.Tech' },
  specialization: { placeholder: 'Computer Science' },
  graduation_year: { inputMode: 'numeric', maxLength: 4, placeholder: '2027' }
};
const TEXT_AREAS = {
  bio: { rows: 3, maxLength: PROFILE_FIELDS.bio.maxLength, placeholder: 'What you work on' },
  skills: { rows: 2, placeholder: 'React, SQL, Figma' },
  certifications: { rows: 2, placeholder: 'One per line' }
};

/** The input for one field of a profile form. */
export const ProfileFieldEditor = ({ field, value, onChange, ...rest }) => {
  if (field === 'phone') return <PhoneField value={value} onChange={onChange} />;
  if (field in NETWORKS) return <LinkField network={field} value={value} onChange={onChange} />;
  if (field in EMPTY_ENTRIES) return <EntryListField field={field} value={value} onChange={onChange} />;

  const props = { value, onChange: (event) => onChange(event.target.value), 'aria-label': PROFILE_FIELDS[field].label, className: FIELD, ...rest };
  if (field === 'study_year') {
    return (
      <select {...props}>
        <option value="">Not studying</option>
        {STUDY_YEARS.map((label, index) => <option key={label} value={index + 1}>{label}</option>)}
      </select>
    );
  }
  if (field in TEXT_AREAS) return <textarea {...props} {...TEXT_AREAS[field]} className={`${FIELD} resize-y`} />;
  return <input maxLength={PROFILE_FIELDS[field].maxLength} {...INPUT_PROPS[field]} {...props} />;
};
