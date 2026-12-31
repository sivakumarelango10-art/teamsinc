import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FolderKanban, Inbox, LogOut, Plus } from 'lucide-react';
import { portalApi } from '../../api/portalApi';
import { Conversation, RequestCard, SharedItem, SharedProjects } from '../../components/clients/PortalParts';
import BrandLogo from '../../components/common/BrandLogo';
import { DemoBar } from '../../components/common/DemoBar';
import { FIELD, Field, FormDialog } from '../../components/common/FormDialog';
import { LegalLinks } from '../../components/common/LegalLinks';
import { ActionButton, Loaded, Nothing, Page, PANEL, Panel, PRIMARY, QUIET, Tabs } from '../../components/workspace/ui';
import { useAuth } from '../../hooks/useAuth';
import { useLoaded } from '../../hooks/useLoaded';

const NEWS_MS = 30_000;

const RequestDialog = ({ projects, onSend, onClose }) => {
  const [values, setValues] = useState({ title: '', description: '', projectId: '' });
  const on = (field) => (event) => setValues((prev) => ({ ...prev, [field]: event.target.value }));
  return (
    <FormDialog title="New request" submitLabel="Send request" failure="The request could not be sent." onSubmit={() => onSend(values)} onClose={onClose}>
      <Field label="What do you need?"><input data-autofocus required minLength={2} maxLength={200} value={values.title} onChange={on('title')} className={FIELD} /></Field>
      <Field label="Details" optional><textarea rows={5} maxLength={8000} value={values.description} onChange={on('description')} className={FIELD} /></Field>
      {projects.length > 0 && <Field label="Project" optional><select value={values.projectId} onChange={on('projectId')} className={FIELD}><option value="">None in particular</option>{projects.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}</select></Field>}
    </FormDialog>
  );
};

const ChangesDialog = ({ item, onSend, onClose }) => {
  const [feedback, setFeedback] = useState('');
  return (
    <FormDialog title={`Changes to "${item.title}"`} submitLabel="Send" failure="Your answer could not be sent." onSubmit={() => onSend(feedback)} onClose={onClose}>
      <Field label="What should change?"><textarea data-autofocus required rows={5} maxLength={4000} value={feedback} onChange={(event) => setFeedback(event.target.value)} className={FIELD} /></Field>
    </FormDialog>
  );
};

/** What a client sees. It has no part of the workspace around it: no menu, chats, people or Copilot. */
const Portal = () => {
  const { logout } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'projects';
  const loaded = useLoaded(portalApi.open, { failure: 'Your portal could not be loaded.' });
  const [changed, setChanged] = useState(null);
  const [since, setSince] = useState(undefined); // the last visit, from the first answer of this one
  const [dialog, setDialog] = useState(null); // 'request' or an entry to change
  const { data, reload } = loaded;
  if (data && since === undefined) setSince(data.since);

  // Clients cannot listen to the database, so the page asks from time to time.
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === 'visible') reload(); }, NEWS_MS);
    return () => clearInterval(timer);
  }, [reload]);

  const portal = data && { ...data, ...(changed?.from === data && changed.portal) };
  const save = async (call) => { setChanged({ from: data, portal: await call }); };
  const { projects = [], items = [], requests = [], messages = [], people = [] } = portal || {};
  const waiting = items.filter(({ review }) => review === 'ASKED');
  const answers = (item) => item.review === 'ASKED' && <>
    <ActionButton className={PRIMARY} failure="Your answer could not be sent." done="Accepted" onAction={() => save(portalApi.review(item.id, { review: 'ACCEPTED' }))} aria-label={`Accept ${item.title}`}>Accept</ActionButton>
    <button type="button" className={QUIET} onClick={() => setDialog(item)} aria-label={`Ask for changes to ${item.title}`}>Ask for changes</button>
  </>;
  const isNew = (item) => Boolean(since) && item.sharedAt > since;
  const isMine = ({ isFromClient }) => isFromClient;
  const titleOf = (id) => projects.find((project) => project.id === id)?.title;
  const names = people.map(({ name }) => name).join(', ');

  return (
    <div className="min-h-screen bg-black text-neutral-100">
      <DemoBar />
      <header className="border-b border-neutral-800">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <BrandLogo size="small" />
          <button type="button" onClick={logout} className={QUIET}><LogOut className="h-3.5 w-3.5" aria-hidden="true" /> Sign out</button>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-4 pt-8 sm:px-6">
        <Loaded {...loaded} isEmpty={!portal}>{portal && (
          <Page title={portal.me.clientName} description={names ? `${names} ${people.length === 1 ? 'looks' : 'look'} after you.` : 'Signed in to your portal.'} actions={<button type="button" className={PRIMARY} onClick={() => setDialog('request')}><Plus className="h-4 w-4" aria-hidden="true" /> New request</button>}>
            {waiting.length > 0 && (
              <section aria-labelledby="waiting" className={`${PANEL} border-neutral-500`}>
                <h2 id="waiting" className="px-4 pt-4 text-base font-bold text-white sm:px-5">{waiting.length === 1 ? 'We need your answer' : `We need ${waiting.length} answers from you`}</h2>
                <ul className="divide-y divide-neutral-800">{waiting.map((item) => <SharedItem key={item.id} item={item} actions={answers(item)} />)}</ul>
              </section>
            )}
            <Tabs label="Your portal" value={tab} onChange={(value) => setParams(value === 'projects' ? {} : { tab: value })} tabs={[['projects', 'Projects'], ['requests', 'Requests', requests.filter(({ status }) => ['NEW', 'IN_PROGRESS'].includes(status)).length], ['messages', 'Messages']]} />
            {tab === 'projects' && (projects.length + items.length === 0
              ? <Nothing icon={FolderKanban} title="Nothing shared yet">Progress, documents and results appear here as soon as they are shared with you.</Nothing>
              : <SharedProjects projects={projects} items={items.filter(({ review }) => review !== 'ASKED')} isNew={isNew} />)}
            {tab === 'requests' && (requests.length === 0
              ? <Nothing icon={Inbox} title="No requests">Send one when you need something new or something changed.</Nothing>
              : <Panel><ul className="divide-y divide-neutral-800">{requests.map((request) => <RequestCard key={request.id} request={request} projectTitle={titleOf(request.projectId)} messages={messages} isMine={isMine} onSend={(values) => save(portalApi.sendMessage(values))} />)}</ul></Panel>)}
            {tab === 'messages' && <section className={`${PANEL} p-4 sm:p-5`}><Conversation messages={messages.filter(({ requestId }) => !requestId)} isMine={isMine} onSend={(body) => save(portalApi.sendMessage({ body }))} empty={names ? `Write to ${names}.` : 'Write to us.'} /></section>}
            <footer className="space-y-1 border-t border-neutral-800 pt-5 text-xs text-neutral-400"><p>Signed in as {portal.me.name}, {portal.me.email}</p><LegalLinks className="justify-start" /></footer>
          </Page>
        )}</Loaded>
      </main>
      {dialog === 'request' && <RequestDialog projects={projects} onSend={async (values) => { await save(portalApi.sendRequest(values)); setParams({ tab: 'requests' }); }} onClose={() => setDialog(null)} />}
      {dialog?.id && <ChangesDialog item={dialog} onSend={(feedback) => save(portalApi.review(dialog.id, { review: 'CHANGES', feedback }))} onClose={() => setDialog(null)} />}
    </div>
  );
};

export default Portal;
