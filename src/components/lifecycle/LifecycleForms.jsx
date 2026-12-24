import React, { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { lifecycleApi } from '../../api/lifecycleApi';
import { usersApi } from '../../api/usersApi';
import { ASSET_KINDS, ASSET_STATES } from '../../utils/lifecycle';
import { showError } from '../../utils/notices';
import { ROLE_LABELS } from '../../utils/roles';
import { FIELD, Field, FormDialog } from '../common/FormDialog';
import { ASSET_LABELS, ASSET_STATE_LABELS } from './lifecycleText';

const today = () => format(new Date(), 'yyyy-MM-dd');

/** The active people, sorted by name. */
export function useActivePeople() {
  const [people, setPeople] = useState([]);
  useEffect(() => {
    usersApi.getUsers().then((all) => setPeople(all.filter((person) => person.is_active !== false).sort((a, b) => a.full_name.localeCompare(b.full_name)))).catch((err) => showError(err, 'The people could not be loaded.'));
  }, []);
  return people;
}
export const PersonSelect = ({ label, people, value, onChange, optional, none = 'Nobody', ...rest }) => (
  <Field label={label} optional={optional}>
    <select value={value} onChange={(event) => onChange(event.target.value)} required={!optional} className={FIELD} {...rest}>
      <option value="">{optional ? none : 'Choose a person'}</option>
      {people.map(({ id, full_name: name }) => <option key={id} value={id}>{name}</option>)}
    </select>
  </Field>
);

/** Adds a member, or proposes one when the person may not create accounts. */
export const MemberDialog = ({ departments, canManage, isFounder, onSaved, onClose }) => {
  const [values, setValues] = useState({ fullName: '', email: '', role: 'MEMBER', departmentId: canManage ? '' : departments[0]?.id || '', mentorId: '', day: today(), note: '' });
  const people = useActivePeople();
  const set = (field) => (event) => setValues((prev) => ({ ...prev, [field]: event.target.value }));
  const roles = canManage ? ['MEMBER', 'FOUNDING_ADVISOR', ...(isFounder ? ['ADMIN'] : [])] : ['MEMBER'];
  return (
    <FormDialog title={canManage ? 'Add a member' : 'Propose a new member'} submitLabel={canManage ? 'Add member' : 'Send for approval'} failure="The new member could not be saved." onSubmit={async () => onSaved(await lifecycleApi.proposeMember(values))} onClose={onClose}>
      <p className="text-xs leading-relaxed text-neutral-400">{canManage ? 'The account works as soon as you add it. The person signs in with this Google account.' : 'An Admin decides. The account is created with the approval.'}</p>
      <Field label="Full name"><input data-autofocus required minLength={2} maxLength={120} value={values.fullName} onChange={set('fullName')} className={FIELD} /></Field>
      <Field label="Google email address"><input type="email" required maxLength={254} value={values.email} onChange={set('email')} className={FIELD} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Role"><select value={values.role} onChange={set('role')} disabled={roles.length === 1} className={FIELD}>{roles.map((role) => <option key={role} value={role}>{ROLE_LABELS[role]}</option>)}</select></Field>
        <Field label="Department" optional={canManage}><select value={values.departmentId} onChange={set('departmentId')} className={FIELD}>{canManage && <option value="">None yet</option>}{departments.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>
        <Field label="First day"><input type="date" required value={values.day} onChange={set('day')} className={FIELD} /></Field>
        <PersonSelect label="Mentor" optional people={people} value={values.mentorId} onChange={(mentorId) => setValues((prev) => ({ ...prev, mentorId }))} />
      </div>
      {!canManage && <Field label="Why this person?" optional><textarea rows={3} maxLength={2000} value={values.note} onChange={set('note')} className={FIELD} /></Field>}
    </FormDialog>
  );
};

/** The checklist for somebody who has an account. */
export const StartDialog = ({ onSaved, onClose }) => {
  const [values, setValues] = useState({ personId: '', mentorId: '', day: today() });
  const people = useActivePeople();
  return (
    <FormDialog title="Start the first steps for somebody" submitLabel="Start" failure="This could not be started." canSubmit={Boolean(values.personId)} onSubmit={async () => onSaved(await lifecycleApi.startOnboarding(values))} onClose={onClose}>
      <PersonSelect label="Person" people={people} value={values.personId} onChange={(personId) => setValues({ ...values, personId })} data-autofocus />
      <PersonSelect label="Mentor" optional people={people.filter(({ id }) => id !== values.personId)} value={values.mentorId} onChange={(mentorId) => setValues({ ...values, mentorId })} />
      <Field label="First day"><input type="date" required value={values.day} onChange={(event) => setValues({ ...values, day: event.target.value })} className={FIELD} /></Field>
    </FormDialog>
  );
};

/** Asks to leave, or asks it for somebody of a department. */
export const LeavingDialog = ({ me, people, startsAtOnce, onSaved, onClose }) => {
  const [values, setValues] = useState({ personId: people.length ? '' : me.id, day: '', reason: '' });
  const isOwn = values.personId === me.id;
  return (
    <FormDialog title={people.length ? 'Somebody leaves' : 'Leave the workspace'} submitLabel={startsAtOnce && !isOwn ? 'Start' : 'Send for approval'} failure="This could not be sent." canSubmit={Boolean(values.personId && values.day)} onSubmit={async () => onSaved(await lifecycleApi.requestLeaving(values))} onClose={onClose}>
      <p className="text-xs leading-relaxed text-neutral-400">{startsAtOnce && !isOwn ? 'The steps start at once.' : isOwn ? 'Your manager and an Admin decide.' : 'An Admin decides. The person sees it after the decision.'} The account keeps working until an Admin ends the access, and nothing the person did is deleted.</p>
      {people.length > 0 && <PersonSelect label="Who leaves?" people={people} value={values.personId} onChange={(personId) => setValues({ ...values, personId })} data-autofocus />}
      <Field label="Last day"><input type="date" required value={values.day} onChange={(event) => setValues({ ...values, day: event.target.value })} className={FIELD} /></Field>
      {!(startsAtOnce && !isOwn) && <Field label="Reason" optional><textarea rows={3} maxLength={4000} value={values.reason} onChange={(event) => setValues({ ...values, reason: event.target.value })} className={FIELD} /></Field>}
      {!(startsAtOnce && !isOwn) && <p className="text-xs text-neutral-400">Only those who decide can read the reason.</p>}
    </FormDialog>
  );
};

export const ChangeDialog = ({ journey, onSaved, onClose }) => {
  const [values, setValues] = useState({ day: journey.day, mentorId: journey.mentor?.id || '' });
  const people = useActivePeople();
  const isJoining = journey.kind === 'ONBOARDING';
  return (
    <FormDialog title={isJoining ? 'Change day and mentor' : 'Change the last day'} submitLabel="Save" failure="This could not be saved." onSubmit={async () => onSaved(await lifecycleApi.change(journey.id, values))} onClose={onClose}>
      <Field label={isJoining ? 'First day' : 'Last day'}><input data-autofocus type="date" required value={values.day} onChange={(event) => setValues({ ...values, day: event.target.value })} className={FIELD} /></Field>
      <p className="text-xs text-neutral-400">The open steps move with it.</p>
      {isJoining && <PersonSelect label="Mentor" optional people={people.filter(({ id }) => id !== journey.person?.id)} value={values.mentorId} onChange={(mentorId) => setValues({ ...values, mentorId })} />}
    </FormDialog>
  );
};

/** A note for a step that is left out or opened again. */
export const NoteDialog = ({ title, label, submitLabel, onSubmit, onClose }) => {
  const [note, setNote] = useState('');
  return (
    <FormDialog title={title} submitLabel={submitLabel} failure="The step could not be changed." canSubmit={Boolean(note.trim())} onSubmit={() => onSubmit(note)} onClose={onClose}>
      <Field label={label}><textarea data-autofocus required rows={3} maxLength={1000} value={note} onChange={(event) => setNote(event.target.value)} className={FIELD} /></Field>
    </FormDialog>
  );
};

export const AssetDialog = ({ asset, onSaved, onClose }) => {
  const [values, setValues] = useState({ name: '', kind: 'LAPTOP', tag: '', state: 'IN_ORDER', note: '', ...asset, holderId: asset?.holder?.id || '' });
  const people = useActivePeople();
  const set = (field) => (event) => setValues((prev) => ({ ...prev, [field]: event.target.value }));
  const save = async () => { const { name, kind, tag, state, note, holderId } = values; onSaved(await lifecycleApi.saveAsset(asset?.id, { name, kind, tag, state, note, holderId })); };
  return (
    <FormDialog title={asset ? 'Change equipment' : 'Add equipment'} submitLabel="Save" failure="The equipment could not be saved." onSubmit={save} onClose={onClose}>
      <Field label="Name"><input data-autofocus required minLength={2} maxLength={120} value={values.name} onChange={set('name')} placeholder="ThinkPad T14" className={FIELD} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Kind"><select value={values.kind} onChange={set('kind')} className={FIELD}>{ASSET_KINDS.map((key) => <option key={key} value={key}>{ASSET_LABELS[key]}</option>)}</select></Field>
        <Field label="Serial number" optional><input maxLength={120} value={values.tag} onChange={set('tag')} className={FIELD} /></Field>
        <PersonSelect label="Who has it" optional none="Nobody, it is here" people={people} value={values.holderId} onChange={(holderId) => setValues((prev) => ({ ...prev, holderId }))} />
        <Field label="Condition"><select value={values.state} onChange={set('state')} className={FIELD}>{ASSET_STATES.map((key) => <option key={key} value={key}>{ASSET_STATE_LABELS[key]}</option>)}</select></Field>
      </div>
      <Field label="Note" optional><textarea rows={2} maxLength={1000} value={values.note} onChange={set('note')} className={FIELD} /></Field>
    </FormDialog>
  );
};
