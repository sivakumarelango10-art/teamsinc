import React, { useState } from 'react';
import { skillsApi } from '../../api/skillsApi';
import { LEVELS, levelName, SKILL_KINDS } from '../../utils/skills';
import { FIELD, Field, FormDialog } from '../common/FormDialog';
import { FileList, FilePicker } from '../workspace/ui';

/** Four steps and the word for them. */
export const Level = ({ value, muted = false }) => (
  <span className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap text-xs text-neutral-300">
    <span aria-hidden="true" className="flex items-end gap-0.5">{LEVELS.map(([level]) => <span key={level} style={{ height: `${4 + level * 2.5}px` }} className={`w-1.5 rounded-sm ${level <= value ? (muted ? 'bg-neutral-500' : 'bg-white') : 'bg-neutral-800'}`} />)}</span>
    {levelName(value)}
  </span>
);

const LevelChoice = ({ value, onChange, none }) => (
  <fieldset className="space-y-2">
    <legend className="mb-1.5 text-xs font-semibold text-neutral-300">Level</legend>
    {[...(none ? [[null, none, '']] : []), ...LEVELS].map(([level, name, meaning]) => (
      <label key={name} className="flex cursor-pointer items-center gap-3 rounded-xl border border-neutral-800 px-3.5 py-2.5 text-xs transition hover:border-neutral-600 has-[:checked]:border-white">
        <input type="radio" name="level" required checked={value === level} onChange={() => onChange(level)} className="h-4 w-4 accent-white" />
        <span><span className="block font-semibold text-white">{name}</span>{meaning && <span className="text-neutral-400">{meaning}</span>}</span>
      </label>
    ))}
  </fieldset>
);

