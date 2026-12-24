import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { departmentsApi } from '../../api/departmentsApi';
import { projectsApi } from '../../api/projectsApi';
import { requestsApi } from '../../api/requestsApi';
import { useAuth } from '../../hooks/useAuth';
import { showError } from '../../utils/notices';
import { toDayString } from '../../utils/projectMetrics';
import { CheckField, FIELD, Field, FormDialog } from '../common/FormDialog';
import { FilePicker, PRIORITY_LABELS, QUIET } from '../workspace/ui';
import { APPROVER_KINDS } from './requestText';

const HERE = ['GENERAL', 'PROJECT_ACCESS', 'DEPARTMENT_TRANSFER'];

export const NewRequestDialog = ({ categories, initial = {}, onSaved, onClose }) => {
  const { profile } = useAuth();
  const [values, setValues] = useState({ categoryId: '', title: '', description: '', priority: 'MEDIUM', dueOn: '', projectId: '', departmentId: '', fromDepartmentId: '', ...initial });
  const [files, setFiles] = useState([]);
  const [lists, setLists] = useState({ projects: [], departments: [], mine: [] });
  const set = (field) => (event) => setValues((prev) => ({ ...prev, [field]: event.target.value }));
  const usable = categories.filter(({ kind, isActive }) => isActive && HERE.includes(kind));
  const category = usable.find(({ id }) => id === values.categoryId);

  useEffect(() => {
    Promise.all([projectsApi.getProjects(), departmentsApi.getDepartments(), departmentsApi.getUserDepartments(profile.id)])
      .then(([projects, departments, mine]) => setLists({ projects, departments, mine }))
      .catch((err) => showError(err, 'Projects and departments could not be loaded.'));
  }, [profile.id]);

  const save = async () => onSaved(await requestsApi.create({ ...values, files }));
  return (
    <FormDialog title="New request" submitLabel="Send request" failure="The request could not be sent." canSubmit={Boolean(category && values.title.trim().length > 1)} onSubmit={save} onClose={onClose}>
      <Field label="What do you need?">
        <select data-autofocus required value={values.categoryId} onChange={set('categoryId')} className={FIELD}>
          <option value="">Choose</option>
          {usable.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select>
      </Field>
      {category?.description && <p className="text-xs text-neutral-400">{category.description}</p>}
      <Field label="Title"><input required minLength={2} maxLength={200} value={values.title} onChange={set('title')} className={FIELD} /></Field>
      {category?.kind === 'PROJECT_ACCESS' && (
        <Field label="Project"><select required value={values.projectId} onChange={set('projectId')} className={FIELD}><option value="">Choose a project</option>{lists.projects.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>
      )}
      {category?.kind === 'DEPARTMENT_TRANSFER' && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Move to"><select required value={values.departmentId} onChange={set('departmentId')} className={FIELD}><option value="">Choose</option>{lists.departments.filter(({ id }) => !lists.mine.some((mine) => mine.id === id)).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>
          <Field label="Leave" optional><select value={values.fromDepartmentId} onChange={set('fromDepartmentId')} className={FIELD}><option value="">Stay in my departments</option>{lists.mine.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>
        </div>
      )}
      <Field label="Description" optional><textarea rows={5} maxLength={8000} value={values.description} onChange={set('description')} placeholder="Why you need it, and anything that helps to decide" className={FIELD} /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Priority"><select value={values.priority} onChange={set('priority')} className={FIELD}>{Object.entries(PRIORITY_LABELS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>
        <Field label="Needed by" optional><input type="date" min={toDayString(new Date())} value={values.dueOn} onChange={set('dueOn')} className={FIELD} /></Field>
      </div>
      <FilePicker files={files} onChange={setFiles} />
    </FormDialog>
  );
};

/** The steps of an approval. Used for kinds of requests and for automations. */
export const StagesField = ({ stages, onChange, people }) => {
  const change = (index, values) => onChange(stages.map((stage, i) => (i === index ? { ...stage, ...values } : stage)));
  const move = (index, by) => {
    const next = [...stages];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    onChange(next);
  };
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1.5 text-xs font-semibold text-neutral-300">Who approves, in this order</legend>
      {stages.map((stage, index) => (
        <div key={index} className="flex flex-wrap items-center gap-2 rounded-xl border border-neutral-800 p-2">
          <span className="w-5 text-center text-xs tabular-nums text-neutral-400">{index + 1}</span>
          <select aria-label={`Step ${index + 1}`} value={stage.approver} onChange={(e) => change(index, { approver: e.target.value })} className={`${FIELD} min-w-0 flex-1 basis-40`}>{APPROVER_KINDS.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select>
          {stage.approver === 'PERSON' && <select required aria-label={`Person of step ${index + 1}`} value={stage.personId || ''} onChange={(e) => change(index, { personId: e.target.value })} className={`${FIELD} min-w-0 flex-1 basis-40`}><option value="">Choose a person</option>{people.map(({ id, full_name: name }) => <option key={id} value={id}>{name}</option>)}</select>}
          <button type="button" disabled={index === 0} onClick={() => move(index, -1)} aria-label={`Move step ${index + 1} up`} className="rounded p-1.5 text-neutral-400 hover:text-white disabled:opacity-30"><ArrowUp className="h-4 w-4" /></button>
          <button type="button" disabled={index === stages.length - 1} onClick={() => move(index, 1)} aria-label={`Move step ${index + 1} down`} className="rounded p-1.5 text-neutral-400 hover:text-white disabled:opacity-30"><ArrowDown className="h-4 w-4" /></button>
          <button type="button" disabled={stages.length === 1} onClick={() => onChange(stages.filter((_, i) => i !== index))} aria-label={`Remove step ${index + 1}`} className="rounded p-1.5 text-neutral-400 hover:text-white disabled:opacity-30"><Trash2 className="h-4 w-4" /></button>
        </div>
      ))}
      {stages.length < 5 && <button type="button" onClick={() => onChange([...stages, { approver: 'ADMIN' }])} className={QUIET}><Plus className="h-3.5 w-3.5" /> Add a step</button>}
    </fieldset>
  );
};

export const CategoryDialog = ({ category, people, isFounder, onSaved, onClose }) => {
  const [values, setValues] = useState({ name: '', description: '', stages: [{ approver: 'ADMIN' }], dueDays: 5, allowSelfApproval: false, isActive: true, ...category });
  const set = (field, value) => setValues((prev) => ({ ...prev, [field]: value }));
  return (
    <FormDialog title={category ? 'Change this kind of request' : 'New kind of request'} submitLabel="Save" failure="It could not be saved." canSubmit={values.name.trim().length > 1} onSubmit={async () => { await requestsApi.saveCategory(category?.id, values); await onSaved(); }} onClose={onClose}>
      <Field label="Name"><input data-autofocus required minLength={2} maxLength={80} value={values.name} onChange={(e) => set('name', e.target.value)} className={FIELD} /></Field>
      <Field label="Description" optional><input maxLength={500} value={values.description} onChange={(e) => set('description', e.target.value)} className={FIELD} /></Field>
      <StagesField stages={values.stages} onChange={(stages) => set('stages', stages)} people={people} />
      <p className="text-xs leading-relaxed text-neutral-400">If a step has nobody, for example a department without a manager, the Founder and the Admins decide.</p>
      <Field label="Days until a decision is due"><input type="number" min={1} max={90} required value={values.dueDays} onChange={(e) => set('dueDays', e.target.value)} className={FIELD} /></Field>
      {isFounder && <CheckField label="People may approve their own requests" hint="Only for people who are approvers anyway. Leave it off for anything sensitive." checked={values.allowSelfApproval} onChange={(value) => set('allowSelfApproval', value)} />}
      <CheckField label="Can be used" checked={values.isActive} onChange={(value) => set('isActive', value)} />
    </FormDialog>
  );
};
