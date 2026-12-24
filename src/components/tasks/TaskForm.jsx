import React, { useState } from 'react';
import { format } from 'date-fns';
import { TASK_STATUSES } from '../../utils/projectMetrics';
import { FIELD, Field, FormDialog } from '../common/FormDialog';
import { AwayHint } from '../leave/AwayHint';

const TaskDialog = ({ onClose, onSubmit, initialData, members, departments, currentUserId }) => {
  const [task, setTask] = useState(() => ({
    title: initialData?.title || '',
    description: initialData?.description || '',
    assigned_to: initialData?.assigned_to || '',
    department_id: initialData?.department_id || '',
    priority: initialData?.priority || 'MEDIUM',
    deadline: initialData?.deadline || format(new Date(), 'yyyy-MM-dd'),
    status: initialData?.status || 'TODO',
    estimated_hours: initialData?.estimated_hours ?? ''
  }));
  const change = (name) => (event) => setTask((prev) => ({ ...prev, [name]: event.target.value }));
  const isEditing = Boolean(initialData?.id);

  const people = members.filter((person) => person.is_active !== false);
  // The person a task already belongs to stays selectable, whatever their role is now.
  const assignee = initialData?.assignee;
  if (assignee && !people.some((person) => person.id === assignee.id)) people.unshift(assignee);

  return (
    <FormDialog
      title={isEditing ? 'Edit task' : 'Create a task'}
      submitLabel={isEditing ? 'Save changes' : 'Create task'}
      failure="The task could not be saved."
      canSubmit={Boolean(task.title.trim() && task.assigned_to && task.deadline)}
      onSubmit={() => onSubmit({ ...task, estimated_hours: task.estimated_hours || null, assigned_by: initialData?.assigned_by || currentUserId })}
      onClose={onClose}
    >
      <Field label="Title"><input data-autofocus required maxLength={200} value={task.title} onChange={change('title')} className={FIELD} /></Field>
      <Field label="Description" optional><textarea rows={3} placeholder="What has to be done, and how you will know it is finished" value={task.description} onChange={change('description')} className={FIELD} /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Assign to">
          <select required value={task.assigned_to} onChange={change('assigned_to')} className={FIELD}>
            <option value="">Choose a person</option>
            {people.map((person) => <option key={person.id} value={person.id}>{person.full_name}</option>)}
          </select>
        </Field>
        <Field label="Department" optional>
          <select value={task.department_id} onChange={change('department_id')} className={FIELD}>
            <option value="">No department</option>
            {departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
          </select>
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Priority">
          <select value={task.priority} onChange={change('priority')} className={FIELD}>
            <option value="LOW">Low</option>
            <option value="MEDIUM">Medium</option>
            <option value="HIGH">High</option>
            <option value="URGENT">Urgent</option>
          </select>
        </Field>
        <Field label="Status">
          <select value={task.status} onChange={change('status')} className={FIELD}>
            {TASK_STATUSES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
        </Field>
        <Field label="Deadline"><input type="date" required value={task.deadline} onChange={change('deadline')} className={FIELD} /></Field>
        <Field label="Estimated hours" optional><input type="number" min="0.5" max="2000" step="0.5" placeholder="Used for planning" value={task.estimated_hours} onChange={change('estimated_hours')} className={FIELD} /></Field>
      </div>
      <AwayHint personId={task.assigned_to} day={task.deadline} />
    </FormDialog>
  );
};

const TaskForm = ({ isOpen, ...props }) => (isOpen ? <TaskDialog {...props} /> : null);

export default TaskForm;
