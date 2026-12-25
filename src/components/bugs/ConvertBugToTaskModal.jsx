import React, { useEffect, useRef, useState } from 'react';
import { Bot, Loader2 } from 'lucide-react';
import { format, addDays } from 'date-fns';
import { usersApi } from '../../api/usersApi';
import { departmentsApi } from '../../api/departmentsApi';
import { bugsApi, describeBugForTask } from '../../api/bugsApi';
import { geminiApi } from '../../api/geminiApi';
import { AiChoice } from '../ai/AiPicker';
import { useAuth } from '../../hooks/useAuth';
import { ErrorState } from '../common/ErrorState';
import { describeError, showNotice } from '../../utils/notices';
import { FIELD, Field, FormDialog } from '../common/FormDialog';

const TASK_PRIORITIES = { CRITICAL: 'URGENT', HIGH: 'HIGH', MEDIUM: 'MEDIUM', LOW: 'LOW' };

const personOption = (person) => <option key={person.id} value={person.id}>{person.full_name}</option>;

const ConvertBugToTaskModal = ({ bug, onClose, onSuccess }) => {
  const { profile } = useAuth();
  const [task, setTask] = useState({
    title: `[BUG FIX] ${bug.title}`,
    description: describeBugForTask(bug),
    assigned_to: '',
    department_id: '',
    priority: TASK_PRIORITIES[bug.severity] || 'MEDIUM',
    deadline: format(addDays(new Date(), 2), 'yyyy-MM-dd')
  });
  const [options, setOptions] = useState({ people: [], departments: [], memberships: {} });
  const [triage, setTriage] = useState({ isLoading: true });
  const [loadError, setLoadError] = useState('');
  const change = (values) => setTask((prev) => ({ ...prev, ...values }));

  const activeMembersOf = (departmentId, memberships) => (memberships[departmentId] || []).filter((person) => person.is_active);

  const suggest = async ({ departments, memberships }, isCurrent = () => true) => {
    setTriage({ isLoading: true });
    try {
      const { department, rootCauseSummary } = await geminiApi.classifyAndRouteBug({
        bugTitle: bug.title, bugDescription: bug.description, stepsToReproduce: bug.steps_to_reproduce, departments, severity: bug.severity
      });
      if (!isCurrent()) return;
      setTriage({ department, cause: rootCauseSummary });
      // What somebody chose while the AI was thinking stays.
      setTask((prev) => ({
        ...prev,
        department_id: prev.department_id || department?.id || '',
        assigned_to: prev.assigned_to || (!prev.department_id && activeMembersOf(department?.id, memberships)[0]?.id) || ''
      }));
    } catch (error) {
      const fallback = 'The AI could not suggest a department. Choose the person yourself.';
      console.error(fallback, error);
      if (isCurrent()) setTriage({ error: describeError(error, fallback) });
    }
  };

  const isShown = useRef(true);
  const load = async () => {
    setLoadError('');
    setTriage({ isLoading: true });
    try {
      const [people, departments, memberships] = await Promise.all([
        usersApi.getUsers(), departmentsApi.getDepartments(), departmentsApi.getAllDepartmentMemberships()
      ]);
      if (!isShown.current) return;
      setOptions({ people: people.filter((person) => person.is_active), departments, memberships });
      await suggest({ departments, memberships }, () => isShown.current);
    } catch (error) {
      const fallback = 'People and departments could not be loaded.';
      console.error(fallback, error);
      if (isShown.current) setLoadError(describeError(error, fallback));
    }
  };
  useEffect(() => {
    isShown.current = true;
    load();
    return () => { isShown.current = false; };
    // Only opening the dialog asks the AI; a refreshed bug list must not ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const recommended = activeMembersOf(task.department_id, options.memberships);
  const others = options.people.filter((person) => !recommended.some(({ id }) => id === person.id));

  const submit = async () => {
    await bugsApi.convertBugToTask(bug.id, { ...task, department_id: task.department_id || null, assigned_by: profile.id });
    showNotice('The task was created and the bug is now in progress.');
    onSuccess?.();
  };

  return (
    <FormDialog title="Turn the bug into a task" submitLabel="Create task" failure="The task could not be created." canSubmit={Boolean(task.title.trim() && task.assigned_to && task.deadline)} onSubmit={submit} onClose={onClose}>
      {loadError && <ErrorState onRetry={load}>{loadError}</ErrorState>}
      <div aria-live="polite" className={`flex items-start gap-2.5 rounded-xl border border-neutral-800 bg-neutral-900/60 p-3 text-xs text-neutral-300${loadError ? ' hidden' : ''}`}>
        {triage.isLoading ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : <Bot className="h-4 w-4 shrink-0" />}
        <span className="min-w-0 space-y-1">
          {triage.isLoading && <span className="block">Looking for the right department</span>}
          {triage.error && <span className="block">{triage.error}</span>}
          {!triage.isLoading && !triage.error && <span className="block font-semibold text-white">{triage.department ? `The AI suggests ${triage.department.name}` : 'The AI found no matching department'}</span>}
          {triage.cause && <span className="block">{triage.cause}</span>}
        </span>
      </div>
      <div className="space-y-2">
        <AiChoice disabled={triage.isLoading} />
        {!triage.isLoading && options.departments.length > 0 && <button type="button" onClick={() => suggest(options)} className="text-xs font-semibold text-white underline underline-offset-4">Ask the AI again</button>}
      </div>
      <Field label="Title"><input required maxLength={200} value={task.title} onChange={(e) => change({ title: e.target.value })} className={FIELD} /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Department" optional>
          <select value={task.department_id} onChange={(e) => change({ department_id: e.target.value, assigned_to: activeMembersOf(e.target.value, options.memberships)[0]?.id || task.assigned_to })} className={FIELD}>
            <option value="">No department</option>
            {options.departments.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </Field>
        <Field label="Assign to">
          <select required value={task.assigned_to} onChange={(e) => change({ assigned_to: e.target.value })} className={FIELD}>
            <option value="">Choose a person</option>
            {recommended.length > 0 && <optgroup label="In this department">{recommended.map(personOption)}</optgroup>}
            {recommended.length > 0 ? <optgroup label="Everyone else">{others.map(personOption)}</optgroup> : others.map(personOption)}
          </select>
        </Field>
        <Field label="Priority">
          <select value={task.priority} onChange={(e) => change({ priority: e.target.value })} className={FIELD}>
            <option value="LOW">Low</option>
            <option value="MEDIUM">Medium</option>
            <option value="HIGH">High</option>
            <option value="URGENT">Urgent</option>
          </select>
        </Field>
        <Field label="Deadline"><input type="date" required value={task.deadline} onChange={(e) => change({ deadline: e.target.value })} className={FIELD} /></Field>
      </div>
      <Field label="Description" optional><textarea rows={4} value={task.description} onChange={(e) => change({ description: e.target.value })} className={FIELD} /></Field>
    </FormDialog>
  );
};

export default ConvertBugToTaskModal;
