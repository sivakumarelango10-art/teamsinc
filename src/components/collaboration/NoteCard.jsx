import React, { useState } from 'react';
import { CheckSquare, FileText } from 'lucide-react';
import { collaborationApi } from '../../api/collaborationApi';
import { showError } from '../../utils/notices';
import { CardFrame, ProgressBar } from './CardFrame';
import { useLiveCard } from './useLiveCard';

const NoteCard = ({ note: copy, onOpenTask }) => {
  const [note, setNote] = useLiveCard(copy, collaborationApi.getNote);
  const [savingId, setSavingId] = useState(null);
  const items = note.todo_items || [];
  const done = items.filter((item) => item.is_completed).length;

  const toggle = async (item) => {
    const check = (isCompleted) => setNote((prev) => ({
      ...prev, todo_items: prev.todo_items.map((row) => (row.id === item.id ? { ...row, is_completed: isCompleted } : row))
    }));
    check(!item.is_completed);
    setSavingId(item.id);
    try {
      await collaborationApi.toggleTodoItem(item.id, !item.is_completed);
    } catch (error) {
      check(item.is_completed);
      showError(error, 'The item could not be changed.');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <CardFrame
      icon={items.length ? CheckSquare : FileText}
      kind={`${items.length ? 'To-do list' : 'Note'}${note.visibility === 'PERSONAL' ? ', only visible to you' : ''}`}
      title={note.title}
      author={note.author}
      createdAt={note.created_at}
      onOpenTask={onOpenTask && note.task && (() => onOpenTask(note.task.id))}
    >
      {note.task && <p className="text-neutral-400">Task: <span className="font-semibold text-white">{note.task.title}</span></p>}
      {note.content && <p className="whitespace-pre-wrap break-words leading-relaxed">{note.content}</p>}
      {items.length > 0 && (
        <>
          <ProgressBar label={`${done} of ${items.length} done`} percentage={Math.round((done / items.length) * 100)} />
          <ul className="space-y-1.5">
            {items.map((item) => (
              <li key={item.id}>
                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-neutral-800 bg-neutral-900/60 p-2.5 transition hover:border-neutral-700">
                  <input type="checkbox" checked={item.is_completed} disabled={savingId === item.id} onChange={() => toggle(item)} className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-white" />
                  <span className={`min-w-0 break-words leading-snug ${item.is_completed ? 'text-neutral-500 line-through' : ''}`}>{item.text}</span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
    </CardFrame>
  );
};

export default NoteCard;
