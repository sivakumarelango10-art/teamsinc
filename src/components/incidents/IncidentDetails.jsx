import React, { useCallback, useState } from 'react';
import { Pencil, Sparkles, Trash2 } from 'lucide-react';
import { incidentsApi } from '../../api/incidentsApi';
import { useAuth } from '../../hooks/useAuth';
import { useLoaded } from '../../hooks/useLoaded';
import { showError } from '../../utils/notices';
import ConfirmModal from '../common/ConfirmModal';
import MarkdownRenderer from '../common/MarkdownRenderer';
import { ActionButton, Chip, Facts, FileList, FilePicker, Heading, Person, PRIMARY, QUIET, RecordDialog, showTime } from '../workspace/ui';
import { IncidentDialog, StatusDialog, TextDialog, UpdateDialog } from './IncidentForms';
import { SEVERITY_TONES, STATUS_LABELS, STATUS_TONES, TYPE_LABELS, UPDATE_KINDS } from './incidentText';

const Assistant = ({ incident, onDraft, onHypothesis }) => {
  const [result, setResult] = useState(null);
  const ask = (task) => async () => setResult({ task, ...await incidentsApi.assist(incident.id, task) });
  return (
    <section className="space-y-3"><Heading>Help from the AI</Heading>
      <div className="flex flex-wrap gap-2">
        {[['summary', 'Summarise'], ['causes', 'Possible causes'], ['timeline', 'Write the timeline'], ['postmortem', 'Draft a postmortem']].map(([task, label]) => <ActionButton key={task} failure="The AI could not help with this." onAction={ask(task)}><Sparkles className="h-3.5 w-3.5" /> {label}</ActionButton>)}
      </div>
      {result?.text && (
        <div className="space-y-3 rounded-xl border border-neutral-800 p-4">
          <MarkdownRenderer content={result.text} className="article-text break-words" />
          <p className="text-[11px] text-neutral-400">Written by the AI from the entries of this incident. Check it before you use it.</p>
          {result.task === 'postmortem' && <button type="button" className={QUIET} onClick={() => onDraft(result.text)}>Use as postmortem</button>}
        </div>
      )}
      {result?.causes && (
        <div className="space-y-2">
          <p className="text-xs text-amber-300">These are guesses. Nobody has checked them.</p>
          {result.causes.map((item, index) => (
            <div key={index} className="space-y-1 rounded-xl border border-neutral-800 p-3 text-xs leading-relaxed text-neutral-200">
              <p className="font-semibold text-white">{item.cause}</p><p>Why: {item.why}</p><p>How to check: {item.check}</p>{item.remedy && <p>If confirmed: {item.remedy}</p>}
              <button type="button" className="font-semibold text-sky-300 hover:underline" onClick={() => onHypothesis(`${item.cause}\nHow to check: ${item.check}`)}>Add as a guess</button>
            </div>
          ))}
          {!result.causes.length && <p className="text-xs text-neutral-400">The entries do not point to a cause yet.</p>}
        </div>
      )}
    </section>
  );
};

