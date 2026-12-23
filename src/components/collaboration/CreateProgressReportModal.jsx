import React, { useState } from 'react';
import { collaborationApi } from '../../api/collaborationApi';
import { useAuth } from '../../hooks/useAuth';
import { TASK_STATUSES } from '../../utils/projectMetrics';
import { CheckField, Field, FIELD, FormDialog } from '../common/FormDialog';
import { useOpenTasks } from './useOpenTasks';

const DETAILS = [
  ['work_completed', 'Done so far'],
  ['work_in_progress', 'In progress'],
  ['next_steps', 'Next steps'],
  ['blockers', 'What is in the way?'],
  ['assistance_required', 'What help do you need?']
];
const progressOf = (task) => ({ status: task?.status || 'TODO', progress_percentage: task?.progress_percentage || 0 });

/** Reports progress on `task`, or on one the person chooses. */
const CreateProgressReportModal = ({ chat, task: fixedTask = null, onClose, onCreated }) => {
  const { profile, isFounder, isAdmin, isFoundingAdvisor } = useAuth();
  const tasks = useOpenTasks({ assignedTo: isFounder || isAdmin || isFoundingAdvisor ? undefined : profile.id, enabled: !fixedTask });
  const [report, setReport] = useState({ task_id: fixedTask?.id || '', summary: '', expected_completion_date: '', update_task_status: true, ...progressOf(fixedTask) });
  const [postsCard, setPostsCard] = useState(Boolean(chat));
  const change = (values) => setReport((prev) => ({ ...prev, ...values }));
  const chooseTask = (id) => change({ task_id: id, ...progressOf(tasks.find((task) => task.id === id)) });

  const submit = async () => onCreated(await collaborationApi.submitProgressReport({ ...chat, ...report }), postsCard);

  return (
    <FormDialog title="Report progress" submitLabel="Send report" failure="The report could not be sent." canSubmit={Boolean(report.task_id && report.summary.trim())} onSubmit={submit} onClose={onClose}>
      {fixedTask
        ? <p className="text-sm font-semibold text-white">{fixedTask.title}</p>
        : (
          <Field label="Task">
            <select required value={report.task_id} onChange={(e) => chooseTask(e.target.value)} className={FIELD}>
              <option value="">Choose a task</option>
              {tasks.map((task) => <option key={task.id} value={task.id}>{task.title}{task.assignee ? ` (${task.assignee.full_name})` : ''}</option>)}
            </select>
          </Field>
        )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Status">
          <select value={report.status} onChange={(e) => change({ status: e.target.value })} className={FIELD}>
            {TASK_STATUSES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
        </Field>
        <Field label={`Progress: ${report.status === 'COMPLETED' ? 100 : report.progress_percentage}%`}>
          <input type="range" min="0" max="100" step="5" disabled={report.status === 'COMPLETED'} value={report.status === 'COMPLETED' ? 100 : report.progress_percentage} onChange={(e) => change({ progress_percentage: Number(e.target.value) })} className="h-10 w-full cursor-pointer accent-white" />
        </Field>
      </div>
      <Field label="Summary"><textarea required rows={2} maxLength={4000} value={report.summary} onChange={(e) => change({ summary: e.target.value })} className={`${FIELD} resize-none`} /></Field>
      {DETAILS.map(([name, label]) => (
        <Field key={name} label={label} optional><textarea rows={2} maxLength={4000} value={report[name] || ''} onChange={(e) => change({ [name]: e.target.value })} className={`${FIELD} resize-none`} /></Field>
      ))}
      <Field label="Expected to be finished on" optional><input type="date" value={report.expected_completion_date} onChange={(e) => change({ expected_completion_date: e.target.value })} className={FIELD} /></Field>
      <CheckField label="Update the task" hint="Sets the task to this status and progress." checked={report.update_task_status} onChange={(checked) => change({ update_task_status: checked })} />
      {chat && <CheckField label="Post it in this chat" checked={postsCard} onChange={setPostsCard} />}
    </FormDialog>
  );
};

export default CreateProgressReportModal;
