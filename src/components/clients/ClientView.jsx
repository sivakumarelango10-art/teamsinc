import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Copy, ExternalLink, Pencil, Plus, Trash2 } from 'lucide-react';
import { clientsApi } from '../../api/clientsApi';
import { useAuth } from '../../hooks/useAuth';
import { CLIENT_KINDS, CLIENT_STATUSES, NOTE_KINDS, REQUEST_STATUSES, showMoney, STAGES } from '../../utils/clients';
import ConfirmModal from '../common/ConfirmModal';
import { showError } from '../../utils/notices';
import { ActionButton, Chip, DANGER, Facts, History, PANEL, Panel, Person, PRIMARY, QUIET, RecordDialog, Select, showDay, showTime, Tabs } from '../workspace/ui';
import { ClientDialog, ContactDialog, DealDialog, ItemDialog, NoteDialog, ProjectDialog, TaskDialog, TeamDialog } from './ClientForms';
import { CLIENT_TONES, FORM_OPTIONS, historyWords, invitationFor, isPast, STAGE_TONES } from './clientText';
import { Conversation, RequestCard, SharedProjects } from './PortalParts';

const ICON = 'rounded-lg p-2 text-neutral-400 transition hover:bg-neutral-900 hover:text-white';
const Icon = ({ label, icon: Symbol, onClick }) => <button type="button" onClick={onClick} aria-label={label} title={label} className={ICON}><Symbol className="h-4 w-4" aria-hidden="true" /></button>;
const Add = ({ children, onClick }) => <button type="button" className={QUIET} onClick={onClick}><Plus className="h-3.5 w-3.5" aria-hidden="true" /> {children}</button>;
const Empty = ({ children }) => <p className="px-4 py-4 text-xs text-neutral-400">{children}</p>;

/** One line of history. A follow-up that was not done yet can be ticked here and on the list of follow-ups. */
export const NoteRow = ({ note, showClient, onDone, onDelete, onOpen }) => (
  <li className="space-y-1.5 px-4 py-3.5 text-xs">
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-neutral-400">
      {showClient && <button type="button" onClick={onOpen} className="text-left text-sm font-semibold text-white hover:underline">{note.clientName}</button>}
      <span className="font-semibold text-neutral-200">{NOTE_KINDS[note.kind]}</span>
      <span>{showTime(note.happenedAt)}</span>
      {note.contactName && <span>with {note.contactName}</span>}
      {note.dealTitle && <span>about {note.dealTitle}</span>}
      {note.author && <span>written by {note.author.full_name}</span>}
    </p>
    <p className="max-w-prose whitespace-pre-wrap break-words leading-relaxed text-neutral-200">{note.body}</p>
    {(note.followUpOn || onDelete) && <div className="flex flex-wrap items-center gap-3">
      {note.followUpOn && <span className={!note.followedUpAt && isPast(note.followUpOn) ? 'font-semibold text-red-300' : 'text-neutral-400'}>{note.followedUpAt ? 'Followed up' : `Follow up on ${showDay(note.followUpOn)}`}{note.followUpBy && `, ${note.followUpBy.full_name}`}</span>}
      {note.followUpOn && <ActionButton failure="The follow-up could not be changed." onAction={() => onDone(note, !note.followedUpAt)}>{note.followedUpAt ? 'Open again' : 'Done'}</ActionButton>}
      {onDelete && <Icon label="Delete this entry" icon={Trash2} onClick={() => onDelete(note)} />}
    </div>}
  </li>
);

