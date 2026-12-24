import React, { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FileText, History as HistoryIcon, Workflow } from 'lucide-react';
import { automationApi } from '../../api/automationApi';
import { historyWords, RUN_LABELS, RUN_TONES, STATUS_LABELS, STATUS_TONES } from '../../components/automation/automationText';
import { RunDetails } from '../../components/automation/RunDetails';
import { NewButton, WorkflowBuilder } from '../../components/automation/WorkflowBuilder';
import ConfirmModal from '../../components/common/ConfirmModal';
import MarkdownRenderer from '../../components/common/MarkdownRenderer';
import { ActionButton, Ago, Chip, DANGER, Facts, Heading, History, Loaded, Nothing, Page, PANEL, Panel, Person, PRIMARY, QUIET, RecordDialog, Select, showTime, Tabs } from '../../components/workspace/ui';
import { useAuth } from '../../hooks/useAuth';
import { useLoaded } from '../../hooks/useLoaded';
import { showError } from '../../utils/notices';
import { describeWorkflow } from '../../utils/workflowRules';

const ReportDialog = ({ id, onClose }) => {
  const load = useCallback(() => automationApi.getReport(id), [id]);
  const { data: report, ...state } = useLoaded(load, { failure: 'This report could not be opened.' });
  return <RecordDialog wide title={report?.title || 'Report'} subtitle={report && showTime(report.createdAt)} onClose={onClose}><Loaded {...state} isEmpty={!report} empty={null}>{report && <MarkdownRenderer content={report.body} />}</Loaded></RecordDialog>;
};
const Reports = ({ onOpen }) => {
  const list = useLoaded(automationApi.getReports, { failure: 'The reports could not be loaded.' });
  const reports = list.data || [];
  return (
    <Loaded {...list} isEmpty={!reports.length} empty={<Nothing icon={FileText} title="No reports yet">Reports that an automation makes for you appear here.</Nothing>}>
      <Panel><ul className="divide-y divide-neutral-800">{reports.map(({ id, title, createdAt }) => <li key={id} className="relative flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3.5 text-xs transition hover:bg-neutral-900/60"><button type="button" onClick={() => onOpen(id)} className="min-w-0 flex-1 basis-56 break-words text-left text-sm font-semibold text-white after:absolute after:inset-0 hover:underline">{title}</button><span className="text-neutral-400">{showTime(createdAt)}</span></li>)}</ul></Panel>
    </Loaded>
  );
};

const Runs = ({ workflowId, onOpen }) => {
  const [status, setStatus] = useState('');
  const load = useCallback(() => automationApi.getRuns({ status, workflow: workflowId }), [status, workflowId]);
  const list = useLoaded(load, { tables: ['workflow_runs'], failure: 'The runs could not be loaded.' });
  const runs = list.data || [];
  return (
    <div className="space-y-3">
      <Select label="Result" value={status} onChange={setStatus} options={[['', 'Every result'], ...Object.entries(RUN_LABELS)]} />
      <Loaded {...list} isEmpty={!runs.length} empty={<Nothing icon={HistoryIcon} title="No runs">{status ? 'No run has this result.' : 'As soon as an automation starts, you see here what it did.'}</Nothing>}>
        <Panel><ul className="divide-y divide-neutral-800">
          {runs.map((run) => (
            <li key={run.id} className="relative flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-3.5 text-xs transition hover:bg-neutral-900/60">
              <div className="min-w-0 flex-1 basis-56">
                <button type="button" onClick={() => onOpen(run.id)} className="break-words text-left text-sm font-semibold text-white after:absolute after:inset-0 hover:underline">{run.workflow.name}</button>
                <p className="mt-0.5 break-words text-neutral-400">{run.error && run.status === 'FAILED' ? run.error : run.subject}</p>
              </div>
              <span className="text-neutral-400"><Ago at={run.createdAt} /></span>
              <Chip tone={RUN_TONES[run.status]}>{RUN_LABELS[run.status]}</Chip>
            </li>
          ))}
        </ul></Panel>
      </Loaded>
    </div>
  );
};

