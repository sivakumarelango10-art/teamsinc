import React, { useCallback, useDeferredValue, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ClipboardCheck, Plus, Settings2 } from 'lucide-react';
import { requestsApi } from '../../api/requestsApi';
import { CategoryDialog, NewRequestDialog } from '../../components/requests/RequestForms';
import { RequestDialog } from '../../components/requests/RequestDialog';
import { approverName, REQUEST_STATUS } from '../../components/requests/requestText';
import { Ago, Chip, Loaded, Nothing, Page, Panel, PRIMARY, PRIORITY_LABELS, PriorityChip, QUIET, SearchField, Select, showDay, Tabs } from '../../components/workspace/ui';
import { useAuth } from '../../hooks/useAuth';
import { useLoaded } from '../../hooks/useLoaded';

const EMPTY = {
  inbox: ['Nothing waits for you', 'Requests that need your decision appear here.'],
  mine: ['You have not made a request', 'Ask for equipment, access to a project or anything else that needs a decision.'],
  overdue: ['Nothing is late', 'Requests that pass their date appear here.']
};

const RequestRow = ({ request, onOpen }) => (
  <li>
    <button type="button" onClick={() => onOpen(request.id)} className="grid w-full gap-x-4 gap-y-1.5 px-4 py-3.5 text-left transition hover:bg-neutral-900/70 sm:grid-cols-[minmax(0,1fr)_11rem_8.5rem] sm:items-center">
      <span className="min-w-0">
        <span className="flex items-center gap-2"><span className="truncate text-sm font-semibold text-white">{request.title}</span><PriorityChip value={request.priority} /></span>
        <span className="mt-0.5 block truncate text-xs text-neutral-400">{request.reference}, {request.category.name}, {request.requester.full_name}</span>
      </span>
      <span className="text-xs text-neutral-400">{request.status === 'PENDING' ? <>Decides: {approverName(request)}</> : <Ago at={request.decidedAt || request.updatedAt} />}</span>
      <span className="flex items-center gap-2 sm:justify-end">
        {request.isOverdue ? <Chip tone="bad">Overdue</Chip> : <Chip tone={REQUEST_STATUS[request.status].tone}>{REQUEST_STATUS[request.status].label}</Chip>}
        {request.status === 'PENDING' && !request.isOverdue && <span className="text-[11px] text-neutral-400">{showDay(request.dueAt, 'd MMM')}</span>}
      </span>
    </button>
  </li>
);