export const IncidentDetails = ({ id, labels, canAssign, onChanged, onOpen, onClose }) => {
  const { isFounder } = useAuth();
  const load = useCallback(() => incidentsApi.getIncident(id), [id]);
  const { data: incident, error, reload } = useLoaded(load, { tables: ['incidents', 'incident_updates'], failure: 'The incident could not be opened.' });
  const [dialog, setDialog] = useState(null);
  const close = () => setDialog(null);
  const saved = async () => { onChanged(); await reload(); };
  if (incident?.id !== id) return <RecordDialog wide title={error ? 'Incident' : 'Loading the incident'} onClose={onClose}>{error && <p role="alert" className="text-xs text-red-300">{error}</p>}</RecordDialog>;
  const { canManage, canWrite } = incident;

  return (
    <>
      <RecordDialog wide title={incident.title} onClose={onClose}
        subtitle={<span className="flex flex-wrap items-center gap-2"><span className="font-mono">{incident.reference}</span><Chip tone={SEVERITY_TONES[incident.severity]}>{incident.severity}: {labels[incident.severity]}</Chip><Chip tone={STATUS_TONES[incident.status]}>{STATUS_LABELS[incident.status]}</Chip>{incident.source === 'SYSTEM' && <Chip>Found by TeamSinc</Chip>}</span>}
        footer={canWrite && (
          <>
            {isFounder && <button type="button" className={QUIET} onClick={() => setDialog({ type: 'delete' })}><Trash2 className="h-3.5 w-3.5" /> Delete</button>}
            {canManage && <button type="button" className={QUIET} onClick={() => setDialog({ type: 'edit' })}><Pencil className="h-3.5 w-3.5" /> Change</button>}
            <button type="button" className={canManage ? QUIET : PRIMARY} onClick={() => setDialog({ type: 'update' })}>Add an update</button>
            {canManage && <button type="button" className={PRIMARY} onClick={() => setDialog({ type: 'status' })}>Change status</button>}
          </>
        )}>
        {error && <p role="alert" className="text-xs text-red-300">{error}</p>}
        {incident.description && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-neutral-200">{incident.description}</p>}
        <Facts items={[
          ['Kind', TYPE_LABELS[incident.type]], ['Affected', incident.impact], ['Service', incident.service], ['Looked after by', <Person key="o" person={incident.owner} />], ['Reported by', incident.source === 'SYSTEM' ? 'TeamSinc' : <Person key="r" person={incident.reporter} fallback="Former member" />],
          ['Detected', showTime(incident.detectedAt)], ['Resolved', incident.resolvedAt && showTime(incident.resolvedAt)], ['Deployment', incident.deployment], ['Bug report', incident.bug && `${incident.bug.title} (${incident.bug.status.toLowerCase().replace('_', ' ')})`]
        ]} />
        {[['rootCause', 'Root cause', incident.rootCause, 8000], ['resolution', 'Resolution', incident.resolution], ['postmortem', 'Postmortem', incident.postmortem, 40000]].filter(([, , text, max]) => text || (canManage && max)).map(([key, label, text, max]) => (
          <section key={key} className="space-y-2">
            <div className="flex items-center justify-between"><Heading>{label}</Heading>{canManage && max && <button type="button" className="text-xs font-semibold text-sky-300 hover:underline" onClick={() => setDialog({ type: 'text', key, label, text, max })}>{text ? 'Change' : 'Write it'}</button>}</div>
            {text ? <MarkdownRenderer content={text} className="article-text break-words" /> : <p className="text-xs text-neutral-400">{key === 'rootCause' ? 'Not known yet.' : 'Not written yet.'}</p>}
          </section>
        ))}
        <section className="space-y-3"><Heading>Timeline</Heading>
          <ol className="space-y-3 border-l border-neutral-800 pl-4">
            {incident.updates.map((update) => (
              <li key={update.id} className="space-y-1 text-xs text-neutral-200">
                <p className="flex flex-wrap items-center gap-2"><Chip tone={UPDATE_KINDS[update.kind].tone}>{update.kind === 'STATUS' ? STATUS_LABELS[update.status] : UPDATE_KINDS[update.kind].label}</Chip>{update.author ? <Person person={update.author} /> : <span className="font-semibold text-white">TeamSinc</span>}{update.origin === 'AI' && <span className="text-neutral-400">suggested by the AI</span>}<span className="text-neutral-400">{showTime(update.at)}</span></p>
                <p className={`whitespace-pre-wrap break-words leading-relaxed ${update.kind === 'DISPROVED' ? 'text-neutral-400 line-through' : ''}`}>{update.body}</p>
              </li>
            ))}
          </ol>
        </section>
        {canManage && <Assistant incident={incident} onDraft={(text) => setDialog({ type: 'text', key: 'postmortem', label: 'Postmortem', text, max: 40000 })} onHypothesis={(body) => setDialog({ type: 'update', start: { kind: 'HYPOTHESIS', body, origin: 'AI' } })} />}
        {incident.related.length > 0 && <section className="space-y-2"><Heading>Same service or same time</Heading><ul className="space-y-1.5 text-xs">{incident.related.map((other) => <li key={other.id}><button type="button" onClick={() => onOpen(other.id)} className="text-left font-semibold text-sky-300 hover:underline">{other.reference} {other.title}</button> <span className="text-neutral-400">{STATUS_LABELS[other.status]}, {showTime(other.detectedAt)}</span></li>)}</ul></section>}
        {(incident.files.length > 0 || canWrite) && <section className="space-y-2"><Heading>Files</Heading><FileList files={incident.files} />{canWrite && <FilePicker files={[]} onChange={async (files) => { try { await incidentsApi.addFiles(id, files); await reload(); } catch (err) { showError(err, 'The files could not be added.'); } }} />}</section>}
      </RecordDialog>

      {dialog?.type === 'edit' && <IncidentDialog incident={incident} labels={labels} canAssign={canAssign} onSaved={saved} onClose={close} />}
      {dialog?.type === 'status' && <StatusDialog incident={incident} onSaved={saved} onClose={close} />}
      {dialog?.type === 'update' && <UpdateDialog incident={incident} start={dialog.start} onSaved={saved} onClose={close} />}
      {dialog?.type === 'text' && <TextDialog title={dialog.label} label={dialog.key === 'rootCause' ? 'What caused it, and how you verified it' : 'Text'} value={dialog.text} max={dialog.max} onSave={async (text) => { await incidentsApi.change(id, { [dialog.key]: text }); await saved(); }} onClose={close} />}
      <ConfirmModal isOpen={dialog?.type === 'delete'} title="Delete this incident?" message="Its timeline, postmortem and files are deleted. This cannot be undone. Close it instead to keep the record." onCancel={close}
        onConfirm={async () => { try { await incidentsApi.remove(id); onChanged(); onClose(); } catch (err) { showError(err, 'The incident could not be deleted.'); close(); } }} />
    </>
  );
};