const Overview = ({ client, open, ask, save }) => (
  <>
    <Panel title="Details" actions={<button type="button" className={QUIET} onClick={() => open('client')}><Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Change</button>}>
      <div className="space-y-4 p-4">
        <Facts items={[['Kind', CLIENT_KINDS[client.kind]], ['Industry', client.industry], ['Website', client.website && <a href={client.website} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline underline-offset-2">{client.website}<ExternalLink className="h-3 w-3" aria-hidden="true" /></a>], ['Address', client.address], ['Client since', showDay(client.createdAt)]]} />
        {client.notes && <p className="max-w-prose whitespace-pre-wrap break-words text-xs leading-relaxed text-neutral-300">{client.notes}</p>}
      </div>
    </Panel>
    <Panel title="Looked after by" actions={client.canShare && <button type="button" className={QUIET} onClick={() => open('team')}><Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Change</button>}>
      <ul className="flex flex-wrap gap-x-6 gap-y-3 p-4 text-xs">
        <li className="flex items-center gap-2"><Person person={client.owner} /> <span className="text-neutral-400">Owner</span></li>
        {client.team.map((one) => <li key={one.id}><Person person={one} /></li>)}
      </ul>
    </Panel>
    <Panel title="Contacts" actions={<Add onClick={() => open('contact')}>Contact</Add>}>
      {client.contacts.length === 0 ? <Empty>Nobody yet. Add the people you talk to.</Empty> : <ul className="divide-y divide-neutral-800">{client.contacts.map((contact) => (
        <li key={contact.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 text-xs">
          <div className="min-w-0 flex-1 basis-56">
            <p className="break-words text-sm font-semibold text-white">{contact.fullName}</p>
            <p className="mt-0.5 flex flex-wrap gap-x-3 text-neutral-400">{contact.position && <span>{contact.position}</span>}{contact.email && <a href={`mailto:${contact.email}`} className="break-all underline underline-offset-2">{contact.email}</a>}{contact.phone && <a href={`tel:${contact.phone}`} className="underline underline-offset-2">{contact.phone}</a>}</p>
          </div>
          {contact.access && <Chip tone={contact.access.hasSignedIn ? 'good' : 'info'}>{contact.access.hasSignedIn ? 'Uses the portal' : 'Invited'}</Chip>}
          {contact.access && <ActionButton failure="The invitation could not be copied." done="Invitation copied. Send it to the contact yourself." onAction={() => navigator.clipboard.writeText(invitationFor(contact, client.name))}><Copy className="h-3.5 w-3.5" aria-hidden="true" /> Invitation</ActionButton>}
          {client.canManage && (contact.access || contact.email) && <button type="button" className={contact.access ? DANGER : QUIET} onClick={() => ask({
            title: contact.access ? `Take the portal away from ${contact.fullName}?` : `Let ${contact.fullName} into the portal?`,
            message: contact.access ? 'The person is signed out at once and sees nothing any more. You can let them in again.' : `Whoever signs in with the Google account ${contact.email} sees what is shared with ${client.name}, and nothing else.`,
            confirmText: contact.access ? 'Take away' : 'Let in', run: () => save(clientsApi.setAccess(client.id, contact.id, !contact.access))
          })}>{contact.access ? 'Take the portal away' : 'Let into the portal'}</button>}
          <span className="flex"><Icon label={`Change ${contact.fullName}`} icon={Pencil} onClick={() => open('contact', contact)} />
            {(client.canManage || !contact.access) && <Icon label={`Remove ${contact.fullName}`} icon={Trash2} onClick={() => ask({ title: `Remove ${contact.fullName}?`, message: 'What was written with this contact stays, without the name.', confirmText: 'Remove', run: () => save(clientsApi.removeContact(client.id, contact.id)) })} />}</span>
        </li>
      ))}</ul>}
    </Panel>
    <Panel title="Deals" actions={<Add onClick={() => open('deal')}>Deal</Add>}>
      {client.deals.length === 0 ? <Empty>No enquiry, lead or offer yet.</Empty> : <ul className="divide-y divide-neutral-800">{client.deals.map((deal) => (
        <li key={deal.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 text-xs">
          <div className="min-w-0 flex-1 basis-56">
            <p className="break-words text-sm font-semibold text-white">{deal.title}</p>
            <p className="mt-0.5 flex flex-wrap gap-x-3 text-neutral-400">{deal.closeOn && !deal.closedAt && <span className={isPast(deal.closeOn) ? 'font-semibold text-red-300' : ''}>Decision {showDay(deal.closeOn)}</span>}{deal.deliverOn && <span>Delivery {showDay(deal.deliverOn)}</span>}{deal.projectName && <Link to="/projects" className="underline underline-offset-2">{deal.projectName}</Link>}{deal.owner && <span>{deal.owner.full_name}</span>}</p>
            {deal.lostReason && <p className="mt-1 text-neutral-300">{deal.lostReason}</p>}
          </div>
          {deal.value !== null && <span className="font-semibold tabular-nums text-white">{showMoney(deal.value, deal.currency)}</span>}
          <Chip tone={STAGE_TONES[deal.stage] || 'info'}>{STAGES[deal.stage]}</Chip>
          <span className="flex"><Icon label={`Change ${deal.title}`} icon={Pencil} onClick={() => open('deal', deal)} />
            {client.canShare && <Icon label={`Delete ${deal.title}`} icon={Trash2} onClick={() => ask({ title: `Delete "${deal.title}"?`, message: 'It disappears from the figures. Use the stage Lost to keep it.', confirmText: 'Delete', run: () => save(clientsApi.removeDeal(client.id, deal.id)) })} />}</span>
        </li>
      ))}</ul>}
    </Panel>
    <Panel title="Record of changes"><div className="p-4"><History entries={[...client.history].reverse().slice(0, 40)} words={historyWords} /></div></Panel>
    {client.canManage && <button type="button" className={DANGER} onClick={() => ask({ title: `Delete ${client.name}?`, message: 'This deletes the contacts, deals, history, messages and shared files, and ends the access of its contacts. It cannot be undone. Projects and tasks stay.', confirmText: 'Delete for good', run: () => clientsApi.remove(client.id).then(() => open('deleted')) })}><Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Delete the client</button>}
  </>
);

const PortalSide = ({ client, open, ask, save }) => {
  const { id, canShare } = client;
  const isMine = ({ isFromClient }) => !isFromClient;
  const [preview, setPreview] = useState(null);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-xs leading-relaxed text-neutral-400">Only what you put here leaves the workspace. Tasks, chats, deals and notes stay inside.</p>
        <div className="flex flex-wrap gap-2">
          <ActionButton failure="The preview could not be loaded." onAction={async () => setPreview(await clientsApi.getPortal(id))}>See it as the client</ActionButton>
          {canShare && <Add onClick={() => open('project')}>Project</Add>}
          {canShare && <button type="button" className={PRIMARY} onClick={() => open('item')}><Plus className="h-4 w-4" aria-hidden="true" /> Share something</button>}
        </div>
      </div>
      {client.projects.length + client.items.length === 0 ? <div className={PANEL}><Empty>Nothing is shared. Connect a project, then share progress, milestones, documents and results.</Empty></div> : (
        <SharedProjects projects={client.projects} items={client.items}
          headerOf={(project) => <div className="flex flex-wrap items-center gap-2"><Chip tone={project.isShared ? 'good' : 'quiet'}>{project.isShared ? 'In the portal' : 'Not shown yet'}</Chip>{canShare && <><Icon label={`Change ${project.title}`} icon={Pencil} onClick={() => open('project', project)} /><Icon label={`Remove ${project.title}`} icon={Trash2} onClick={() => ask({ title: `Remove "${project.title}" from this client?`, message: 'What you shared below it is deleted, with its files. The project itself stays as it is.', confirmText: 'Remove', run: () => save(clientsApi.removeProject(id, project.id)) })} /></>}</div>}
          actionsOf={(item) => canShare && <><button type="button" className={QUIET} onClick={() => open('item', item)} aria-label={`Change ${item.title}`}>Change</button><button type="button" className={QUIET} onClick={() => ask({ title: `Take back "${item.title}"?`, message: 'The client does not see it any more, and its files are deleted.', confirmText: 'Take back', run: () => save(clientsApi.removeItem(id, item.id)) })} aria-label={`Take back ${item.title}`}>Take back</button></>} />
      )}
      <Panel title="Requests">
        {client.requests.length === 0 ? <Empty>The client has not asked for anything.</Empty> : <ul className="divide-y divide-neutral-800">{client.requests.map((request) => (
          <RequestCard key={request.id} request={request} projectTitle={request.projectTitle} messages={client.messages} isMine={isMine} onSend={(values) => save(clientsApi.sendMessage(id, values))} actions={<>
            <Select label={`Status of "${request.title}"`} value={request.status} options={FORM_OPTIONS(REQUEST_STATUSES)} onChange={(status) => save(clientsApi.setRequest(id, request.id, { status })).catch((err) => showError(err, 'The status could not be changed.'))} />
            {request.taskId ? <Link to={`/tasks/${request.taskId}`} className="font-semibold text-white underline underline-offset-2">Open the task</Link> : client.canManage && <button type="button" className={QUIET} onClick={() => open('task', request)}>Make a task of it</button>}
          </>} />
        ))}</ul>}
      </Panel>
      <Panel title="Messages"><div className="p-4"><Conversation messages={client.messages.filter(({ requestId }) => !requestId)} isMine={isMine} onSend={(body) => save(clientsApi.sendMessage(id, { body }))} empty={client.contacts.some(({ access }) => access) ? 'No messages yet.' : 'Nobody of this client can sign in yet, so nobody would read a message.'} label="Message to the client" /></div></Panel>
      {preview && (
        <RecordDialog wide title={`What ${client.name} sees`} onClose={() => setPreview(null)}>
          {preview.projects.length + preview.items.length === 0 ? <p className="text-xs text-neutral-400">Nothing yet.</p> : <SharedProjects projects={preview.projects} items={preview.items} />}
        </RecordDialog>
      )}
    </>
  );
};

/** One client with everything about it. `view`: overview, history or portal. */
export const ClientView = ({ client, view, onView, onChanged, onBack }) => {
  const { profile } = useAuth();
  const [dialog, setDialog] = useState(null); // { kind, value }
  const [question, setQuestion] = useState(null);
  const [busy, setBusy] = useState(false);
  const open = (kind, value) => (kind === 'deleted' ? onBack() : setDialog({ kind, value }));
  const save = async (call) => { const saved = await call; if (saved) onChanged(saved); else onBack(); };
  const answer = async () => {
    setBusy(true);
    try { await question.run(); setQuestion(null); } catch (err) { showError(err, 'This could not be done.'); } finally { setBusy(false); }
  };
  const form = { onSaved: (saved) => (saved ? onChanged(saved) : onBack()), onClose: () => setDialog(null) };
  const waiting = client.requests.filter(({ status }) => status === 'NEW').length;
  return (
    <div className="space-y-5">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-xs font-semibold text-neutral-300 hover:text-white"><ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> All clients</button>
      <div className="flex flex-wrap items-center gap-3"><h2 className="min-w-0 break-words text-xl font-bold text-white">{client.name}</h2><Chip tone={CLIENT_TONES[client.status]}>{CLIENT_STATUSES[client.status]}</Chip></div>
      <Tabs label={client.name} value={view} onChange={onView} tabs={[['overview', 'Overview'], ['history', 'History', client.entries.filter(({ followUpOn, followedUpAt }) => followUpOn && !followedUpAt).length], ['portal', 'Portal', waiting]]} />
      {view === 'overview' && <Overview client={client} open={open} ask={setQuestion} save={save} />}
      {view === 'history' && <Panel title="What happened" actions={<Add onClick={() => open('note')}>Write it down</Add>}>
        {client.entries.length === 0 ? <Empty>Calls, meetings and emails with this client go here, so that nobody has to ask twice.</Empty> : <ul className="divide-y divide-neutral-800">{client.entries.map((note) => (
          <NoteRow key={note.id} note={note} onDone={(one, isDone) => save(clientsApi.setFollowUp(client.id, one.id, isDone))}
            onDelete={note.author?.id === profile.id || client.canShare ? () => setQuestion({ title: 'Delete this entry?', message: note.body.slice(0, 200), confirmText: 'Delete', run: () => save(clientsApi.removeNote(client.id, note.id)) }) : undefined} />
        ))}</ul>}
      </Panel>}
      {view === 'portal' && <PortalSide client={client} open={open} ask={setQuestion} save={save} />}
      {dialog?.kind === 'client' && <ClientDialog client={client} {...form} />}
      {dialog?.kind === 'team' && <TeamDialog client={client} {...form} />}
      {dialog?.kind === 'contact' && <ContactDialog clientId={client.id} contact={dialog.value} {...form} />}
      {dialog?.kind === 'deal' && <DealDialog client={client} deal={dialog.value} {...form} />}
      {dialog?.kind === 'note' && <NoteDialog client={client} {...form} />}
      {dialog?.kind === 'project' && <ProjectDialog client={client} project={dialog.value} {...form} />}
      {dialog?.kind === 'item' && <ItemDialog client={client} item={dialog.value} projectId={client.projects[0]?.id} {...form} />}
      {dialog?.kind === 'task' && <TaskDialog request={dialog.value} {...form} />}
      <ConfirmModal isOpen={Boolean(question)} title={question?.title} message={question?.message} confirmText={question?.confirmText} cancelText="Cancel" loading={busy} onConfirm={answer} onCancel={() => setQuestion(null)} />
    </div>
  );
};
