import React, { useState } from 'react';
import { Globe, Lock } from 'lucide-react';
import { collaborationApi } from '../../api/collaborationApi';
import { CheckField, Field, FIELD, FormDialog } from '../common/FormDialog';
import { filledIn, TextListField } from './TextListField';
import { useOpenTasks } from './useOpenTasks';

const VISIBILITIES = [
  { value: 'SHARED', label: 'Shared', icon: Globe },
  { value: 'PERSONAL', label: 'Only me', icon: Lock }
];

/** A note, or a checklist with `isTodo`. Written in a chat it can be posted there; `taskId` attaches it to a task. */
const CreateNoteModal = ({ chat, taskId: fixedTaskId = null, isTodo = false, onClose, onCreated }) => {
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [items, setItems] = useState(isTodo ? ['', ''] : []);
  const [taskId, setTaskId] = useState(fixedTaskId || '');
  const [visibility, setVisibility] = useState('SHARED');
  const [postsCard, setPostsCard] = useState(Boolean(chat));
  const tasks = useOpenTasks({ enabled: !fixedTaskId });

  const create = async () => {
    const note = await collaborationApi.createNote({
      ...chat, title: title.trim(), content: content.trim(), visibility, task_id: taskId || null, todo_items: filledIn(items)
    });
    onCreated(note, postsCard && visibility === 'SHARED');
  };

  return (
    <FormDialog title={isTodo ? 'Create a to-do list' : 'Write a note'} submitLabel="Save" failure="The note could not be saved." canSubmit={Boolean(title.trim()) && (!isTodo || filledIn(items).length > 0)} onSubmit={create} onClose={onClose}>
      <Field label="Title"><input data-autofocus required maxLength={240} value={title} onChange={(e) => setTitle(e.target.value)} className={FIELD} /></Field>
      {isTodo
        ? <TextListField label="To do" itemLabel="Item" items={items} onChange={setItems} max={100} />
        : <Field label="Note"><textarea rows={5} maxLength={20000} value={content} onChange={(e) => setContent(e.target.value)} className={`${FIELD} resize-none`} /></Field>}
      {!fixedTaskId && (
        <Field label="About a task" optional>
          <select value={taskId} onChange={(e) => setTaskId(e.target.value)} className={FIELD}>
            <option value="">No task</option>
            {tasks.map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}
          </select>
        </Field>
      )}
      <fieldset>
        <legend className="mb-1.5 text-xs font-semibold text-neutral-300">Who can see it?</legend>
        <div className="grid grid-cols-2 gap-2">
          {VISIBILITIES.map(({ value, label, icon: Icon }) => (
            <label key={value} className="flex cursor-pointer items-center gap-2 rounded-xl border border-neutral-800 bg-neutral-900 p-3 text-xs font-semibold text-neutral-300 transition has-[:checked]:border-white has-[:checked]:text-white has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-white">
              <input type="radio" name="visibility" value={value} checked={visibility === value} onChange={() => setVisibility(value)} className="sr-only" />
              <Icon className="h-4 w-4" /> {label}
            </label>
          ))}
        </div>
      </fieldset>
      {chat && visibility === 'SHARED' && <CheckField label="Post it in this chat" checked={postsCard} onChange={setPostsCard} />}
    </FormDialog>
  );
};

export default CreateNoteModal;
