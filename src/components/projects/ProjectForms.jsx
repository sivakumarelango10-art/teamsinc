import React, { useState } from 'react';
import { DepartmentPicker, ProjectTeamFields } from './ProjectTeamFields';
import { EMPTY_TEAM, teamToSave } from '../../utils/projectTeam';
import { AwayHint } from '../leave/AwayHint';
import { TASK_STATUSES, toDayString } from '../../utils/projectMetrics';
import { describeError } from '../../utils/notices';
import { inputClass, labelClass, MILESTONE_STATUSES, Options, primaryButton, PRIORITIES, PROJECT_STATUSES, quietButton } from './ui';

function Field({ label, className, children }) {
  return <label className={'block ' + (className || '')}><span className={labelClass}>{label}</span>{children}</label>;
}

/** Shared state, validation and footer for the three project forms. */
function useForm(initial, validate, onSubmit) {
  const [form, setForm] = useState(initial);
  const [error, setError] = useState('');
  const bind = (name) => ({ value: form[name], onChange: (e) => setForm((prev) => ({ ...prev, [name]: e.target.value })) });
  const submit = async (event) => {
    event.preventDefault();
    const problem = validate(form);
    setError(problem || '');
    if (problem) return;
    try {
      await onSubmit(form);
    } catch (err) {
      setError(describeError(err, 'This could not be saved.'));
    }
  };
  return { form, bind, submit, error };
}

function FormShell({ state, saving, submitLabel, onCancel, children }) {
  return (
    <form onSubmit={state.submit} noValidate className="space-y-4">
      {children}
      {state.error && <p role="alert" className="rounded-xl border border-red-900/60 bg-red-950/30 p-3 text-xs text-red-300">{state.error}</p>}
      <div className="flex justify-end gap-2 border-t border-neutral-800 pt-4">
        <button type="button" onClick={onCancel} className={quietButton}>Cancel</button>
        <button type="submit" disabled={saving} className={primaryButton}>{saving ? 'Saving...' : submitLabel}</button>
      </div>
    </form>
  );
}

export function ProjectForm({ initial, departments, people, saving, onCancel, onSubmit }) {
  // A new project gets its team here. Later the team is managed in the project's Team tab.
  const [team, setTeam] = useState(EMPTY_TEAM);
  const [departmentIds, setDepartmentIds] = useState(() => (initial?.departments || []).map((d) => d.id));
  const state = useForm({
    name: initial?.name || '',
    description: initial?.description || '',
    status: initial?.status || 'PLANNING',
    priority: initial?.priority || 'MEDIUM',
    start_date: initial ? initial.start_date || '' : toDayString(new Date()),
    due_date: initial?.due_date || ''
  }, (form) => {
    if (form.name.trim().length < 2) return 'Enter a project name with at least 2 characters.';
    if (form.start_date && form.due_date && form.due_date < form.start_date) return 'The due date cannot be earlier than the start date.';
    if (!initial && team.mode === 'departments' && !team.departmentIds.length) return 'Choose at least one department, or switch to "Select by members".';
    if (!initial && team.mode === 'members' && !team.memberIds.length) return 'Choose at least one member.';
    return '';
  }, (form) => onSubmit({ ...form, ...(initial ? { department_ids: departmentIds } : teamToSave(team)), name: form.name.trim(), start_date: form.start_date || null, due_date: form.due_date || null }));
  const { bind, form } = state;

  return (
    <FormShell state={state} saving={saving} onCancel={onCancel} submitLabel={initial ? 'Save changes' : 'Create project'}>
      <Field label="Project name *"><input data-autofocus className={inputClass} maxLength={120} placeholder="e.g. Website redesign" required {...bind('name')} /></Field>
      <Field label="Description"><textarea className={inputClass} rows={3} maxLength={2000} placeholder="What is this project intended to deliver?" {...bind('description')} /></Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Status"><select className={inputClass} {...bind('status')}><Options items={PROJECT_STATUSES} /></select></Field>
        <Field label="Priority"><select className={inputClass} {...bind('priority')}><Options items={PRIORITIES} /></select></Field>
        <Field label="Start date"><input className={inputClass} type="date" {...bind('start_date')} /></Field>
        <Field label="Target completion date"><input className={inputClass} type="date" min={form.start_date || undefined} {...bind('due_date')} /></Field>
      </div>
      {initial
        ? <DepartmentPicker departments={departments} selectedIds={departmentIds} onChange={setDepartmentIds} disabled={saving} />
        : <ProjectTeamFields departments={departments} people={people} team={team} onChange={setTeam} disabled={saving} />}
    </FormShell>
  );
}

