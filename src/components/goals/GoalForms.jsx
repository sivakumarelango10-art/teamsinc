import React, { useEffect, useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { departmentsApi } from '../../api/departmentsApi';
import { goalsApi } from '../../api/goalsApi';
import { projectsApi } from '../../api/projectsApi';
import { tasksApi } from '../../api/tasksApi';
import { usersApi } from '../../api/usersApi';
import { useAuth } from '../../hooks/useAuth';
import { today } from '../../utils/calendarDays';
import { showError } from '../../utils/notices';
import { toDayString } from '../../utils/projectMetrics';
import { FIELD, Field, FormDialog } from '../common/FormDialog';
import { PRIORITY_LABELS, QUIET, showDay } from '../workspace/ui';
import { CONFIDENCE, KINDS, LEVEL_LABELS } from './goalText';

const quarter = (step) => { const now = new Date(); const first = Math.floor(now.getMonth() / 3) * 3 + step * 3; return [toDayString(new Date(now.getFullYear(), first, 1)), toDayString(new Date(now.getFullYear(), first + 3, 0))]; };
const PERIODS = [['This quarter', () => quarter(0)], ['Next quarter', () => quarter(1)], ['This year', () => { const year = new Date().getFullYear(); return [`${year}-01-01`, `${year}-12-31`]; }]];
const EMPTY_RESULT = { title: '', kind: 'NUMERIC', start: '', target: '', unit: '', steps: [''], projectId: '', taskIds: [], weight: 1 };

const useChoices = () => {
  const [choices, setChoices] = useState({ people: [], departments: [], projects: [], tasks: [] });
  useEffect(() => {
    Promise.all([usersApi.getUsers(), departmentsApi.getDepartments(), projectsApi.getProjects(), tasksApi.getTasks()])
      .then(([people, departments, projects, tasks]) => setChoices({ people: people.filter((person) => person.is_active !== false), departments, projects, tasks: tasks.filter(({ status }) => status !== 'CANCELLED') }))
      .catch((err) => showError(err, 'People, departments, projects and tasks could not be loaded.'));
  }, []);
  return choices;
};

/** How one key result is measured. `isNew` is false when it exists: then the way of measuring stays. */
const ResultFields = ({ value, onChange, choices, isNew = true }) => {
  const set = (field) => (event) => onChange({ ...value, [field]: event.target.value });
  const [search, setSearch] = useState('');
  const tasks = choices.tasks.filter(({ id, title }) => value.taskIds.includes(id) || (search && title.toLowerCase().includes(search.toLowerCase()))).slice(0, 30);
  return (
    <div className="space-y-3">
      <Field label="Key result"><input required maxLength={200} value={value.title} onChange={set('title')} placeholder="Answers to support questions within 4 hours" className={FIELD} /></Field>
      {isNew && <Field label="How it is measured"><select value={value.kind} onChange={set('kind')} className={FIELD}>{Object.entries(KINDS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>}
      {value.kind === 'NUMERIC' && (
        <div className="grid grid-cols-3 gap-2">
          <Field label="From"><input type="number" step="any" value={value.start} onChange={set('start')} placeholder="0" className={FIELD} /></Field>
          <Field label="To"><input type="number" step="any" required value={value.target} onChange={set('target')} className={FIELD} /></Field>
          <Field label="Unit"><input maxLength={20} value={value.unit} onChange={set('unit')} placeholder="hours" className={FIELD} /></Field>
        </div>
      )}
      {value.kind === 'PERCENT' && <Field label="Target in percent" optional><input type="number" min={1} max={100} value={value.target} onChange={set('target')} placeholder="100" className={FIELD} /></Field>}
      {value.kind === 'STEPS' && (
        <fieldset className="space-y-2"><legend className="mb-1.5 text-xs font-semibold text-neutral-300">Steps</legend>
          {value.steps.map((step, index) => (
            <div key={index} className="flex gap-2">
              <input required maxLength={200} value={step.title ?? step} aria-label={`Step ${index + 1}`} onChange={(e) => onChange({ ...value, steps: value.steps.map((item, i) => (i === index ? { isDone: item.isDone, title: e.target.value } : item)) })} className={FIELD} />
              {value.steps.length > 1 && <button type="button" aria-label={`Remove step ${index + 1}`} onClick={() => onChange({ ...value, steps: value.steps.filter((_, i) => i !== index) })} className="rounded-lg p-2 text-neutral-400 hover:text-white"><X className="h-4 w-4" /></button>}
            </div>
          ))}
          <button type="button" className={QUIET} onClick={() => onChange({ ...value, steps: [...value.steps, ''] })}><Plus className="h-3.5 w-3.5" /> Add a step</button>
        </fieldset>
      )}
      {value.kind === 'PROJECT' && <Field label="Project"><select required value={value.projectId || ''} onChange={set('projectId')} className={FIELD}><option value="">Choose</option>{choices.projects.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>}
      {value.kind === 'TASKS' && (
        <fieldset className="space-y-2"><legend className="mb-1.5 text-xs font-semibold text-neutral-300">Tasks ({value.taskIds.length} chosen)</legend>
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search your tasks" placeholder="Search your tasks" className={FIELD} />
          <div className="max-h-44 space-y-1 overflow-y-auto">{tasks.map(({ id, title }) => <label key={id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-neutral-200 hover:bg-neutral-900"><input type="checkbox" checked={value.taskIds.includes(id)} onChange={(e) => onChange({ ...value, taskIds: e.target.checked ? [...value.taskIds, id] : value.taskIds.filter((item) => item !== id) })} className="h-4 w-4 accent-white" />{title}</label>)}</div>
        </fieldset>
      )}
      <Field label="Weight, compared with the other key results"><input type="number" min={1} max={10} value={value.weight} onChange={set('weight')} className={FIELD} /></Field>
    </div>
  );
};

export const GoalDialog = ({ goal, goals, onSaved, onClose }) => {
  const { profile, isFounder, isAdmin } = useAuth();
  const canManage = isFounder || isAdmin;
  const choices = useChoices();
  const [values, setValues] = useState(() => ({
    title: '', description: '', level: 'INDIVIDUAL', priority: 'MEDIUM', visibility: 'WORKSPACE', startsOn: today(), targetOn: quarter(0)[1],
    ...goal, ownerId: goal?.owner?.id || profile.id, departmentId: goal?.department?.id || '', projectId: goal?.project?.id || '', parentId: goal?.parentId || ''
  }));
  const [results, setResults] = useState([]);
  const set = (field) => (event) => setValues((prev) => ({ ...prev, [field]: event.target.value }));
  const levels = Object.keys(LEVEL_LABELS);
  const myDepartments = choices.departments.filter((item) => canManage || item.manager_id === profile.id || item.id === goal?.department?.id);
  const above = useMemo(() => goals.filter((item) => item.status === 'ACTIVE' && item.id !== goal?.id && levels.indexOf(item.level) < levels.indexOf(values.level)), [goals, goal, values.level]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => onSaved(await goalsApi.saveGoal(goal?.id, { ...values, results: goal ? undefined : results }));
  return (
    <FormDialog title={goal ? 'Change this goal' : 'New goal'} submitLabel={goal ? 'Save goal' : 'Create goal'} failure="The goal could not be saved." canSubmit={values.title.trim().length > 2} onSubmit={save} onClose={onClose}>
      <Field label="What do you want to reach?"><input data-autofocus required minLength={3} maxLength={200} value={values.title} onChange={set('title')} className={FIELD} /></Field>
      <Field label="Why it matters" optional><textarea rows={3} maxLength={4000} value={values.description} onChange={set('description')} className={FIELD} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="For"><select value={values.level} onChange={set('level')} className={FIELD}>{levels.filter((level) => canManage || level !== 'ORGANIZATION').map((level) => <option key={level} value={level}>{LEVEL_LABELS[level]}</option>)}</select></Field>
        <Field label="Who looks after it"><select value={values.ownerId} onChange={set('ownerId')} className={FIELD}>{choices.people.map(({ id, full_name: name }) => <option key={id} value={id}>{name}</option>)}</select></Field>
        <Field label="Department" optional={values.level !== 'DEPARTMENT'}><select required={values.level === 'DEPARTMENT'} value={values.departmentId} onChange={set('departmentId')} className={FIELD}><option value="">None</option>{(values.level === 'INDIVIDUAL' ? choices.departments : myDepartments).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>
        <Field label="Project" optional><select value={values.projectId} onChange={set('projectId')} className={FIELD}><option value="">None</option>{choices.projects.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>
        <Field label="First day"><input type="date" required value={values.startsOn} onChange={set('startsOn')} className={FIELD} /></Field>
        <Field label="Target date"><input type="date" required min={values.startsOn} value={values.targetOn} onChange={set('targetOn')} className={FIELD} /></Field>
      </div>
      <div className="flex flex-wrap gap-2">{PERIODS.map(([name, days]) => <button key={name} type="button" className={QUIET} onClick={() => { const [startsOn, targetOn] = days(); setValues((prev) => ({ ...prev, startsOn, targetOn })); }}>{name}</button>)}</div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Priority"><select value={values.priority} onChange={set('priority')} className={FIELD}>{Object.entries(PRIORITY_LABELS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>
        <Field label="Who can see it"><select value={values.visibility} onChange={set('visibility')} className={FIELD}><option value="WORKSPACE">Everybody in the workspace</option><option value="DEPARTMENT">The department and the leadership</option><option value="PRIVATE">Owner, manager and Founder</option></select></Field>
      </div>
      {above.length > 0 && <Field label="Helps to reach" optional><select value={values.parentId} onChange={set('parentId')} className={FIELD}><option value="">No other goal</option>{above.map(({ id, title, level }) => <option key={id} value={id}>{LEVEL_LABELS[level]}: {title}</option>)}</select></Field>}
      {!goal && (
        <div className="space-y-4">
          {results.map((result, index) => (
            <div key={index} className="rounded-xl border border-neutral-800 p-3.5">
              <ResultFields value={result} choices={choices} onChange={(next) => setResults(results.map((item, i) => (i === index ? next : item)))} />
              <button type="button" onClick={() => setResults(results.filter((_, i) => i !== index))} className="mt-3 text-xs font-semibold text-red-300 hover:underline">Remove this key result</button>
            </div>
          ))}
          <button type="button" className={QUIET} onClick={() => setResults([...results, EMPTY_RESULT])}><Plus className="h-3.5 w-3.5" /> Add a key result</button>
          <p className="text-xs leading-relaxed text-neutral-400">A key result shows whether the goal is reached. Without one the goal stays at 0%.</p>
        </div>
      )}
    </FormDialog>
  );
};

export const ResultDialog = ({ goal, result, onSaved, onClose }) => {
  const choices = useChoices();
  const [value, setValue] = useState(() => (result ? { ...EMPTY_RESULT, ...result, taskIds: result.tasks.map(({ id }) => id) } : EMPTY_RESULT));
  return <FormDialog title={result ? 'Change this key result' : 'New key result'} submitLabel="Save key result" failure="The key result could not be saved." onSubmit={async () => onSaved(await goalsApi.saveResult(goal.id, result?.id, value))} onClose={onClose}><ResultFields value={value} onChange={setValue} choices={choices} isNew={!result} /></FormDialog>;
};

const isTyped = ({ kind }) => !['TASKS', 'PROJECT'].includes(kind);
const startOf = (result) => ({ value: String(result.current), isDone: result.current >= 1, done: result.steps.flatMap((step, index) => (step.isDone ? [index] : [])) });
const ValueField = ({ result, value, onChange }) => {
  if (result.kind === 'DONE') return <label className="flex items-center gap-2 text-xs text-neutral-200"><input type="checkbox" checked={value.isDone} onChange={(e) => onChange({ ...value, isDone: e.target.checked })} className="h-4 w-4 accent-white" /> {result.title}</label>;
  if (result.kind === 'STEPS') {
    return <fieldset className="space-y-1.5"><legend className="mb-1.5 text-xs font-semibold text-neutral-300">{result.title}</legend>{result.steps.map((step, index) => <label key={index} className="flex items-center gap-2 text-xs text-neutral-200"><input type="checkbox" checked={value.done.includes(index)} onChange={(e) => onChange({ ...value, done: e.target.checked ? [...value.done, index] : value.done.filter((item) => item !== index) })} className="h-4 w-4 accent-white" /> {step.title}</label>)}</fieldset>;
  }
  return <Field label={`${result.title} (target ${result.target}${result.kind === 'NUMERIC' ? ` ${result.unit}` : '%'})`}><input type="number" step="any" required value={value.value} onChange={(e) => onChange({ ...value, value: e.target.value })} className={FIELD} /></Field>;
};

export const ValueDialog = ({ goal, result, onSaved, onClose }) => {
  const [value, setValue] = useState(() => startOf(result));
  const [note, setNote] = useState('');
  return (
    <FormDialog title="Update this key result" submitLabel="Save value" failure="The value could not be saved." onSubmit={async () => onSaved(await goalsApi.updateResult(goal.id, result.id, { ...value, note }))} onClose={onClose}>
      <ValueField result={result} value={value} onChange={setValue} />
      <Field label="What changed" optional><input maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} className={FIELD} /></Field>
    </FormDialog>
  );
};

const QUESTIONS = [['achievements', 'What did you achieve?'], ['blockers', 'What blocks you?'], ['risks', 'What could go wrong?'], ['nextSteps', 'What is next?']];
export const CheckInDialog = ({ goal, onSaved, onClose }) => {
  const typed = goal.results.filter(isTyped);
  const [values, setValues] = useState({ confidence: goal.confidence || 'MEDIUM', achievements: '', blockers: '', risks: '', nextSteps: '' });
  const [results, setResults] = useState(() => Object.fromEntries(typed.map((result) => [result.id, startOf(result)])));
  return (
    <FormDialog title="Check in" submitLabel="Save check-in" failure="The check-in could not be saved." onSubmit={async () => onSaved(await goalsApi.checkIn(goal.id, { ...values, results: typed.map(({ id }) => ({ id, ...results[id] })) }))} onClose={onClose}>
      {typed.map((result) => <ValueField key={result.id} result={result} value={results[result.id]} onChange={(next) => setResults((prev) => ({ ...prev, [result.id]: next }))} />)}
      <Field label={`Will you reach it by ${showDay(goal.targetOn)}?`}><select value={values.confidence} onChange={(e) => setValues({ ...values, confidence: e.target.value })} className={FIELD}>{Object.entries(CONFIDENCE).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}</select></Field>
      {QUESTIONS.map(([key, label]) => <Field key={key} label={label} optional><textarea rows={2} maxLength={2000} value={values[key]} onChange={(e) => setValues({ ...values, [key]: e.target.value })} className={FIELD} /></Field>)}
      <p className="text-xs leading-relaxed text-neutral-400">The progress is worked out from the key results. The goal's author and the department manager hear about a blocker.</p>
    </FormDialog>
  );
};
