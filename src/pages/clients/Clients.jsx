import React, { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BellRing, Handshake, Inbox, Plus } from 'lucide-react';
import { clientsApi } from '../../api/clientsApi';
import { ClientDialog, LostDialog } from '../../components/clients/ClientForms';
import { CLIENT_TONES, FORM_OPTIONS, isPast, REQUEST_TONES } from '../../components/clients/clientText';
import { ClientView, NoteRow } from '../../components/clients/ClientView';
import { Ago, Chip, Figures, Loaded, Nothing, Page, PANEL, Panel, Person, PRIMARY, SearchField, Select, showDay, Tabs } from '../../components/workspace/ui';
import { useLoaded } from '../../hooks/useLoaded';
import { CLIENT_STATUSES, OPEN_STAGES, REQUEST_STATUSES, showMoney, showSums, STAGES, winRate } from '../../utils/clients';
import { showError } from '../../utils/notices';

const TABLES = ['client_deals', 'client_notes', 'client_items', 'client_requests', 'client_messages'];
const count = (number, one, many) => `${number} ${number === 1 ? one : many}`;

/** Loads one client and keeps it up to date. */
const OpenClient = ({ id, view, onView, onBack, onChanged }) => {
  const load = useCallback(() => clientsApi.get(id), [id]);
  const loaded = useLoaded(load, { tables: TABLES, failure: 'The client could not be loaded.' });
  const [answer, setAnswer] = useState(null); // what the last change answered, until the next load
  const client = answer && (!loaded.data || answer.from === loaded.data) ? answer.client : loaded.data;
  return <Loaded {...loaded} isEmpty={!client}>{client && <ClientView client={client} view={view} onView={onView} onBack={onBack} onChanged={(changed) => { setAnswer({ client: changed, from: loaded.data }); onChanged(); }} />}</Loaded>;
};

const DealCard = ({ deal, onOpen, onMove }) => (
  <li className={`${PANEL} space-y-2.5 p-3.5 text-xs`}>
    <div><button type="button" onClick={() => onOpen(deal.clientId)} className="break-words text-left text-sm font-semibold text-white hover:underline">{deal.title}</button><p className="mt-0.5 break-words text-neutral-400">{deal.clientName}</p></div>
    {deal.value !== null && <p className="font-semibold tabular-nums text-white">{showMoney(deal.value, deal.currency)}</p>}
    {deal.closeOn && <p className={isPast(deal.closeOn) ? 'font-semibold text-red-300' : 'text-neutral-400'}>Decision {showDay(deal.closeOn, 'd MMM')}</p>}
    <div className="flex items-center justify-between gap-2"><Person person={deal.owner} fallback="No owner" /></div>
    <Select label={`Stage of ${deal.title}`} value={deal.stage} options={FORM_OPTIONS(STAGES)} onChange={(stage) => onMove(deal, stage)} className="w-full !py-2" />
  </li>
);

const Pipeline = ({ data, onOpen, onMove }) => {
  const open = data.deals.filter(({ closedAt }) => !closedAt);
  const rate = winRate(data.deals);
  return (
    <div className="space-y-5">
      <Figures items={[
        ['Open deals', open.length, showSums(open) || 'No value written down'],
        ['Decisions overdue', open.filter(({ closeOn }) => isPast(closeOn)).length],
        ['Won in 90 days', data.deals.filter(({ stage }) => stage === 'WON').length, showSums(data.deals.filter(({ stage }) => stage === 'WON'))],
        ['Share won', rate === null ? '–' : `${rate}%`, rate === null ? 'Nothing decided in 90 days' : 'of all decided in 90 days']
      ]} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{OPEN_STAGES.map((stage) => {
        const deals = open.filter((deal) => deal.stage === stage);
        return (
          <section key={stage} aria-label={STAGES[stage]} className="min-w-0 space-y-3">
            <header className="border-b border-neutral-800 pb-2"><h2 className="text-sm font-bold text-white">{STAGES[stage]} <span className="font-normal tabular-nums text-neutral-400">{deals.length}</span></h2><p className="min-h-4 text-xs tabular-nums text-neutral-400">{showSums(deals)}</p></header>
            <ul className="space-y-3">{deals.map((deal) => <DealCard key={deal.id} deal={deal} onOpen={onOpen} onMove={onMove} />)}</ul>
            {!deals.length && <p className="text-xs text-neutral-400">No deals here.</p>}
          </section>
        );
      })}</div>
    </div>
  );
};

