import React, { useState } from 'react';
import { timeApi } from '../../api/timeApi';
import { readHours, showHours } from '../../utils/calendarDays';
import { CheckField, FIELD, Field, FormDialog } from '../common/FormDialog';

/** What the time was for: 'task:<id>', 'project:<id>' or nothing. */
export const TargetSelect = ({ value, onChange, targets, className = FIELD, label }) => (
  <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className={className}>
    <option value="">Other work</option>
    {targets.tasks.length > 0 && <optgroup label="My open tasks">{targets.tasks.map(({ id, title, project }) => <option key={id} value={`task:${id}`}>{title}{project ? ` (${project.name})` : ''}</option>)}</optgroup>}
    {targets.projects.length > 0 && <optgroup label="Projects">{targets.projects.map(({ id, name }) => <option key={id} value={`project:${id}`}>{name}</option>)}</optgroup>}
  </select>
);
export const readTarget = (value) => { const [kind, id] = value.split(':'); return { taskId: kind === 'task' ? id : null, projectId: kind === 'project' ? id : null }; };

export const EntryDialog = ({ entry, day, today, targets, onSaved, onClose }) => {
  const [values, setValues] = useState({ target: entry?.taskId ? `task:${entry.taskId}` : entry?.projectId ? `project:${entry.projectId}` : '', workDate: entry?.workDate || day, time: entry ? showHours(entry.seconds) : '', description: entry?.description || '', isBillable: entry?.isBillable || false });
  const set = (field, value) => setValues((prev) => ({ ...prev, [field]: value }));
  const seconds = readHours(values.time);
  // A finished task is not in the list any more, but its entry keeps it.
  const known = entry?.taskId && !targets.tasks.some(({ id }) => id === entry.taskId) ? { ...targets, tasks: [{ id: entry.taskId, title: entry.taskTitle || 'A finished task' }, ...targets.tasks] } : targets;
  return (
    <FormDialog title={entry ? 'Change time' : 'Add time'} submitLabel="Save" failure="The time could not be saved." canSubmit={Boolean(seconds)} onClose={onClose}
      onSubmit={async () => { await timeApi.saveEntry(entry?.id, { ...values, ...readTarget(values.target), seconds }); await onSaved(); }}>
      <Field label="What for"><TargetSelect value={values.target} onChange={(value) => set('target', value)} targets={known} /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Day"><input type="date" required max={today} value={values.workDate} onChange={(e) => set('workDate', e.target.value)} className={FIELD} /></Field>
        <Field label="Time"><input data-autofocus required placeholder="1:30 or 1.5" inputMode="text" value={values.time} onChange={(e) => set('time', e.target.value)} aria-invalid={Boolean(values.time) && !seconds} className={FIELD} /></Field>
      </div>
      {values.time && !seconds && <p className="text-xs text-amber-300">Write it as 1:30, 1.5 or 90 min.</p>}
      <Field label="Description" optional><textarea rows={3} maxLength={1000} value={values.description} onChange={(e) => set('description', e.target.value)} className={FIELD} /></Field>
      <CheckField label="Billable" hint="Can be charged to a customer" checked={values.isBillable} onChange={(value) => set('isBillable', value)} />
    </FormDialog>
  );
};

export const ReasonDialog = ({ title, text, submitLabel, label, required, onSubmit, onClose }) => {
  const [reason, setReason] = useState('');
  return (
    <FormDialog title={title} submitLabel={submitLabel} failure="It could not be sent." canSubmit={!required || Boolean(reason.trim())} onSubmit={() => onSubmit(reason)} onClose={onClose}>
      <p className="text-xs leading-relaxed text-neutral-300">{text}</p>
      <Field label={label} optional={!required}><textarea data-autofocus rows={3} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} className={FIELD} /></Field>
    </FormDialog>
  );
};
