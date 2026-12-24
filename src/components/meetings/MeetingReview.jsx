import React, { useState } from 'react';
import { Copy, Sparkles } from 'lucide-react';
import { meetingRoomApi } from '../../api/meetingRoomApi';
import { today } from '../../utils/calendarDays';
import { showNotice } from '../../utils/notices';
import { FIELD, Field } from '../common/FormDialog';
import { ActionButton, Heading, PRIMARY, PRIORITY_LABELS, QUIET, RecordDialog } from '../workspace/ui';

const pick = (list) => list.map((value) => ({ value, isKept: true }));
const Choices = ({ title, items, onChange }) => (items.length > 0 && (
  <fieldset className="space-y-2"><legend className="mb-1 text-xs font-bold text-white">{title}</legend>
    {items.map((item, index) => (
      <div key={index} className="flex items-start gap-2">
        <input type="checkbox" checked={item.isKept} aria-label={`Keep: ${item.value}`} onChange={(e) => onChange(items.map((other, i) => (i === index ? { ...other, isKept: e.target.checked } : other)))} className="mt-3 h-4 w-4 shrink-0 accent-white" />
        <textarea rows={1} maxLength={1000} value={item.value} aria-label={title} onChange={(e) => onChange(items.map((other, i) => (i === index ? { ...other, value: e.target.value } : other)))} className={`${FIELD} text-xs`} />
      </div>
    ))}
  </fieldset>
));

/** What the AI found in the notes. The organiser corrects it and decides what is kept; only then something is saved. */
const ReviewDialog = ({ room, people, proposal, onChanged, onClose }) => {
  const [summary, setSummary] = useState(proposal.summary);
  const [decisions, setDecisions] = useState(() => pick(proposal.decisions));
  const [questions, setQuestions] = useState(() => pick(proposal.questions));
  const [tasks, setTasks] = useState(() => proposal.tasks.map((task) => ({ ...task, personId: task.personId || '', deadline: task.deadline || '', isKept: room.canCreateTasks })));
  const kept = tasks.filter(({ isKept }) => isKept);
  const isReady = kept.every(({ title, personId, deadline }) => title.trim() && personId && deadline);
  const change = (index, values) => setTasks(tasks.map((task, i) => (i === index ? { ...task, ...values } : task)));
  const save = async () => {
    const values = (list) => list.filter(({ isKept, value }) => isKept && value.trim()).map(({ value }) => value);
    onChanged(await meetingRoomApi.acceptReview(room.meeting.id, { summary, decisions: values(decisions), questions: values(questions), tasks: kept.map(({ title, description, personId, deadline, priority }) => ({ title, description, personId, deadline, priority })) }));
    showNotice(kept.length ? `Saved. ${kept.length} ${kept.length === 1 ? 'task was' : 'tasks were'} created.` : 'Saved.');
    onClose();
  };
  return (
    <RecordDialog wide title="Check the results" subtitle="Prepared by the AI from your notes. Nothing is saved yet." onClose={onClose}
      footer={<ActionButton className={PRIMARY} disabled={!isReady} failure="The results could not be saved." onAction={save}>{kept.length ? `Save and create ${kept.length} ${kept.length === 1 ? 'task' : 'tasks'}` : 'Save'}</ActionButton>}>
      <Field label="Summary"><textarea rows={6} maxLength={10000} value={summary} onChange={(e) => setSummary(e.target.value)} className={FIELD} /></Field>
      <Choices title="Decisions" items={decisions} onChange={setDecisions} />
      <Choices title="Open questions" items={questions} onChange={setQuestions} />
      {tasks.length > 0 && (
        <fieldset className="space-y-3"><legend className="mb-1 text-xs font-bold text-white">Tasks</legend>
          {tasks.map((task, index) => (
            <div key={index} className="space-y-2 rounded-xl border border-neutral-800 p-3">
              <div className="flex items-start gap-2">
                <input type="checkbox" checked={task.isKept} disabled={!room.canCreateTasks} aria-label={`Create the task ${task.title}`} onChange={(e) => change(index, { isKept: e.target.checked })} className="mt-3 h-4 w-4 shrink-0 accent-white" />
                <input value={task.title} maxLength={200} aria-label="Title of the task" onChange={(e) => change(index, { title: e.target.value })} className={`${FIELD} text-xs`} />
              </div>
              {task.isKept && (
                <div className="grid gap-2 sm:grid-cols-3">
                  <Field label={task.person && !task.personId ? `Who does it? The notes say "${task.person}"` : 'Who does it'}><select required value={task.personId} onChange={(e) => change(index, { personId: e.target.value })} className={FIELD}><option value="">Choose</option>{people.map(({ id, full_name: name }) => <option key={id} value={id}>{name}</option>)}</select></Field>
                  <Field label="Deadline"><input type="date" required min={today()} value={task.deadline} onChange={(e) => change(index, { deadline: e.target.value })} className={FIELD} /></Field>
                  <Field label="Priority"><select value={task.priority} onChange={(e) => change(index, { priority: e.target.value })} className={FIELD}>{Object.entries(PRIORITY_LABELS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>
                </div>
              )}
            </div>
          ))}
          {!isReady && <p role="status" className="text-xs text-amber-300">Choose a person and a deadline for every task you keep. The notes do not say them for all.</p>}
        </fieldset>
      )}
      {proposal.followUp && (
        <div className="space-y-2"><Heading>Message to the participants</Heading>
          <p className="whitespace-pre-wrap break-words rounded-xl border border-neutral-800 p-3 text-xs leading-relaxed text-neutral-200">{proposal.followUp}</p>
          <ActionButton className={QUIET} failure="The message could not be copied." done="Copied. Nothing was sent." onAction={() => navigator.clipboard.writeText(proposal.followUp)}><Copy className="h-3.5 w-3.5" /> Copy message</ActionButton>
        </div>
      )}
      <p className="text-xs text-neutral-400">Attendance is not part of this. It comes only from what people marked themselves.</p>
    </RecordDialog>
  );
};

export const ReviewButton = ({ room, people, onChanged }) => {
  const [proposal, setProposal] = useState(null);
  return (
    <>
      <ActionButton className={PRIMARY} failure="The AI could not read the notes." onAction={async () => setProposal(await meetingRoomApi.review(room.meeting.id))}><Sparkles className="h-4 w-4" /> Prepare results from the notes</ActionButton>
      {proposal && <ReviewDialog room={room} people={people} proposal={proposal} onChanged={onChanged} onClose={() => setProposal(null)} />}
    </>
  );
};
