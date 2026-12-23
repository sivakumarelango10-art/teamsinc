import React, { useEffect, useState } from 'react';
import { collaborationApi } from '../../api/collaborationApi';
import { usersApi } from '../../api/usersApi';
import { useAuth } from '../../hooks/useAuth';
import { showError } from '../../utils/notices';
import { CheckField, Field, FIELD, FormDialog } from '../common/FormDialog';
import { useOpenTasks } from './useOpenTasks';

const HANDOVER = [
  ['work_completed', 'Done so far'],
  ['remaining_work', 'Still to do'],
  ['blockers', 'Good to know']
];

/** Asks someone to take over `task`, or one the person chooses. */
const TaskTransferModal = ({ chat, task: fixedTask = null, onClose, onCreated }) => {
  const { profile, isFounder, isAdmin } = useAuth();
  const tasks = useOpenTasks({ assignedTo: isFounder || isAdmin ? undefined : profile.id, enabled: !fixedTask });
  const [people, setPeople] = useState([]);
  const [transfer, setTransfer] = useState({ task_id: fixedTask?.id || '', to_user_id: '', reason: '' });
  const [postsCard, setPostsCard] = useState(Boolean(chat));
  const change = (name) => (event) => setTransfer((prev) => ({ ...prev, [name]: event.target.value }));

  useEffect(() => {
    usersApi.getUsers().then(setPeople).catch((error) => showError(error, 'The team could not be loaded.'));
  }, []);

  const assigneeId = (fixedTask || tasks.find((task) => task.id === transfer.task_id))?.assigned_to;
  const candidates = people.filter((person) => person.is_active && person.id !== assigneeId);
  const submit = async () => onCreated(await collaborationApi.createTransferRequest({ ...chat, ...transfer }), postsCard);

  return (
    <FormDialog title="Hand over a task" submitLabel="Send request" failure="The request could not be sent." canSubmit={Boolean(transfer.task_id && transfer.to_user_id) && transfer.reason.trim().length >= 5} onSubmit={submit} onClose={onClose}>
      <p className="text-xs text-neutral-400">The task stays with its current assignee until the other person accepts.</p>
      {fixedTask
        ? <p className="text-sm font-semibold text-white">{fixedTask.title}</p>
        : (
          <Field label="Task">
            <select required value={transfer.task_id} onChange={change('task_id')} className={FIELD}>
              <option value="">Choose a task</option>
              {tasks.map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}
            </select>
          </Field>
        )}
      <Field label="Who should take over?">
        <select required value={transfer.to_user_id} onChange={change('to_user_id')} className={FIELD}>
          <option value="">Choose a person</option>
          {candidates.map((person) => <option key={person.id} value={person.id}>{person.full_name}</option>)}
        </select>
      </Field>
      <Field label="Why?"><textarea required minLength={5} maxLength={4000} rows={2} value={transfer.reason} onChange={change('reason')} className={`${FIELD} resize-none`} /></Field>
      {HANDOVER.map(([name, label]) => (
        <Field key={name} label={label} optional><textarea rows={2} maxLength={4000} value={transfer[name] || ''} onChange={change(name)} className={`${FIELD} resize-none`} /></Field>
      ))}
      {chat && <CheckField label="Post it in this chat" checked={postsCard} onChange={setPostsCard} />}
    </FormDialog>
  );
};

export default TaskTransferModal;
