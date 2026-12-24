import React, { useCallback, useState } from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { goalsApi } from '../../api/goalsApi';
import { useAuth } from '../../hooks/useAuth';
import { useLoaded } from '../../hooks/useLoaded';
import { showError, showNotice } from '../../utils/notices';
import ConfirmModal from '../common/ConfirmModal';
import { FIELD, Field, FormDialog } from '../common/FormDialog';
import { ActionButton, Ago, Bar, Chip, Facts, Heading, History, Person, PRIMARY, PriorityChip, QUIET, RecordDialog, showDay, showTime } from '../workspace/ui';
import { CheckInDialog, GoalDialog, ResultDialog, ValueDialog } from './GoalForms';
import { CONFIDENCE, LEVEL_LABELS, stateChip } from './goalText';

const HISTORY = {
  'goal.created': () => 'created the goal', 'goal.changed': () => 'changed the goal', 'goal.completed': () => 'marked it as reached', 'goal.active': () => 'opened it again',
  'goal.closed': ({ detail }) => `closed it at ${detail.progress}%${detail.note ? `: ${detail.note}` : ''}`, 'goal.cancelled': ({ detail }) => `cancelled it${detail.note ? `: ${detail.note}` : ''}`,
  'goal.result_added': ({ detail }) => `added the key result "${detail.title}"`, 'goal.result_changed': ({ detail }) => `changed the key result "${detail.title}"`, 'goal.result_removed': ({ detail }) => `removed the key result "${detail.title}"`
};

const CloseDialog = ({ goal, onSaved, onClose }) => {
  const [status, setStatus] = useState(goal.progress >= 100 ? 'COMPLETED' : 'CLOSED');
  const [note, setNote] = useState('');
  return (
    <FormDialog title="Close this goal" submitLabel="Close goal" failure="The goal could not be closed." onSubmit={async () => onSaved(await goalsApi.setStatus(goal.id, status, note))} onClose={onClose}>
      <Field label="How it ended"><select value={status} onChange={(e) => setStatus(e.target.value)} className={FIELD}>{goal.progress >= 100 && <option value="COMPLETED">Reached</option>}<option value="CLOSED">Closed, not fully reached</option><option value="CANCELLED">Cancelled, no longer wanted</option></select></Field>
      {goal.progress < 100 && <p className="text-xs leading-relaxed text-neutral-400">The key results are at {goal.progress}%, so the goal cannot be marked as reached.</p>}
      <Field label="What you learned" optional><textarea rows={3} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} className={FIELD} /></Field>
    </FormDialog>
  );
};

