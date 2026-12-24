import React, { useEffect, useState } from 'react';
import { bugsApi } from '../../api/bugsApi';
import { incidentsApi } from '../../api/incidentsApi';
import { usersApi } from '../../api/usersApi';
import { showError } from '../../utils/notices';
import { FIELD, Field, FormDialog } from '../common/FormDialog';
import { FilePicker } from '../workspace/ui';
import { STATUS_LABELS, TYPE_LABELS, UPDATE_KINDS } from './incidentText';

const SeverityField = ({ value, onChange, labels }) => <Field label="How bad is it?"><select value={value} onChange={onChange} className={FIELD}>{Object.entries(labels).map(([key, name]) => <option key={key} value={key}>{key}: {name}</option>)}</select></Field>;

/** Reports an incident, or changes one. Members do not choose an owner. */
export const IncidentDialog = ({ incident, labels, canAssign, start = {}, onSaved, onClose }) => {
  const [values, setValues] = useState({ title: '', description: '', type: 'AVAILABILITY', severity: 'P2', service: '', impact: '', deployment: '', ...start, ...incident, ownerId: incident?.owner?.id || '', bugId: incident?.bug?.id || start.bugId || '' });
  const [files, setFiles] = useState([]);
  const [lists, setLists] = useState({ people: [], bugs: [] });
  useEffect(() => {
    if (!canAssign) return;
    Promise.all([usersApi.getUsers(), bugsApi.getBugs()]).then(([people, bugs]) => setLists({ people: people.filter((person) => person.is_active !== false), bugs })).catch((err) => showError(err, 'People and bug reports could not be loaded.'));
  }, [canAssign]);
  const set = (field) => (event) => setValues((prev) => ({ ...prev, [field]: event.target.value }));
  const save = async () => {
    const { title, description, type, severity, service, impact, deployment, ownerId, bugId } = values;
    const input = { title, description, type, severity, service, impact, deployment, ...(canAssign && { ownerId, bugId }) };
    await onSaved(await (incident ? incidentsApi.change(incident.id, input) : incidentsApi.report({ ...input, files })));
  };
  return (
    <FormDialog title={incident ? 'Change this incident' : 'Report an incident'} submitLabel={incident ? 'Save incident' : 'Report incident'} failure="The incident could not be saved." canSubmit={values.title.trim().length > 2} onSubmit={save} onClose={onClose}>
      <Field label="What is wrong?"><input data-autofocus required minLength={3} maxLength={200} value={values.title} onChange={set('title')} placeholder="People cannot sign in" className={FIELD} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Kind"><select value={values.type} onChange={set('type')} className={FIELD}>{Object.entries(TYPE_LABELS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>
        <SeverityField value={values.severity} onChange={set('severity')} labels={labels} />
      </div>
      {values.type === 'SECURITY' && <p className="text-xs leading-relaxed text-amber-300">Only you, the owner and the leadership can open a security incident. Do not write passwords or keys here.</p>}
      <Field label="Who or what is affected" optional><textarea rows={2} maxLength={4000} value={values.impact} onChange={set('impact')} className={FIELD} /></Field>
      <Field label="Details" optional><textarea rows={4} maxLength={8000} value={values.description} onChange={set('description')} placeholder="When did it start? What did you see?" className={FIELD} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Affected service" optional><input maxLength={120} value={values.service} onChange={set('service')} placeholder="Sign-in" className={FIELD} /></Field>
        <Field label="Related deployment" optional><input maxLength={300} value={values.deployment} onChange={set('deployment')} placeholder="Version or commit" className={FIELD} /></Field>
      </div>
      {canAssign && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Who looks after it" optional><select value={values.ownerId} onChange={set('ownerId')} className={FIELD}><option value="">Nobody yet</option>{lists.people.map(({ id, full_name: name }) => <option key={id} value={id}>{name}</option>)}</select></Field>
          <Field label="Related bug report" optional><select value={values.bugId} onChange={set('bugId')} className={FIELD}><option value="">None</option>{lists.bugs.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}</select></Field>
        </div>
      )}
      {!incident && <FilePicker files={files} onChange={setFiles} />}
    </FormDialog>
  );
};

const NEXT = { DETECTED: 'INVESTIGATING', INVESTIGATING: 'IDENTIFIED', IDENTIFIED: 'MITIGATING', MITIGATING: 'MONITORING', MONITORING: 'RESOLVED', RESOLVED: 'CLOSED', CLOSED: 'INVESTIGATING' };
export const StatusDialog = ({ incident, onSaved, onClose }) => {
  const [values, setValues] = useState({ status: NEXT[incident.status], note: '', resolution: incident.resolution });
  const set = (field) => (event) => setValues({ ...values, [field]: event.target.value });
  const choices = Object.entries(STATUS_LABELS).filter(([key]) => key !== 'DETECTED' && key !== incident.status && (key !== 'CLOSED' || incident.status === 'RESOLVED'));
  return (
    <FormDialog title="Change the status" submitLabel="Save status" failure="The status could not be saved." onSubmit={async () => onSaved(await incidentsApi.setStatus(incident.id, values))} onClose={onClose}>
      <Field label="Status"><select data-autofocus value={values.status} onChange={set('status')} className={FIELD}>{choices.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>
      {values.status === 'RESOLVED' && <Field label="How was it resolved? Write how you checked it"><textarea required rows={4} maxLength={8000} value={values.resolution} onChange={set('resolution')} className={FIELD} /></Field>}
      <Field label="Note for the timeline" optional><textarea rows={3} maxLength={4000} value={values.note} onChange={set('note')} className={FIELD} /></Field>
    </FormDialog>
  );
};

export const UpdateDialog = ({ incident, start = {}, onSaved, onClose }) => {
  const [values, setValues] = useState({ kind: 'NOTE', body: '', ...start });
  const kinds = Object.entries(UPDATE_KINDS).filter(([key]) => key !== 'STATUS' && (incident.canManage || ['NOTE', 'HYPOTHESIS'].includes(key)));
  return (
    <FormDialog title="Add to the timeline" submitLabel="Add" failure="The update could not be saved." canSubmit={Boolean(values.body.trim())} onSubmit={async () => onSaved(await incidentsApi.addUpdate(incident.id, values))} onClose={onClose}>
      <Field label="What is it?"><select value={values.kind} onChange={(e) => setValues({ ...values, kind: e.target.value })} className={FIELD}>{kinds.map(([key, { label }]) => <option key={key} value={key}>{{ NOTE: 'An update', VERIFIED: 'A finding that is verified', HYPOTHESIS: 'A guess that still has to be checked', DISPROVED: 'A guess that was ruled out' }[key] || label}</option>)}</select></Field>
      <Field label="Text"><textarea data-autofocus required rows={5} maxLength={4000} value={values.body} onChange={(e) => setValues({ ...values, body: e.target.value })} className={FIELD} /></Field>
    </FormDialog>
  );
};

export const TextDialog = ({ title, label, value, max, onSave, onClose }) => {
  const [text, setText] = useState(value);
  return <FormDialog title={title} submitLabel="Save" failure="The text could not be saved." onSubmit={() => onSave(text)} onClose={onClose}><Field label={label}><textarea data-autofocus rows={14} maxLength={max} value={text} onChange={(e) => setText(e.target.value)} className={FIELD} /></Field></FormDialog>;
};
