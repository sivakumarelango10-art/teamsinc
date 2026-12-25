import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { meetingRoomApi } from '../../api/meetingRoomApi';
import { showError } from '../../utils/notices';
import { FIELD, Field, FormDialog } from '../common/FormDialog';
import { ActionButton, Chip, PANEL, Person, PRIORITY_LABELS, QUIET, showDay } from '../workspace/ui';
import { addDays, today } from '../../utils/calendarDays';

const TASK_STATE = { COMPLETED: 'Completed', CANCELLED: 'Cancelled' };

const TaskDialog = ({ item, people, onSave, onClose }) => {
  const [values, setValues] = useState({ personId: item.owner?.id || '', deadline: item.dueOn || addDays(today(), 7), priority: 'MEDIUM' });
  const set = (field) => (event) => setValues({ ...values, [field]: event.target.value });
  return (
    <FormDialog title="Make a task" submitLabel="Create task" failure="The task could not be created." onSubmit={() => onSave(values)} onClose={onClose}>
      <p className="text-sm text-neutral-200">{item.body}</p>
      <Field label="Who does it"><select data-autofocus required value={values.personId} onChange={set('personId')} className={FIELD}><option value="">Choose a person</option>{people.map(({ id, full_name: name }) => <option key={id} value={id}>{name}</option>)}</select></Field>
      <Field label="Deadline"><input type="date" required min={today()} value={values.deadline} onChange={set('deadline')} className={FIELD} /></Field>
      <Field label="Priority"><select value={values.priority} onChange={set('priority')} className={FIELD}>{Object.entries(PRIORITY_LABELS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>
    </FormDialog>
  );
};

/** One list of a meeting: agenda, preparation, discussion, decisions, action items or open questions. */
export const MeetingItems = ({ title, kind, placeholder, room, people, profile, onChanged }) => {
  const [text, setText] = useState('');
  const [taskFor, setTaskFor] = useState(null);
  const { id } = room.meeting;
  const items = room.items.filter((item) => item.kind === kind);
  const canTick = ['AGENDA', 'PREPARATION', 'ACTION', 'QUESTION'].includes(kind);
  const isAction = kind === 'ACTION';
  const change = async (call) => { try { onChanged(await call); } catch (err) { showError(err, 'The change could not be saved.'); } };
  const [isAdding, setIsAdding] = useState(false);
  const add = async (event) => {
    event.preventDefault();
    if (isAdding) return;
    setIsAdding(true);
    try {
      onChanged(await meetingRoomApi.addItem(id, { kind, body: text }));
      setText('');
    } catch (err) {
      showError(err, 'It could not be added.');
    } finally {
      setIsAdding(false);
    }
  };
  return (
    <section className={PANEL}>
      <h2 className="border-b border-neutral-800 px-4 py-3 text-sm font-bold text-white">{title}</h2>
      <ul className="divide-y divide-neutral-900">
        {items.map((item) => {
          const isDone = item.isDone || item.task?.status === 'COMPLETED';
          return (
            <li key={item.id} className="flex flex-wrap items-start gap-x-3 gap-y-1.5 px-4 py-2.5 text-xs">
              {canTick && <input type="checkbox" checked={isDone} disabled={Boolean(item.task)} onChange={(e) => change(meetingRoomApi.changeItem(id, item.id, { isDone: e.target.checked }))} aria-label={`Done: ${item.body}`} className="mt-0.5 h-4 w-4 shrink-0 accent-white" />}
              <span className={`min-w-0 flex-1 basis-40 whitespace-pre-wrap break-words leading-relaxed ${isDone ? 'text-neutral-400 line-through' : 'text-neutral-100'}`}>{item.body}</span>
              {item.owner && <Person person={item.owner} />}{item.dueOn && <span className="text-neutral-400">by {showDay(item.dueOn, 'd MMM')}</span>}
              {item.origin === 'AI' && <Chip>Suggested by AI</Chip>}
              {item.task ? <Chip tone={item.task.status === 'COMPLETED' ? 'good' : 'info'}>Task{TASK_STATE[item.task.status] ? `: ${TASK_STATE[item.task.status]}` : ''}</Chip> : item.taskId ? <Chip>Task</Chip>
                : isAction && room.canCreateTasks && !isDone && <button type="button" className="font-semibold text-sky-300 hover:underline" onClick={() => setTaskFor(item)}>Make a task</button>}
              {(room.canOrganise || item.createdBy === profile?.id) && <ActionButton className="rounded p-0.5 text-neutral-400 hover:text-white" aria-label={`Remove: ${item.body}`} failure="It could not be removed." onAction={async () => onChanged(await meetingRoomApi.removeItem(id, item.id))}><Trash2 className="h-3.5 w-3.5" /></ActionButton>}
            </li>
          );
        })}
      </ul>
      <form onSubmit={add} className="flex gap-2 p-3">
        <input value={text} maxLength={1000} onChange={(e) => setText(e.target.value)} aria-label={`Add to: ${title}`} placeholder={placeholder} className={`${FIELD} text-xs`} />
        <button type="submit" disabled={!text.trim()} className={QUIET}>Add</button>
      </form>
      {taskFor && <TaskDialog item={taskFor} people={people} onSave={async (values) => onChanged(await meetingRoomApi.makeTask(id, taskFor.id, values))} onClose={() => setTaskFor(null)} />}
    </section>
  );
};