export function TaskForm({ initial, people, saving, onCancel, onSubmit }) {
  const state = useForm({
    title: initial?.title || '',
    description: initial?.description || '',
    assigned_to: initial?.assigned_to || '',
    priority: initial?.priority || 'MEDIUM',
    deadline: initial?.deadline ? String(initial.deadline).slice(0, 10) : toDayString(new Date()),
    status: initial?.status || 'TODO',
    estimated_hours: initial?.estimated_hours ?? ''
  }, (form) => {
    if (form.title.trim().length < 2) return 'Enter a task title with at least 2 characters.';
    if (!form.assigned_to || !form.deadline) return 'Choose an assignee and a due date.';
    return '';
  }, (form) => onSubmit({ ...form, title: form.title.trim(), description: form.description.trim(), estimated_hours: form.estimated_hours || null }));
  const { bind, form } = state;

  return (
    <FormShell state={state} saving={saving} onCancel={onCancel} submitLabel={initial ? 'Save changes' : 'Add task'}>
      <Field label="Task title *"><input data-autofocus className={inputClass} maxLength={160} placeholder="Describe the deliverable" {...bind('title')} /></Field>
      <Field label="Details"><textarea className={inputClass} rows={3} placeholder="Add context or acceptance criteria" {...bind('description')} /></Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Assign to *"><select className={inputClass} {...bind('assigned_to')}><option value="">Choose a team member</option>{people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></Field>
        <Field label="Priority"><select className={inputClass} {...bind('priority')}><Options items={PRIORITIES} /></select></Field>
        <Field label="Due date *"><input className={inputClass} type="date" {...bind('deadline')} /></Field>
        <Field label="Status"><select className={inputClass} {...bind('status')}><Options items={TASK_STATUSES} /></select></Field>
        <Field label="Estimated hours"><input className={inputClass} type="number" min="0.5" max="2000" step="0.5" placeholder="Optional, used for planning" {...bind('estimated_hours')} /></Field>
      </div>
      <AwayHint personId={form.assigned_to} day={form.deadline} />
    </FormShell>
  );
}

export function MilestoneForm({ initial, saving, onCancel, onSubmit }) {
  const state = useForm({
    title: initial?.title || '',
    description: initial?.description || '',
    due_date: initial?.due_date || '',
    status: initial?.status || 'PENDING'
  }, (form) => (form.title.trim().length < 2 ? 'Enter a milestone title with at least 2 characters.' : ''),
  (form) => onSubmit({ ...form, title: form.title.trim(), description: form.description.trim(), due_date: form.due_date || null }));
  const { bind } = state;

  return (
    <FormShell state={state} saving={saving} onCancel={onCancel} submitLabel={initial ? 'Save changes' : 'Add milestone'}>
      <Field label="Milestone title *"><input data-autofocus className={inputClass} maxLength={140} placeholder="e.g. Design approval" {...bind('title')} /></Field>
      <Field label="Description"><textarea className={inputClass} rows={3} placeholder="What marks this milestone as complete?" {...bind('description')} /></Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Target date"><input className={inputClass} type="date" {...bind('due_date')} /></Field>
        <Field label="Status"><select className={inputClass} {...bind('status')}><Options items={MILESTONE_STATUSES} /></select></Field>
      </div>
    </FormShell>
  );
}
