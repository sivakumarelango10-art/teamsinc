import React, { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Flag } from 'lucide-react';
import { contentReportsApi } from '../../api/contentReportsApi';
import { Field, FIELD, FormDialog } from '../../components/common/FormDialog';
import { Ago, Chip, Loaded, Nothing, Page, PANEL, Person, QUIET, Tabs } from '../../components/workspace/ui';
import { useAuth } from '../../hooks/useAuth';
import { useLoaded } from '../../hooks/useLoaded';
import { REPORT_KINDS, REPORT_REASONS, REPORT_STATUSES } from '../../utils/contentReports';

const TABLES = ['content_reports'];

const DecisionDialog = ({ report, onDecided, onClose }) => {
  const [status, setStatus] = useState('');
  const [answer, setAnswer] = useState('');
  return (
    <FormDialog title="Decide about this report" submitLabel="Save decision" failure="The decision could not be saved." canSubmit={Boolean(status)} onSubmit={async () => { await contentReportsApi.decide(report.id, { status, answer }); await onDecided(); }} onClose={onClose}>
      <Field label="Decision">
        <select data-autofocus required value={status} onChange={(e) => setStatus(e.target.value)} className={FIELD}>
          <option value="">Choose a decision</option>
          {['ACTED', 'DISMISSED'].map((key) => <option key={key} value={key}>{REPORT_STATUSES[key][0]}</option>)}
        </select>
      </Field>
      <Field label={`Answer to ${report.reporter?.full_name || 'the person who sent it'}`} optional>
        <textarea rows={4} maxLength={1000} value={answer} onChange={(e) => setAnswer(e.target.value)} className={FIELD} />
      </Field>
      <p className="text-xs leading-relaxed text-neutral-400">This records your decision. It does not delete the message or change an account. The report is removed after 90 days.</p>
    </FormDialog>
  );
};

const Report = ({ report, isReviewer, onDecide }) => {
  const [label, tone] = REPORT_STATUSES[report.status];
  return (
    <li className={`${PANEL} space-y-3 p-4`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-white">{REPORT_REASONS[report.reason]}</h2>
          <p className="mt-0.5 break-words text-xs text-neutral-400">{[...new Set([REPORT_KINDS[report.kind], report.place])].filter(Boolean).join(', ')}, <Ago at={report.createdAt} /></p>
        </div>
        <Chip tone={tone}>{label}</Chip>
      </div>
      {(report.content || report.fileName) && (
        <blockquote className="max-h-60 overflow-y-auto whitespace-pre-line break-words rounded-xl bg-neutral-900 p-3 text-xs leading-relaxed text-neutral-200" tabIndex={0} aria-label="What was reported">
          {report.content}
          {report.fileName && <span className="block text-neutral-400">File: {report.fileName}</span>}
        </blockquote>
      )}
      {report.note && <p className="whitespace-pre-line break-words text-xs leading-relaxed text-neutral-200">{report.note}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-neutral-300">
        <div className="flex min-w-0 flex-wrap gap-x-5 gap-y-2">
          {report.kind !== 'AI_ANSWER' && <span className="inline-flex items-center gap-1.5">About <Person person={report.reported} fallback="a deleted account" /></span>}
          {isReviewer && <span className="inline-flex items-center gap-1.5">Sent by <Person person={report.reporter} fallback="a deleted account" /></span>}
          {report.decidedAt && <span className="inline-flex items-center gap-1.5">Decided by <Person person={report.decidedBy} fallback="a deleted account" /></span>}
        </div>
        {report.canDecide && <button type="button" onClick={() => onDecide(report)} className={QUIET}>Decide</button>}
      </div>
      {report.answer && <p className="whitespace-pre-line break-words border-t border-neutral-800 pt-3 text-xs leading-relaxed text-neutral-200">{report.answer}</p>}
    </li>
  );
};

/** The Founder and Admins decide here. Everybody else sees what became of their own reports. */
const ContentReports = () => {
  const { isFounder, isAdmin } = useAuth();
  const isReviewer = isFounder || isAdmin;
  const [params, setParams] = useSearchParams();
  const [deciding, setDeciding] = useState(null);
  const list = useLoaded(contentReportsApi.getReports, { tables: TABLES, failure: 'The reports could not be loaded.' });
  const tab = params.get('tab') === 'decided' ? 'decided' : 'open';
  const open = (list.data || []).filter(({ status }) => status === 'OPEN');
  const shown = tab === 'open' ? open : (list.data || []).filter(({ status }) => status !== 'OPEN');

  return (
    <Page title="Reported content" description={isReviewer ? 'Messages, profiles and Copilot answers that somebody reported. You see a copy of what was reported, not the chat. A report about yourself goes to the others who decide.' : 'What you reported, and what was decided.'}>
      <Tabs label="Reports" tabs={[['open', 'Open', open.length], ['decided', 'Decided']]} value={tab} onChange={(value) => setParams(value === 'open' ? {} : { tab: value })} />
      <Loaded {...list} isEmpty={!shown.length} empty={<Nothing icon={Flag} title={tab === 'open' ? 'No open reports' : 'Nothing decided yet'}>To report something, use the flag next to a message or a Copilot answer, or the Report button on a profile.</Nothing>}>
        <ul className="space-y-3">{shown.map((report) => <Report key={report.id} report={report} isReviewer={isReviewer} onDecide={setDeciding} />)}</ul>
      </Loaded>
      {deciding && <DecisionDialog report={deciding} onDecided={list.reload} onClose={() => setDeciding(null)} />}
    </Page>
  );
};

export default ContentReports;