const WorkflowDetails = ({ id, onClose, onChanged, onEdit, onOpenRun, onDeleted }) => {
  const [isDeleting, setIsDeleting] = useState(false);
  const load = useCallback(() => automationApi.getWorkflow(id), [id]);
  const { data: workflow, reload, ...state } = useLoaded(load, { tables: ['workflows'], failure: 'This automation could not be loaded.' });
  const change = (status) => async () => { await automationApi.setStatus(id, status); await reload(); onChanged(); };
  const remove = async () => { try { await automationApi.remove(id); onDeleted(); } catch (err) { setIsDeleting(false); showError(err, 'The automation could not be deleted.'); } };
  return <>
    <RecordDialog wide title={workflow?.name || 'Automation'} subtitle={workflow?.description} onClose={onClose} footer={workflow && <>
      <button type="button" onClick={() => setIsDeleting(true)} className={`${DANGER} mr-auto`}>Delete</button>
      <ActionButton failure="The copy could not be made." onAction={async () => { const copy = await automationApi.copy(id); onChanged(); onEdit(copy.id); }}>Make a copy</ActionButton>
      <button type="button" className={QUIET} onClick={() => onEdit(id)}>Edit</button>
      {workflow.status === 'ACTIVE' ? <ActionButton className={PRIMARY} failure="It could not be paused." done="Paused." onAction={change('PAUSED')}>Pause</ActionButton> : <ActionButton className={PRIMARY} failure="It could not be switched on." done="Switched on." onAction={change('ACTIVE')}>Switch on</ActionButton>}
    </>}>
      <Loaded {...state} reload={reload} isEmpty={!workflow} empty={null}>
        {workflow && <>
          {workflow.pausedReason && <p role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-300">TeamSinc paused it: {workflow.pausedReason}</p>}
          <p className="whitespace-pre-line break-words rounded-xl border border-neutral-800 p-4 text-xs leading-relaxed text-neutral-200">{workflow.explanation}</p>
          <Facts items={[['State', <Chip key="s" tone={STATUS_TONES[workflow.status]}>{STATUS_LABELS[workflow.status]}</Chip>], ['Runs with the rights of', <Person key="p" person={workflow.owner} />], ['Limit', `${workflow.settings.hourlyLimit} runs in an hour`], ['Last 30 days', `Started ${workflow.runs.total} times, ${workflow.runs.done} done, ${workflow.runs.failed} failed`]]} />
          <Heading>Runs</Heading>
          <Runs workflowId={id} onOpen={onOpenRun} />
          {workflow.history.length > 0 && <><Heading>History</Heading><History entries={workflow.history} words={historyWords} /></>}
        </>}
      </Loaded>
    </RecordDialog>
    <ConfirmModal isOpen={isDeleting} title="Delete this automation?" message={`"${workflow?.name}" and the record of its runs will be deleted. What it created stays.`} confirmText="Delete" onConfirm={remove} onCancel={() => setIsDeleting(false)} />
  </>;
};

const Editor = ({ id, template, options, onSaved, onClose }) => {
  const load = useCallback(async () => (id === 'new' ? options.templates.find(({ key }) => key === template) || {} : automationApi.getWorkflow(id)), [id, template, options]);
  const { data: initial, ...state } = useLoaded(load, { failure: 'This automation could not be loaded.' });
  return <Loaded {...state} isEmpty={!initial} empty={null}>{initial && <WorkflowBuilder initial={initial} options={options} onSaved={onSaved} onClose={onClose} />}</Loaded>;
};

const Studio = ({ params, change }) => {
  const [tab, edit] = [params.get('tab') || 'list', params.get('edit')];
  const list = useLoaded(automationApi.getWorkflows, { tables: ['workflows'], failure: 'The automations could not be loaded.' });
  const options = useLoaded(automationApi.getOptions, { failure: 'The choices for automations could not be loaded.' });
  const workflows = list.data || [];
  const start = (template) => change({ edit: 'new', template });

  if (edit) {
    return <Loaded {...options} isEmpty={!options.data} empty={null}>{options.data && <Editor key={`${edit}${params.get('template')}`} id={edit} template={params.get('template')} options={options.data} onClose={() => change({ edit: '', template: '' })} onSaved={() => { list.reload(); change({ edit: '', template: '', tab: '' }); }} />}</Loaded>;
  }
  return (
    <Page wide title="Automations" description="Repeating work that TeamSinc does for you: when something happens, it checks your conditions and acts." actions={<NewButton onClick={() => start('')} />}>
      <Tabs label="Automations" value={tab} onChange={(value) => change({ tab: value === 'list' ? '' : value })} tabs={[['list', 'Automations'], ['runs', 'Runs'], ['templates', 'Templates'], ['reports', 'Reports']]} />
      {tab === 'list' && <Loaded {...list} isEmpty={!workflows.length} empty={<Nothing icon={Workflow} title="No automations yet" action={<button type="button" className={PRIMARY} onClick={() => change({ tab: 'templates' })}>See the templates</button>}>Start with a template and change it, or build one step by step.</Nothing>}>
        <ul className="grid gap-3 md:grid-cols-2">
          {workflows.map((workflow) => (
            <li key={workflow.id} className={`${PANEL} relative flex flex-col gap-3 p-4 transition hover:border-neutral-700`}>
              <div className="flex items-start justify-between gap-3"><button type="button" onClick={() => change({ workflow: workflow.id })} className="min-w-0 break-words text-left text-sm font-bold text-white after:absolute after:inset-0 hover:underline">{workflow.name}</button><Chip tone={STATUS_TONES[workflow.status]}>{STATUS_LABELS[workflow.status]}</Chip></div>
              <p className="line-clamp-4 whitespace-pre-line break-words text-xs leading-relaxed text-neutral-300">{workflow.explanation}</p>
              <p className="mt-auto text-[11px] text-neutral-400">{workflow.runs.total ? <>{workflow.runs.total} {workflow.runs.total === 1 ? 'run' : 'runs'} in 30 days{workflow.runs.failed > 0 && `, ${workflow.runs.failed} failed`}. Last <Ago at={workflow.runs.last} /></> : 'No runs in the last 30 days'}</p>
            </li>
          ))}
        </ul>
      </Loaded>}
      {tab === 'runs' && <Runs onOpen={(id) => change({ run: id })} />}
      {tab === 'reports' && <Reports onOpen={(id) => change({ report: id })} />}
      {tab === 'templates' && <Loaded {...options} isEmpty={!options.data} empty={null}>
        <ul className="grid gap-3 md:grid-cols-2">{options.data?.templates.map((template) => <li key={template.key} className={`${PANEL} flex flex-col gap-3 p-4`}><h2 className="text-sm font-bold text-white">{template.name}</h2><p className="text-xs leading-relaxed text-neutral-300">{template.description}</p><p className="whitespace-pre-line break-words text-[11px] leading-relaxed text-neutral-400">{describeWorkflow(template, {})}</p><button type="button" className={`${QUIET} mt-auto self-start`} onClick={() => start(template.key)}>Use this template</button></li>)}</ul>
      </Loaded>}
      {params.get('workflow') && !params.get('run') && <WorkflowDetails key={params.get('workflow')} id={params.get('workflow')} onChanged={list.reload} onOpenRun={(id) => change({ run: id })} onEdit={(id) => change({ edit: id, workflow: '' })} onDeleted={() => { list.reload(); change({ workflow: '' }); }} onClose={() => change({ workflow: '' })} />}
      {params.get('run') && <RunDetails key={params.get('run')} id={params.get('run')} onChanged={list.reload} onClose={() => change({ run: '' })} />}
    </Page>
  );
};

/** The Founder and Admins build automations. Everybody else finds the reports here that were sent to them. */
const Automation = () => {
  const { profile } = useAuth();
  const [params, setParams] = useSearchParams();
  const change = (values) => setParams((prev) => { const next = new URLSearchParams(prev); Object.entries(values).forEach(([key, value]) => (value ? next.set(key, value) : next.delete(key))); return next; });
  return <>
    {['FOUNDER', 'ADMIN'].includes(profile?.role) ? <Studio params={params} change={change} /> : <Page title="Reports" description="Reports that automations made for you."><Reports onOpen={(id) => change({ report: id })} /></Page>}
    {params.get('report') && <ReportDialog key={params.get('report')} id={params.get('report')} onClose={() => change({ report: '' })} />}
  </>;
};
export default Automation;
