import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Check, Circle, Copy, FileText, Minus, RotateCcw, ShieldOff } from 'lucide-react';
import { lifecycleApi } from '../../api/lifecycleApi';
import { SERVICES } from '../../utils/integrationCatalog';
import { showNotice } from '../../utils/notices';
import { ROLE_LABELS } from '../../utils/roles';
import ConfirmModal from '../common/ConfirmModal';
import { FIELD } from '../common/FormDialog';
import { ActionButton, Bar, Chip, DANGER, Facts, FileList, FilePicker, Heading, History, Person, PRIMARY, QUIET, showDay, showTime } from '../workspace/ui';
import { ASSET_LABELS, count, DOER_LABELS, historyWords, STATUS_LABELS, STATUS_TONES, WORK_LABELS } from './lifecycleText';
import { ChangeDialog, NoteDialog, useActivePeople } from './LifecycleForms';

const LINK = 'font-semibold text-white underline underline-offset-2 hover:no-underline';
const today = () => new Date().toLocaleDateString('en-CA');

/** One step. What finishes by itself links to the place where it is done. */
const Step = ({ journey, item, onChanged }) => {
  const [asking, setAsking] = useState(null); // 'skip' or 'reopen'
  const [files, setFiles] = useState([]);
  const isActive = journey.status === 'ACTIVE';
  const isOpen = item.state === 'OPEN';
  const set = async (state, note) => onChanged(await lifecycleApi.setItem(journey.id, item.id, { state, note }));
  const isAutomatic = item.kind === 'PROFILE' || (item.kind === 'TASK' && item.taskId) || (item.kind === 'ARTICLE' && item.articleId);
  const isLate = isActive && isOpen && item.dueOn < today();
  const Icon = item.state === 'DONE' ? Check : item.state === 'SKIPPED' ? Minus : Circle;
  return (
    <li className="flex gap-3 px-4 py-3.5 text-xs">
      <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${isOpen ? 'border-neutral-600 text-transparent' : item.state === 'DONE' ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300' : 'border-neutral-600 text-neutral-400'}`}><Icon className="h-3 w-3" aria-hidden="true" /></span>
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className={`break-words text-sm font-semibold ${isOpen ? 'text-white' : 'text-neutral-400'}`}>{item.title}<span className="sr-only">, {isOpen ? 'open' : item.state === 'DONE' ? 'done' : 'left out'}</span></p>
        {item.detail && <p className="whitespace-pre-wrap break-words leading-relaxed text-neutral-400">{item.detail}</p>}
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-neutral-400">
          <span>{DOER_LABELS[item.doer]}</span>
          {isOpen ? <span className={isLate ? 'font-semibold text-red-300' : ''}>{isLate ? 'Late, was due' : 'Due'} {showDay(item.dueOn, 'd MMM')}</span> : item.doneAt && <span>{item.doneBy?.full_name ? `${item.doneBy.full_name}, ` : ''}{showTime(item.doneAt)}</span>}
          {item.kind === 'TASK' && item.taskId && <Link to={`/tasks/${item.taskId}`} className={LINK}>Open the task</Link>}
          {item.kind === 'ARTICLE' && item.articleId && <Link to={`/knowledge?article=${item.articleId}`} className={LINK}>Open the article</Link>}
          {item.kind === 'PROFILE' && isOpen && journey.isPerson && <Link to="/profile" className={LINK}>Open your profile</Link>}
          {!item.files.length && item.fileCount > 0 && <span className="inline-flex items-center gap-1"><FileText className="h-3.5 w-3.5" aria-hidden="true" /> {count(item.fileCount, ['document', 'documents'])}, only for the person and Admins</span>}
        </p>
        {item.missing?.length > 0 && <p className="text-neutral-400">Still missing: {item.missing.join(', ')}.</p>}
        {item.note && <p className="break-words text-neutral-300">{item.note}</p>}
        <FileList files={item.files} onRemove={isActive && item.canDo ? async (file) => onChanged(await lifecycleApi.removeDocument(journey.id, item.id, file.id)) : undefined} />
        {item.kind === 'DOCUMENT' && item.canDo && isOpen && (
          <div className="flex flex-wrap items-end gap-2">
            <FilePicker files={files} onChange={setFiles} label="Choose documents" />
            {files.length > 0 && <ActionButton className={PRIMARY} failure="The documents could not be added." done="Documents added" onAction={async () => { onChanged(await lifecycleApi.addDocuments(journey.id, item.id, files)); setFiles([]); }}>Hand in</ActionButton>}
          </div>
        )}
      </div>
      {isActive && item.canDo && (
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          {isOpen && !isAutomatic && item.kind !== 'DOCUMENT' && <ActionButton className={QUIET} failure="The step could not be ticked." onAction={() => set('DONE')} aria-label={`Done: ${item.title}`}>Done</ActionButton>}
          {!isOpen && item.doneAt && <button type="button" onClick={() => (journey.canManage && item.doer === 'PERSON' && !journey.isPerson ? setAsking('reopen') : set('OPEN').catch((err) => showNotice(err.message, 'error')))} aria-label={`Open again: ${item.title}`} title="Open again" className="rounded-lg p-2 text-neutral-400 transition hover:bg-neutral-900 hover:text-white"><RotateCcw className="h-3.5 w-3.5" /></button>}
          {isOpen && journey.canManage && <button type="button" onClick={() => setAsking('skip')} aria-label={`Leave out: ${item.title}`} className="rounded-lg px-2 py-1 text-neutral-400 transition hover:bg-neutral-900 hover:text-white">Leave out</button>}
        </div>
      )}
      {asking === 'skip' && <NoteDialog title={`Leave out "${item.title}"`} label="Why is it not needed?" submitLabel="Leave out" onSubmit={(note) => set('SKIPPED', note)} onClose={() => setAsking(null)} />}
      {asking === 'reopen' && <NoteDialog title={`Open "${item.title}" again`} label="What is missing? The person gets this message." submitLabel="Open again" onSubmit={(note) => set('OPEN', note)} onClose={() => setAsking(null)} />}
    </li>
  );
};

/** Everything the person still looks after, and who takes it over. */
const Handover = ({ journey, onChanged }) => {
  const people = useActivePeople().filter(({ id }) => id !== journey.person.id);
  const [targets, setTargets] = useState({});
  const kinds = Object.entries(journey.work).filter(([, rows]) => rows.length);
  if (!kinds.length) return <p className="text-xs text-neutral-400">Nothing is left to hand over.</p>;
  return (
    <ul className="divide-y divide-neutral-800 rounded-xl border border-neutral-800">
      {kinds.map(([kind, rows]) => (
        <li key={kind} className="space-y-2 px-4 py-3 text-xs">
          <details>
            <summary className="cursor-pointer font-semibold text-white">{count(rows.length, WORK_LABELS[kind])}</summary>
            <ul className="mt-2 list-inside list-disc space-y-1 text-neutral-300">{rows.slice(0, 30).map(({ id, title }) => <li key={id} className="break-words">{title}</li>)}{rows.length > 30 && <li>and {rows.length - 30} more</li>}</ul>
          </details>
          {journey.canManage && journey.status === 'ACTIVE' && (
            <div className="flex flex-wrap gap-2">
              <select aria-label={`Who takes over the ${WORK_LABELS[kind][1]}`} value={targets[kind] || ''} onChange={(event) => setTargets({ ...targets, [kind]: event.target.value })} className={`${FIELD} min-w-0 flex-1 basis-40`}>
                <option value="">Who takes over?</option>{people.map(({ id, full_name: name }) => <option key={id} value={id}>{name}</option>)}
              </select>
              <ActionButton className={QUIET} disabled={!targets[kind]} failure="The work could not be handed over." done="Handed over" onAction={async () => onChanged(await lifecycleApi.handOver(journey.id, { kind, toId: targets[kind] }))}>Hand over</ActionButton>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
};

const Access = ({ journey, onChanged }) => {
  const [isAsking, setIsAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const { access } = journey;
  const lines = [
    [access.isActive, 'The account can sign in'], ...access.connections.map(({ provider, account }) => [true, `${SERVICES[provider]?.name || provider}${account ? `, ${account}` : ''}`]),
    [access.aiKeys, count(access.aiKeys, ['personal AI key', 'personal AI keys'])], [access.devices, count(access.devices, ['device with notifications', 'devices with notifications'])], [access.automations, `${count(access.automations, ['automation', 'automations'])} running with these rights`]
  ].filter(([isThere]) => isThere).map(([, text]) => text);
  const end = async () => {
    setBusy(true);
    try {
      const { journey: changed, notWithdrawn } = await lifecycleApi.endAccess(journey.id);
      onChanged(changed);
      setIsAsking(false);
      if (notWithdrawn.length) showNotice(`The access has ended here. ${notWithdrawn.map((key) => SERVICES[key]?.name || key).join(' and ')} did not answer: withdraw the access there by hand.`, 'error');
      else showNotice('The access has ended.');
    } catch (err) {
      showNotice(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };
  if (!access.isOpen) return <p className="text-xs text-neutral-400">The access ended{journey.accessEndedAt ? ` on ${showTime(journey.accessEndedAt)}` : ''}. Tasks, messages and files of the person are kept.</p>;
  return (
    <div className="space-y-3 text-xs">
      <ul className="list-inside list-disc space-y-1 text-neutral-300">{lines.map((line) => <li key={line} className="break-words">{line}</li>)}</ul>
      {!journey.isPerson && journey.status === 'ACTIVE' && <button type="button" onClick={() => setIsAsking(true)} className={DANGER}><ShieldOff className="h-3.5 w-3.5" /> End the access</button>}
      <ConfirmModal isOpen={isAsking} loading={busy} title={`End the access of ${journey.fullName}?`} confirmText="End access" cancelText="Not yet" onConfirm={end} onCancel={() => setIsAsking(false)}
        message={`${journey.day > today() ? `The last day is ${showDay(journey.day)}, so this is early. ` : ''}The account is closed, connected services are disconnected, personal AI keys are removed and automations pause. Nothing the person did is deleted. An Admin can activate the account again.`} />
    </div>
  );
};

const Report = ({ report }) => (
  <section className="space-y-2">
    <Heading>Report</Heading>
    <Facts items={[['Steps', `${report.steps.filter(({ state }) => state === 'DONE').length} done, ${report.steps.filter(({ state }) => state === 'SKIPPED').length} left out`], ['Access ended', report.accessEndedAt && showTime(report.accessEndedAt)],
      ['Handed over', report.handedOver.map(({ kind, count: number, to }) => `${count(number, WORK_LABELS[kind])} to ${to}`).join(', ')], ['Equipment returned', report.returned.map(({ name }) => name).join(', ')]]} />
  </section>
);

const invitationFor = ({ fullName, email }) => `Hello ${fullName.split(' ')[0]},\n\nyour TeamSinc account is ready. Open ${window.location.origin}/login and sign in with the Google account ${email}. Your first steps are waiting for you there.`;

/** One person who joins or leaves: in a dialog for the leadership, directly on the page for the person. */
export const Journey = ({ journey, onChanged }) => {
  const [isChanging, setIsChanging] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const isJoining = journey.kind === 'ONBOARDING';
  const isActive = journey.status === 'ACTIVE';
  const stop = async () => { try { onChanged(await lifecycleApi.cancel(journey.id)); setIsStopping(false); } catch (err) { showNotice(err.message, 'error'); } };
  const copyInvitation = async () => { await navigator.clipboard.writeText(invitationFor(journey)); };
  return (
    <div className="space-y-5">
      {journey.welcome && isJoining && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-neutral-200">{journey.welcome}</p>}
      <Facts items={[['Status', <Chip key="status" tone={STATUS_TONES[journey.status]}>{STATUS_LABELS[journey.status]}</Chip>], [isJoining ? 'First day' : 'Last day', showDay(journey.day)], ['Role', !journey.isPerson && ROLE_LABELS[journey.role]], ['Department', journey.department?.name],
        ['Email', !journey.isPerson && journey.email], ['Manager', journey.manager && <Person key="manager" person={journey.manager} />], ['Mentor', journey.mentor && <Person key="mentor" person={journey.mentor} />], ['Asked by', journey.requestedBy && <Person key="by" person={journey.requestedBy} />]]} />
      {journey.status === 'REQUESTED' && <p className="text-xs text-neutral-400">{journey.requestId ? <Link to={`/requests?request=${journey.requestId}`} className={LINK}>Open the request</Link> : null} The steps appear after the approval.</p>}

      {journey.items.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3"><Heading>Steps</Heading><span className="text-xs tabular-nums text-neutral-400">{journey.progress.done} of {journey.progress.total}</span></div>
          <Bar value={journey.progress.percent} label="Finished steps" />
          <ul className="divide-y divide-neutral-800 rounded-xl border border-neutral-800">{journey.items.map((item) => <Step key={item.id} journey={journey} item={item} onChanged={onChanged} />)}</ul>
        </section>
      )}
      {journey.articles.length > 0 && (
        <section className="space-y-2">
          <Heading>Worth reading</Heading>
          <ul className="grid gap-2 sm:grid-cols-2">{journey.articles.map(({ id, title, spaceName }) => (
            <li key={id}><Link to={`/knowledge?article=${id}`} className="flex h-full items-start gap-2 rounded-xl border border-neutral-800 px-3 py-2.5 text-xs text-white transition hover:border-neutral-600"><BookOpen className="mt-0.5 h-3.5 w-3.5 shrink-0 text-neutral-400" aria-hidden="true" /><span className="min-w-0"><span className="block break-words font-semibold">{title}</span><span className="text-neutral-400">{spaceName}</span></span></Link></li>
          ))}</ul>
        </section>
      )}
      {journey.work && <section className="space-y-2"><Heading>Work to hand over</Heading><Handover journey={journey} onChanged={onChanged} /></section>}
      {journey.assets.length > 0 && (
        <section className="space-y-2">
          <Heading>{isJoining ? 'Equipment' : 'Equipment to return'}</Heading>
          <ul className="space-y-1 text-xs text-neutral-300">{journey.assets.map(({ id, name, kind, tag }) => <li key={id}>{name}, {ASSET_LABELS[kind]}{tag && `, ${tag}`}</li>)}</ul>
          {!isJoining && journey.canManage && <p className="text-xs text-neutral-400">Take it back under <Link to="/lifecycle?tab=equipment" className={LINK}>Equipment</Link>.</p>}
        </section>
      )}
      {journey.access && <section className="space-y-2"><Heading>Access</Heading><Access journey={journey} onChanged={onChanged} /></section>}
      {journey.report && <Report report={journey.report} />}

      {(journey.canCancel || (journey.canManage && isActive)) && (
        <div className="flex flex-wrap gap-2 border-t border-neutral-800 pt-4">
          {journey.canManage && isActive && <ActionButton className={PRIMARY} failure="This could not be completed." done="Complete" onAction={async () => onChanged(await lifecycleApi.complete(journey.id))}><Check className="h-3.5 w-3.5" /> Complete</ActionButton>}
          {journey.canManage && isActive && isJoining && <ActionButton failure="The invitation could not be copied." done="Invitation copied" onAction={copyInvitation}><Copy className="h-3.5 w-3.5" /> Copy the invitation</ActionButton>}
          {journey.canManage && isActive && <button type="button" onClick={() => setIsChanging(true)} className={QUIET}>{isJoining ? 'Change day or mentor' : 'Change the last day'}</button>}
          {journey.canCancel && <button type="button" onClick={() => setIsStopping(true)} className={DANGER}>{isActive ? 'Stop' : 'Take back'}</button>}
        </div>
      )}
      <details className="text-xs"><summary className="cursor-pointer font-bold text-white">History</summary><div className="mt-3"><History entries={journey.history} words={historyWords} /></div></details>
      {isChanging && <ChangeDialog journey={journey} onSaved={onChanged} onClose={() => setIsChanging(false)} />}
      <ConfirmModal isOpen={isStopping} title={isActive ? 'Stop these steps?' : 'Take back the request?'} message={isActive ? 'The list stays in the record. The account does not change: a closed one stays closed.' : 'Nobody has to decide it any more.'} confirmText={isActive ? 'Stop' : 'Take back'} cancelText="Keep it" onConfirm={stop} onCancel={() => setIsStopping(false)} />
    </div>
  );
};