/** Chooses a skill of the list or names a new one. */
const SkillFields = ({ skills, values, onChange, label = 'Skill' }) => {
  const known = skills.find(({ name }) => name.toLowerCase() === values.name.trim().toLowerCase());
  return (
    <>
      <Field label={label}>
        <input data-autofocus required maxLength={60} list="known-skills" value={values.name} onChange={(event) => onChange({ name: event.target.value })} className={FIELD} placeholder="Spring Boot" />
        <datalist id="known-skills">{skills.map(({ id, name }) => <option key={id} value={name} />)}</datalist>
      </Field>
      {values.name.trim() && !known && <Field label="This is new in the list. What kind of skill is it?"><select value={values.kind} onChange={(event) => onChange({ kind: event.target.value })} className={FIELD}>{Object.entries(SKILL_KINDS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>}
    </>
  );
};

export const OwnSkillDialog = ({ skills, skill, name = '', onSaved, onClose }) => {
  const [values, setValues] = useState({ name: skill?.name || name, kind: 'TECHNICAL', level: skill?.selfLevel ?? undefined, evidence: skill?.evidence || '' });
  const change = (more) => setValues((prev) => ({ ...prev, ...more }));
  return (
    <FormDialog title={skill ? skill.name : 'Add a skill'} submitLabel="Save" failure="The skill could not be saved." onSubmit={async () => { await skillsApi.saveOwn({ ...values, skillId: skill?.id }); onSaved(); }} onClose={onClose}>
      {!skill && <SkillFields skills={skills} values={values} onChange={change} />}
      <LevelChoice value={values.level} onChange={(level) => change({ level })} />
      <Field label="What shows it?" optional><textarea rows={3} maxLength={1000} value={values.evidence} onChange={(event) => change({ evidence: event.target.value })} className={FIELD} placeholder="I built the payment service of the shop." /></Field>
      <p className="text-xs leading-relaxed text-neutral-400">Everybody in the workspace sees the skill and its level. What shows it is only for the manager of your department, the Founder and Admins.</p>
    </FormDialog>
  );
};

export const AssessDialog = ({ person, skills, skill, onSaved, onClose }) => {
  const [values, setValues] = useState({ name: skill?.name || '', kind: 'TECHNICAL', level: skill?.managerLevel ?? undefined, note: skill?.managerNote || '' });
  const change = (more) => setValues((prev) => ({ ...prev, ...more }));
  return (
    <FormDialog title={skill ? `${skill.name}: ${person.full_name}` : `Confirm a skill of ${person.full_name}`} submitLabel="Save" failure="The confirmation could not be saved." onSubmit={async () => { await skillsApi.assess(person.id, { ...values, skillId: skill?.id }); onSaved(); }} onClose={onClose}>
      {!skill && <SkillFields skills={skills} values={values} onChange={change} />}
      {skill?.selfLevel && <p className="text-xs text-neutral-300">{person.full_name} says: {levelName(skill.selfLevel)}.{skill.evidence && ` ${skill.evidence}`}</p>}
      <LevelChoice value={values.level} onChange={(level) => change({ level })} none={skill?.managerLevel ? 'Take the confirmation back' : null} />
      <Field label="What did you see?" optional><textarea rows={3} maxLength={1000} value={values.note} onChange={(event) => change({ note: event.target.value })} className={FIELD} /></Field>
      <p className="text-xs leading-relaxed text-neutral-400">{person.full_name} is told and can read your note. Everybody sees the level as confirmed.</p>
    </FormDialog>
  );
};

export const CertificateDialog = ({ certificate, skills, onSaved, onClose }) => {
  const [values, setValues] = useState({ title: '', issuer: '', ...certificate, issuedOn: certificate?.issuedOn || '', expiresOn: certificate?.expiresOn || '', url: certificate?.url || '', skillId: certificate?.skillId || '' });
  const [files, setFiles] = useState([]);
  const on = (field) => (event) => setValues((prev) => ({ ...prev, [field]: event.target.value }));
  return (
    <FormDialog title={certificate ? 'Change the certificate' : 'Add a certificate'} submitLabel="Save" failure="The certificate could not be saved." onSubmit={async () => { await skillsApi.saveCertificate(certificate?.id, values, files); onSaved(); }} onClose={onClose}>
      <Field label="Title"><input data-autofocus required minLength={2} maxLength={200} value={values.title} onChange={on('title')} className={FIELD} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Issued by" optional><input maxLength={120} value={values.issuer} onChange={on('issuer')} className={FIELD} /></Field>
        <Field label="Skill" optional><select value={values.skillId} onChange={on('skillId')} className={FIELD}><option value="">None</option>{skills.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>
        <Field label="Issued on" optional><input type="date" value={values.issuedOn} onChange={on('issuedOn')} className={FIELD} /></Field>
        <Field label="Valid until" optional><input type="date" min={values.issuedOn || undefined} value={values.expiresOn} onChange={on('expiresOn')} className={FIELD} /></Field>
      </div>
      <Field label="Address to check it" optional><input type="url" pattern="https://.*" maxLength={1000} value={values.url} onChange={on('url')} className={FIELD} placeholder="https://" /></Field>
      <FileList files={certificate?.files} />
      <FilePicker files={files} onChange={setFiles} label="Add the certificate as a file" />
      <p className="text-xs text-neutral-400">Only you, the manager of your department, the Founder and Admins can open it.</p>
    </FormDialog>
  );
};

export const NeedDialog = ({ team, need, skills, onSaved, onClose }) => {
  const [values, setValues] = useState({ name: need?.name || '', kind: 'TECHNICAL', level: need?.level, people: need?.people || 1 });
  const change = (more) => setValues((prev) => ({ ...prev, ...more }));
  return (
    <FormDialog title={need ? `${need.name} in ${team.name}` : `What does ${team.name} need?`} submitLabel="Save" failure="This could not be saved." onSubmit={async () => { await skillsApi.saveNeed(team.type, team.id, { ...values, skillId: need?.skillId }); onSaved(); }} onClose={onClose}>
      {!need && <SkillFields skills={skills} values={values} onChange={change} />}
      <LevelChoice value={values.level} onChange={(level) => change({ level })} />
      <Field label="How many people should reach it?"><input type="number" required min={1} max={100} value={values.people} onChange={(event) => change({ people: event.target.value })} className={FIELD} /></Field>
    </FormDialog>
  );
};

/** The list of skills itself, for the Founder and Admins. */
export const SkillDialog = ({ skill, onSaved, onClose }) => {
  const [values, setValues] = useState({ name: '', kind: 'TECHNICAL', description: '', ...skill });
  const on = (field) => (event) => setValues((prev) => ({ ...prev, [field]: event.target.value }));
  return (
    <FormDialog title={skill ? 'Change the skill' : 'Add a skill to the list'} submitLabel="Save" failure="The skill could not be saved." onSubmit={async () => { await skillsApi.saveSkill(skill?.id, values); onSaved(); }} onClose={onClose}>
      <Field label="Name"><input data-autofocus required maxLength={60} value={values.name} onChange={on('name')} className={FIELD} /></Field>
      <Field label="Kind"><select value={values.kind} onChange={on('kind')} className={FIELD}>{Object.entries(SKILL_KINDS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>
      <Field label="What belongs to it?" optional><textarea rows={3} maxLength={500} value={values.description} onChange={on('description')} className={FIELD} /></Field>
    </FormDialog>
  );
};