const ClientList = ({ clients, onOpen }) => {
  const [words, setWords] = useState('');
  const [status, setStatus] = useState('');
  const shown = clients.filter((client) => (!status || client.status === status) && `${client.name} ${client.industry} ${client.owner?.full_name || ''}`.toLowerCase().includes(words.trim().toLowerCase()));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2"><SearchField label="Search clients" value={words} onChange={setWords} /><Select label="Status" value={status} onChange={setStatus} options={[['', 'Every status'], ...FORM_OPTIONS(CLIENT_STATUSES)]} /></div>
      {!shown.length ? <Nothing icon={Handshake} title="Nothing found">Try other words or another status.</Nothing> : <Panel><ul className="divide-y divide-neutral-800">{shown.map((client) => (
        <li key={client.id} className="relative flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3.5 text-xs transition hover:bg-neutral-900/60">
          <div className="min-w-0 flex-1 basis-56">
            <button type="button" onClick={() => onOpen(client.id)} className="break-words text-left text-sm font-semibold text-white after:absolute after:inset-0 hover:underline">{client.name}</button>
            <p className="mt-0.5 text-neutral-400">{[client.industry, client.openDeals && count(client.openDeals, 'open deal', 'open deals'), client.projects && count(client.projects, 'project', 'projects')].filter(Boolean).join(', ')}</p>
          </div>
          <span className="text-neutral-400">{client.lastContactAt ? <>Last contact <Ago at={client.lastContactAt} /></> : 'No contact written down'}</span>
          <span className="relative"><Person person={client.owner} fallback="No owner" /></span>
          <Chip tone={CLIENT_TONES[client.status]}>{CLIENT_STATUSES[client.status]}</Chip>
        </li>
      ))}</ul></Panel>}
    </div>
  );
};

const Clients = () => {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'pipeline';
  const openId = params.get('client');
  const [adding, setAdding] = useState(false);
  const [lost, setLost] = useState(null);
  const list = useLoaded(clientsApi.getOverview, { tables: TABLES, failure: 'The clients could not be loaded.' });
  const { data, reload } = list;
  const change = (values) => setParams((prev) => { const next = new URLSearchParams(prev); Object.entries(values).forEach(([key, value]) => (value ? next.set(key, value) : next.delete(key))); return next; });
  const open = (id, view = '') => change({ client: id, view });
  const move = async (deal, stage) => {
    if (stage === 'LOST') return setLost(deal);
    try { await clientsApi.moveDeal(deal.clientId, deal.id, { stage }); } catch (err) { showError(err, 'The deal could not be moved.'); }
    return reload();
  };

  if (openId) {
    return (
      <Page title="Clients" wide>
        <OpenClient key={openId} id={openId} view={params.get('view') || 'overview'} onView={(view) => change({ view: view === 'overview' ? '' : view })} onChanged={reload} onBack={() => { reload(); change({ client: '', view: '' }); }} />
      </Page>
    );
  }
  return (
    <Page title="Clients" wide description="Who you work for, what they ask for, and what you share with them. You see the clients you look after; the Founder and Admins see all."
      actions={<button type="button" className={PRIMARY} onClick={() => setAdding(true)}><Plus className="h-4 w-4" aria-hidden="true" /> Add a client</button>}>
      <Tabs label="Clients" value={tab} onChange={(value) => change({ tab: value === 'pipeline' ? '' : value })} tabs={[['pipeline', 'Pipeline'], ['clients', 'Clients'], ['followups', 'Follow-ups', data?.followUps.length], ['requests', 'Requests', data?.requests.length]]} />
      <Loaded {...list} isEmpty={!data?.clients.length} empty={<Nothing icon={Handshake} title="No clients yet" action={<button type="button" className={PRIMARY} onClick={() => setAdding(true)}>Add a client</button>}>Start with a name. Contacts, deals, projects and the portal come later.</Nothing>}>{data && <>
        {tab === 'pipeline' && <Pipeline data={data} onOpen={open} onMove={move} />}
        {tab === 'clients' && <ClientList clients={data.clients} onOpen={open} />}
        {tab === 'followups' && (data.followUps.length === 0 ? <Nothing icon={BellRing} title="Nothing to follow up">When you write down a call or meeting, you can add a day to follow up.</Nothing>
          : <Panel><ul className="divide-y divide-neutral-800">{data.followUps.map((note) => <NoteRow key={note.id} note={note} showClient onOpen={() => open(note.clientId, 'history')} onDone={async (one, isDone) => { await clientsApi.setFollowUp(one.clientId, one.id, isDone); await reload(); }} />)}</ul></Panel>)}
        {tab === 'requests' && (data.requests.length === 0 ? <Nothing icon={Inbox} title="No open requests">Requests that clients send in the portal appear here.</Nothing>
          : <Panel><ul className="divide-y divide-neutral-800">{data.requests.map((request) => (
            <li key={request.id} className="relative flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3.5 text-xs transition hover:bg-neutral-900/60">
              <div className="min-w-0 flex-1 basis-56"><button type="button" onClick={() => open(request.clientId, 'portal')} className="break-words text-left text-sm font-semibold text-white after:absolute after:inset-0 hover:underline">{request.title}</button><p className="mt-0.5 text-neutral-400">{[request.clientName, request.contactName].filter(Boolean).join(', ')}, <Ago at={request.createdAt} /></p></div>
              <Chip tone={REQUEST_TONES[request.status]}>{REQUEST_STATUSES[request.status]}</Chip>
            </li>
          ))}</ul></Panel>)}
      </>}</Loaded>
      {adding && <ClientDialog onSaved={(client) => { reload(); open(client.id); }} onClose={() => setAdding(false)} />}
      {lost && <LostDialog deal={lost} onSaved={reload} onClose={() => { setLost(null); reload(); }} />}
    </Page>
  );
};

export default Clients;