export const GoalDetails = ({ id, goals, onChanged, onOpen, onClose }) => {
  const { profile, isFounder, isAdmin } = useAuth();
  const load = useCallback(() => goalsApi.getGoal(id), [id]);
  const { data: goal, error, reload } = useLoaded(load, { tables: ['goals', 'key_results', 'goal_checkins', 'tasks'], failure: 'The goal could not be opened.' });
  const [dialog, setDialog] = useState(null);
  const saved = async () => { onChanged(); await reload(); };
  if (!goal || goal.id !== id) return <RecordDialog wide title={error ? 'Goal' : 'Loading the goal'} onClose={onClose}>{error && <p role="alert" className="text-xs text-red-300">{error}</p>}</RecordDialog>;

  const state = stateChip(goal);
  const isOpen = goal.status === 'ACTIVE';
  const canChange = goal.canManage && isOpen;
  return (
    <>
      <RecordDialog wide title={goal.title} onClose={onClose}
        subtitle={<span className="flex flex-wrap items-center gap-2">{LEVEL_LABELS[goal.level]}<Chip tone={state.tone}>{state.label}</Chip><PriorityChip value={goal.priority} />{goal.visibility !== 'WORKSPACE' && <Chip>{goal.visibility === 'PRIVATE' ? 'Private' : 'Department only'}</Chip>}</span>}
        footer={goal.canManage && (
          <>
            {(isFounder || isAdmin || goal.createdBy === profile.id) && <button type="button" className={QUIET} onClick={() => setDialog({ type: 'delete' })}><Trash2 className="h-3.5 w-3.5" /> Delete</button>}
            {isOpen ? (
              <>
                <button type="button" className={QUIET} onClick={() => setDialog({ type: 'edit' })}><Pencil className="h-3.5 w-3.5" /> Change</button>
                <button type="button" className={QUIET} onClick={() => setDialog({ type: 'close' })}>Close goal</button>
                <button type="button" className={PRIMARY} onClick={() => setDialog({ type: 'checkin' })}>Check in</button>
              </>
            ) : <ActionButton failure="The goal could not be opened." onAction={async () => { await goalsApi.setStatus(id, 'ACTIVE'); await saved(); }}>Open again</ActionButton>}
          </>
        )}>
        {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
        <div className="space-y-2">
          <p className="flex items-baseline justify-between text-xs text-neutral-400"><span>{isOpen ? 'Progress' : 'Progress when it was closed'}</span><span className="text-2xl font-extrabold tabular-nums text-white">{goal.progress}%</span></p>
          <Bar value={goal.progress} label="Progress of the goal" />
          {goal.health.reasons.length > 0 && <p className="text-xs text-amber-300">{goal.health.reasons.join('. ')}.</p>}
        </div>
        {goal.description && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-neutral-200">{goal.description}</p>}
        <Facts items={[['Looked after by', <Person key="o" person={goal.owner} />], ['Period', `${showDay(goal.startsOn, 'd MMM')} to ${showDay(goal.targetOn)}`], ['Department', goal.department?.name], ['Project', goal.project?.name],
          ['Helps to reach', goal.parentTitle && <button key="p" type="button" onClick={() => onOpen(goal.parentId)} className="text-left font-semibold text-sky-300 hover:underline">{goal.parentTitle}</button>], ['Last check-in', goal.lastCheckin ? showTime(goal.lastCheckin) : 'None yet']]} />

        <section className="space-y-3">
          <div className="flex items-center justify-between"><Heading>Key results</Heading>{canChange && <button type="button" className={QUIET} onClick={() => setDialog({ type: 'result' })}>Add</button>}</div>
          {!goal.results.length && <p className="text-xs text-neutral-400">Nothing shows yet whether this goal is reached. Add a key result.</p>}
          {goal.results.map((result) => (
            <div key={result.id} className="space-y-2 rounded-xl border border-neutral-800 p-3.5 text-xs">
              <div className="flex flex-wrap items-start justify-between gap-2"><p className="min-w-0 flex-1 basis-48 break-words text-sm font-semibold text-white">{result.title}</p><span className="font-bold tabular-nums text-white">{result.percent}%</span></div>
              <Bar value={result.percent} label={`Progress of ${result.title}`} />
              <p className="text-neutral-300">{result.value}.{result.weight > 1 && ` Counts ${result.weight} times.`}</p>
              {result.kind === 'STEPS' && <ul className="space-y-0.5 text-neutral-300">{result.steps.map((step, index) => <li key={index}>{step.isDone ? 'Finished' : 'Open'}: {step.title}</li>)}</ul>}
              {result.tasks.length > 0 && <ul className="space-y-0.5 text-neutral-300">{result.tasks.map((task) => <li key={task.id}>{task.status === 'COMPLETED' ? 'Completed' : 'Open'}: {task.title}</li>)}</ul>}
              <p className="text-[11px] text-neutral-400">{result.method}. {result.updatedBy && !['TASKS', 'PROJECT'].includes(result.kind) ? `${result.updatedBy.full_name}, ` : 'Last change '}<Ago at={result.updatedAt} /></p>
              {canChange && (
                <div className="flex flex-wrap gap-2">
                  {!['TASKS', 'PROJECT'].includes(result.kind) && <button type="button" className={QUIET} onClick={() => setDialog({ type: 'value', result })}>Update</button>}
                  <button type="button" className={QUIET} onClick={() => setDialog({ type: 'result', result })}>Change</button>
                  <button type="button" className={QUIET} onClick={() => setDialog({ type: 'removeResult', result })} aria-label={`Remove ${result.title}`}><Trash2 className="h-3.5 w-3.5" /></button>
                </div>
              )}
            </div>
          ))}
        </section>

        {goal.children.length > 0 && (
          <section className="space-y-2"><Heading>Goals that help to reach it</Heading>
            <ul className="divide-y divide-neutral-800 rounded-xl border border-neutral-800">{goal.children.map((child) => <li key={child.id} className="flex items-center gap-3 px-3.5 py-2.5 text-xs"><button type="button" onClick={() => onOpen(child.id)} className="min-w-0 flex-1 truncate text-left font-semibold text-white hover:underline">{child.title}</button><Chip tone={stateChip(child).tone}>{stateChip(child).label}</Chip><span className="tabular-nums text-neutral-300">{child.progress}%</span></li>)}</ul>
            <p className="text-[11px] text-neutral-400">Their progress is shown for orientation. It does not count towards this goal.</p>
          </section>
        )}

        {goal.checkins.length > 0 && (
          <section className="space-y-3"><Heading>Check-ins</Heading>
            {goal.checkins.map((item) => (
              <div key={item.id} className="space-y-1.5 border-l border-neutral-800 pl-4 text-xs text-neutral-200">
                <p className="flex flex-wrap items-center gap-2"><Person person={item.author} fallback="Former member" /><span className="text-neutral-400">{showTime(item.at)}</span><span className="font-bold tabular-nums text-white">{item.progress}%</span><Chip tone={CONFIDENCE[item.confidence].tone}>{CONFIDENCE[item.confidence].label}</Chip></p>
                {[['Achieved', item.achievements], ['Blocked by', item.blockers], ['Risks', item.risks], ['Next', item.nextSteps]].filter(([, text]) => text).map(([label, text]) => <p key={label} className="whitespace-pre-wrap break-words leading-relaxed"><span className="font-semibold text-neutral-400">{label}: </span>{text}</p>)}
              </div>
            ))}
          </section>
        )}
        {goal.updates.length > 0 && (
          <section className="space-y-2"><Heading>Changes of the values</Heading>
            <ul className="space-y-1.5 text-xs text-neutral-300">{goal.updates.map((update) => <li key={update.id}><span className="font-semibold text-white">{update.author?.full_name || 'Former member'}</span> {goal.results.find(({ id: resultId }) => resultId === update.resultId)?.title}: {update.before} became {update.after}{update.note && `, ${update.note}`} <span className="text-neutral-400">({showTime(update.at)})</span></li>)}</ul>
          </section>
        )}
        <section className="space-y-3"><Heading>History</Heading><History entries={goal.history} words={(entry) => HISTORY[entry.action]?.(entry)} /></section>
      </RecordDialog>

      {dialog?.type === 'edit' && <GoalDialog goal={goal} goals={goals} onSaved={saved} onClose={() => setDialog(null)} />}
      {dialog?.type === 'close' && <CloseDialog goal={goal} onSaved={saved} onClose={() => setDialog(null)} />}
      {dialog?.type === 'checkin' && <CheckInDialog goal={goal} onSaved={async () => { showNotice('Your check-in is saved.'); await saved(); }} onClose={() => setDialog(null)} />}
      {dialog?.type === 'result' && <ResultDialog goal={goal} result={dialog.result} onSaved={saved} onClose={() => setDialog(null)} />}
      {dialog?.type === 'value' && <ValueDialog goal={goal} result={dialog.result} onSaved={saved} onClose={() => setDialog(null)} />}
      <ConfirmModal isOpen={dialog?.type === 'removeResult'} title="Remove this key result?" message="Its values and changes are deleted, and the progress of the goal is worked out without it." confirmText="Remove" onCancel={() => setDialog(null)}
        onConfirm={async () => { try { await goalsApi.removeResult(id, dialog.result.id); await saved(); } catch (err) { showError(err, 'The key result could not be removed.'); } setDialog(null); }} />
      <ConfirmModal isOpen={dialog?.type === 'delete'} title="Delete this goal?" message="Its key results, check-ins and history are deleted. Cancel it instead if you want to keep them." onCancel={() => setDialog(null)}
        onConfirm={async () => { try { await goalsApi.removeGoal(id); onChanged(); onClose(); } catch (err) { showError(err, 'The goal could not be deleted.'); setDialog(null); } }} />
    </>
  );
};