const Requests = () => {
  const { isFounder, isAdmin } = useAuth();
  const canManage = isFounder || isAdmin;
  const [params, setParams] = useSearchParams();
  const box = params.get('box') || 'inbox';
  const openId = params.get('request');
  const [filters, setFilters] = useState({ search: '', category: '', priority: '' });
  const [dialog, setDialog] = useState(null);
  const search = useDeferredValue(filters.search);

  const loadOverview = useCallback(() => requestsApi.getOverview(), []);
  const loadList = useCallback(() => (box === 'kinds' ? Promise.resolve([]) : requestsApi.getRequests({ box, search, category: filters.category, priority: filters.priority })), [box, search, filters.category, filters.priority]);
  const overview = useLoaded(loadOverview, { tables: ['requests'], failure: 'The requests could not be loaded.' });
  const list = useLoaded(loadList, { tables: ['requests'], failure: 'The requests could not be loaded.' });
  const { counts = {}, categories = [], approvers = [] } = overview.data || {};

  const go = (changes) => setParams((prev) => {
    const next = new URLSearchParams(prev);
    for (const [key, value] of Object.entries(changes)) { if (value) next.set(key, value); else next.delete(key); }
    return next;
  });
  // Other pages open the form with ?new=1. The address is cleaned at once, so a reload does not open it again.
  useEffect(() => {
    if (!params.get('new')) return;
    setDialog({ type: 'new', initial: { projectId: params.get('project') || '' } });
    setParams((prev) => { const next = new URLSearchParams(prev); ['new', 'project'].forEach((key) => next.delete(key)); return next; }, { replace: true });
  }, [params, setParams]);
  const reload = () => { overview.reload(); list.reload(); };
  const [emptyTitle, emptyText] = EMPTY[box] || ['No requests here', 'Nothing matches this list and its filters.'];

  return (
    <Page
      title="Requests" description="Ask for what you need, and decide what waits for you. Leave, expenses, timesheets, documents and automations are approved here too."
      actions={<button type="button" className={PRIMARY} disabled={!categories.length} onClick={() => setDialog({ type: 'new' })}><Plus className="h-4 w-4" /> New request</button>}
    >
      <Tabs label="Lists of requests" value={box} onChange={(value) => go({ box: value })} tabs={[
        ['inbox', 'Waiting for me', counts.inbox], ['mine', 'Made by me'], ['overdue', 'Overdue', counts.overdue], ['approved', 'Approved'], ['rejected', 'Rejected'], ['recent', 'Recently decided'], ['all', 'All'],
        ...(canManage ? [['kinds', 'Kinds of requests']] : [])
      ]} />

      {box === 'kinds' && canManage ? (
        <Panel title="Kinds of requests" actions={<button type="button" className={QUIET} onClick={() => setDialog({ type: 'category' })}><Plus className="h-3.5 w-3.5" /> New kind</button>}>
          <Loaded {...overview} isEmpty={!overview.data} />
          <ul className="divide-y divide-neutral-800">
            {categories.map((category) => (
              <li key={category.id} className="flex flex-wrap items-center gap-3 px-4 py-3.5">
                <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-white">{category.name}</span><span className="block text-xs text-neutral-400">{category.description}</span></span>
                {!category.isActive && <Chip>Off</Chip>}{category.allowSelfApproval && <Chip tone="warn">Own approval allowed</Chip>}
                <span className="text-xs text-neutral-400">{category.stages.length === 1 ? '1 step' : `${category.stages.length} steps`}, {category.dueDays} days</span>
                <button type="button" onClick={() => setDialog({ type: 'category', category })} className={QUIET}><Settings2 className="h-3.5 w-3.5" /> Change</button>
              </li>
            ))}
          </ul>
        </Panel>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <SearchField label="Search by title, person or number" value={filters.search} onChange={(value) => setFilters((prev) => ({ ...prev, search: value }))} />
            <Select label="Kind of request" value={filters.category} onChange={(value) => setFilters((prev) => ({ ...prev, category: value }))} options={[['', 'Every kind'], ...categories.map(({ id, name }) => [id, name])]} />
            <Select label="Priority" value={filters.priority} onChange={(value) => setFilters((prev) => ({ ...prev, priority: value }))} options={[['', 'Every priority'], ...Object.entries(PRIORITY_LABELS)]} />
          </div>
          <Loaded {...list} isEmpty={!list.data?.length} empty={<Nothing icon={ClipboardCheck} title={emptyTitle}>{emptyText}</Nothing>}>
            <Panel><ul className="divide-y divide-neutral-800">{list.data?.map((request) => <RequestRow key={request.id} request={request} onOpen={(id) => go({ request: id })} />)}</ul></Panel>
          </Loaded>
        </>
      )}

      {openId && <RequestDialog id={openId} approvers={approvers} onChanged={reload} onClose={() => go({ request: null })} />}
      {dialog?.type === 'new' && categories.length > 0 && <NewRequestDialog categories={categories} initial={dialog.initial} onSaved={(request) => { reload(); go({ box: 'mine', request: request.id }); }} onClose={() => setDialog(null)} />}
      {dialog?.type === 'category' && <CategoryDialog category={dialog.category} people={approvers} isFounder={isFounder} onSaved={overview.reload} onClose={() => setDialog(null)} />}
    </Page>
  );
};

export default Requests;
