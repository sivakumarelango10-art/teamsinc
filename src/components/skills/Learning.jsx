import React, { useCallback, useState } from 'react';
import { ArrowLeft, Check, ExternalLink, GraduationCap, Pencil, Plus, Trash2, UserPlus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { skillsApi } from '../../api/skillsApi';
import { useLoaded } from '../../hooks/useLoaded';
import { levelName, STEP_KINDS } from '../../utils/skills';
import { showError } from '../../utils/notices';
import ConfirmModal from '../common/ConfirmModal';
import { FIELD, Field, FormDialog } from '../common/FormDialog';
import { useActivePeople } from '../lifecycle/LifecycleForms';
import { ActionButton, Bar, Chip, Loaded, Nothing, Panel, Person, PRIMARY, QUIET, showDay } from '../workspace/ui';
import { PathEditor } from './PathEditor';

const count = (number, one, many) => `${number} ${number === 1 ? one : many}`;
const TABLES = ['learning_assignments'];
const State = ({ assignment }) => (assignment.completedAt ? <Chip tone="good">Finished {showDay(assignment.completedAt, 'd MMM')}</Chip> : assignment.dueOn ? <Chip tone={assignment.isOverdue ? 'bad' : 'quiet'}>{assignment.isOverdue ? 'Was due' : 'Until'} {showDay(assignment.dueOn, 'd MMM')}</Chip> : null);
const Progress = ({ progress, label }) => <div className="flex items-center gap-3"><div className="min-w-24 flex-1"><Bar value={progress.percent} label={label} /></div><span className="text-xs tabular-nums text-neutral-400">{progress.done} of {progress.total}</span></div>;

const GiveDialog = ({ path, onSaved, onClose }) => {
  const people = useActivePeople();
  const [ids, setIds] = useState([]);
  const [dueOn, setDueOn] = useState('');
  const has = new Set(path.learners.map(({ profileId }) => profileId));
  return (
    <FormDialog title={`Who learns "${path.title}"?`} submitLabel={ids.length ? `Give it to ${count(ids.length, 'person', 'people')}` : 'Give it'} canSubmit={ids.length > 0} failure="The path could not be given." onSubmit={async () => onSaved(await skillsApi.assign(path.id, { profileIds: ids, dueOn: dueOn || null }))} onClose={onClose}>
      <fieldset className="max-h-64 space-y-1 overflow-y-auto rounded-xl border border-neutral-800 p-2">
        <legend className="sr-only">People</legend>
        {people.map(({ id, full_name: name }) => <label key={id} className="flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-xs text-neutral-200 hover:bg-neutral-900"><input type="checkbox" checked={ids.includes(id)} onChange={(event) => setIds((prev) => (event.target.checked ? [...prev, id] : prev.filter((other) => other !== id)))} className="h-4 w-4 accent-white" />{name}{has.has(id) && <span className="text-neutral-400">has it already, gets the new day</span>}</label>)}
      </fieldset>
      <Field label="Until" optional><input type="date" value={dueOn} onChange={(event) => setDueOn(event.target.value)} className={FIELD} /></Field>
      <p className="text-xs text-neutral-400">Managers can give it to people in their departments. Everybody is told, and once more three days before the day.</p>
    </FormDialog>
  );
};

const Step = ({ step, number, mine, onTick }) => {
  const isDone = mine?.done.includes(step.id);
  return (
    <li className="flex gap-3.5 px-4 py-4 text-xs">
      {mine ? (
        <ActionButton onAction={() => onTick(step, !isDone)} failure="This could not be saved." role="checkbox" aria-checked={Boolean(isDone)} aria-label={`${step.title} is done`} className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition ${isDone ? 'border-white bg-white text-black' : 'border-neutral-600 text-transparent hover:border-white'}`}><Check className="h-3.5 w-3.5" aria-hidden="true" /></ActionButton>
      ) : <span aria-hidden="true" className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-neutral-700 font-semibold tabular-nums text-neutral-300">{number}</span>}
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className={`break-words text-sm font-semibold ${isDone ? 'text-neutral-400' : 'text-white'}`}>{step.title}</p>
        <p className="text-neutral-400">{[STEP_KINDS[step.kind], step.hours && `about ${count(step.hours, 'hour', 'hours')}`, step.isOptional && 'can be left out'].filter(Boolean).join(', ')}</p>
        {step.description && <p className="max-w-prose whitespace-pre-wrap break-words leading-relaxed text-neutral-300">{step.description}</p>}
        {step.url && <a href={step.url} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-1 font-semibold text-sky-300 hover:underline"><span className="truncate">{new URL(step.url).hostname}</span><ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" /></a>}
        {step.kind === 'ARTICLE' && (step.articleTitle ? <Link to={`/knowledge?article=${step.articleId}`} className="font-semibold text-sky-300 hover:underline">{step.articleTitle}</Link> : <p className="text-neutral-400">You cannot open this article. Ask whoever gave you the path.</p>)}
      </div>
    </li>
  );
};

const PathView = ({ id, skills, onBack, onRate }) => {
  const load = useCallback(() => skillsApi.getPath(id), [id]);
  const [dialog, setDialog] = useState('');
  // While somebody changes the path, news from elsewhere must not start the form again.
  const state = useLoaded(load, { tables: dialog === 'edit' ? [] : TABLES, failure: 'The learning path could not be opened.' });
  const [answer, setAnswer] = useState(null);
  const path = answer && answer.from === state.data ? answer.path : state.data;
  const show = (changed) => setAnswer({ path: changed, from: state.data });
  if (dialog === 'edit' && path) return <PathEditor path={path} skills={skills} canShare={path.canShare} onSaved={async () => { await state.reload(); setDialog(''); }} onClose={() => setDialog('')} />;
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-300 hover:text-white"><ArrowLeft className="h-3.5 w-3.5" /> All learning paths</button>
      <Loaded {...state} isEmpty={!path} empty={null}>
        {path && <>
          <header className="space-y-3">
            <div className="flex flex-wrap items-center gap-3"><h2 className="break-words text-xl font-extrabold text-white">{path.title}</h2>{!path.isShared && <Chip>Private</Chip>}{path.mine && <State assignment={path.mine} />}</div>
            {path.objective && <p className="max-w-prose whitespace-pre-wrap break-words text-sm leading-relaxed text-neutral-300">{path.objective}</p>}
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-neutral-400">{path.skillName && <span>Leads to {path.skillName}{path.level && `, ${levelName(path.level).toLowerCase()}`}</span>}{path.owner && <span className="inline-flex items-center gap-1.5">Written by <Person person={path.owner} /></span>}</p>
            {path.mine && <Progress progress={path.mine.progress} label="Your progress" />}
            {path.mine?.completedAt && path.skillId && <p className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-300">You finished this path. <button type="button" className="font-semibold underline" onClick={onRate}>Bring your skill up to date</button></p>}
            <div className="flex flex-wrap gap-2">
              {!path.mine && <ActionButton className={PRIMARY} failure="The path could not be started." onAction={async () => show(await skillsApi.assign(path.id))}>Start learning</ActionButton>}
              {path.canAssign && <button type="button" className={QUIET} onClick={() => setDialog('give')}><UserPlus className="h-3.5 w-3.5" /> Give it to people</button>}
              {path.canEdit && <button type="button" className={QUIET} onClick={() => setDialog('edit')}><Pencil className="h-3.5 w-3.5" /> Change</button>}
              {path.mine && <button type="button" className={QUIET} onClick={() => setDialog('leave')}>Stop learning</button>}
              {path.canEdit && <button type="button" className={QUIET} onClick={() => setDialog('delete')} aria-label="Delete this path"><Trash2 className="h-3.5 w-3.5" /></button>}
            </div>
          </header>
          <Panel><ol className="divide-y divide-neutral-800">{path.steps.map((step, index) => <Step key={step.id} step={step} number={index + 1} mine={path.mine} onTick={async (item, isDone) => show(await skillsApi.setStep(path.id, item.id, isDone))} />)}</ol></Panel>
          {path.learners.length > 0 && <Panel title="Who learns it"><ul className="divide-y divide-neutral-800">{path.learners.map((learner) => (
            <li key={learner.id} className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3 text-xs"><span className="min-w-0 flex-1 basis-40"><Person person={learner.person} /></span><div className="w-44"><Progress progress={learner.progress} label={`Progress of ${learner.person.full_name}`} /></div><State assignment={learner} />
              <ActionButton className="rounded-lg p-2 text-neutral-400 hover:text-white" aria-label={`Take it back from ${learner.person.full_name}`} failure="The path could not be taken back." onAction={async () => { await skillsApi.unassign(path.id, learner.profileId); await state.reload(); }}><Trash2 className="h-3.5 w-3.5" /></ActionButton></li>
          ))}</ul></Panel>}
          {dialog === 'give' && <GiveDialog path={path} onSaved={show} onClose={() => setDialog('')} />}
          <ConfirmModal isOpen={dialog === 'leave'} title="Stop learning this path?" message="What you ticked off is deleted. The path stays." onCancel={() => setDialog('')} onConfirm={async () => { try { await skillsApi.unassign(path.id); await state.reload(); } catch (err) { showError(err, 'This could not be saved.'); } setDialog(''); }} />
          <ConfirmModal isOpen={dialog === 'delete'} title="Delete this learning path?" message="The steps and the progress of everybody are deleted. This cannot be undone." onCancel={() => setDialog('')} onConfirm={async () => { try { await skillsApi.removePath(path.id); onBack(); } catch (err) { showError(err, 'The learning path could not be deleted.'); setDialog(''); } }} />
        </>}
      </Loaded>
    </div>
  );
};

const PathList = ({ onOpen, onNew }) => {
  const state = useLoaded(skillsApi.getLearning, { tables: TABLES, failure: 'The learning paths could not be loaded.' });
  const { data } = state;
  const button = <button type="button" className={PRIMARY} onClick={onNew}><Plus className="h-4 w-4" /> New path</button>;
  const Title = ({ id, children }) => <button type="button" onClick={() => onOpen(id)} className="break-words text-left text-sm font-semibold text-white hover:underline">{children}</button>;
  const own = new Set(data?.mine.map(({ pathId }) => pathId));
  return (
    <Loaded {...state} isEmpty={!data?.paths.length} empty={<Nothing icon={GraduationCap} title="No learning paths yet" action={button}>A path lists what to read, watch and build to reach a goal. Write one for yourself, or let the AI write a draft.</Nothing>}>
      {data && <div className="space-y-5">
        {data.mine.length > 0 && <Panel title="What you learn"><ul className="divide-y divide-neutral-800">{data.mine.map((item) => <li key={item.id} className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3.5"><span className="min-w-0 flex-1 basis-56"><Title id={item.pathId}>{item.title}</Title></span><div className="w-48"><Progress progress={item.progress} label={`Progress in ${item.title}`} /></div><State assignment={item} /></li>)}</ul></Panel>}
        <Panel title="Learning paths" actions={button}><ul className="divide-y divide-neutral-800">{data.paths.map((path) => (
          <li key={path.id} className="flex flex-wrap items-center gap-x-5 gap-y-1.5 px-4 py-3.5 text-xs"><div className="min-w-0 flex-1 basis-64"><Title id={path.id}>{path.title}</Title>{path.objective && <p className="mt-0.5 line-clamp-2 max-w-prose leading-relaxed text-neutral-300">{path.objective}</p>}<p className="mt-1 text-neutral-400">{[path.skillName && `${path.skillName}${path.level ? `, ${levelName(path.level).toLowerCase()}` : ''}`, count(path.steps, 'step', 'steps'), path.hours > 0 && `about ${count(path.hours, 'hour', 'hours')}`].filter(Boolean).join(', ')}</p></div>{own.has(path.id) && <Chip tone="info">You learn it</Chip>}{!path.isShared && <Chip>Private</Chip>}</li>
        ))}</ul></Panel>
        {data.others.length > 0 && <Panel title="How your people are doing"><ul className="divide-y divide-neutral-800">{data.others.map((item) => <li key={item.id} className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3 text-xs"><span className="min-w-0 basis-40"><Person person={item.person} /></span><span className="min-w-0 flex-1 basis-40 text-neutral-300">{item.title}</span><div className="w-48"><Progress progress={item.progress} label={`${item.person.full_name}, ${item.title}`} /></div><State assignment={item} /></li>)}</ul></Panel>}
      </div>}
    </Loaded>
  );
};

/** pathId: the open path, 'new' while somebody writes one, or nothing. */
export const Learning = ({ pathId, skills, canShare, onOpen, onRate }) => {
  if (pathId === 'new') return <PathEditor skills={skills} canShare={canShare} onSaved={onOpen} onClose={() => onOpen('')} />;
  if (pathId) return <PathView key={pathId} id={pathId} skills={skills} onBack={() => onOpen('')} onRate={onRate} />;
  return <PathList onOpen={onOpen} onNew={() => onOpen('new')} />;
};
