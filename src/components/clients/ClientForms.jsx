import React, { useEffect, useState } from 'react';
import { clientsApi } from '../../api/clientsApi';
import { projectsApi } from '../../api/projectsApi';
import { CLIENT_KINDS, CLIENT_STATUSES, ITEM_KINDS, NOTE_KINDS, REVIEWED_KINDS, STAGES } from '../../utils/clients';
import { showError } from '../../utils/notices';
import { CheckField, FIELD, Field, FormDialog } from '../common/FormDialog';
import { PersonSelect, useActivePeople } from '../lifecycle/LifecycleForms';
import { FileList, FilePicker, PRIORITY_LABELS } from '../workspace/ui';
import { FORM_OPTIONS } from './clientText';

/** The values of a form and a handler for each field. */
function useValues(start) {
  const [values, setValues] = useState(start);
  const put = (field, value) => setValues((prev) => ({ ...prev, [field]: value }));
  return [values, (field) => (event) => put(field, event.target.value), put];
}
const Choice = ({ label, words, ...rest }) => <Field label={label}><select className={FIELD} {...rest}>{FORM_OPTIONS(words).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>;
const TWO = 'grid gap-3 sm:grid-cols-2';

/** Adds or changes a client. A new one can come with a contact and what they ask for. */
export const ClientDialog = ({ client, onSaved, onClose }) => {
  const [values, on] = useValues({ name: '', kind: 'COMPANY', status: 'PROSPECT', website: '', industry: '', address: '', notes: '', contactName: '', email: '', phone: '', enquiry: '', source: '', ...client });
  const save = async () => {
    const { contactName, email, phone, enquiry, source, ...fields } = values;
    onSaved(await (client ? clientsApi.save(client.id, fields) : clientsApi.create({ ...fields, contact: { fullName: contactName, email, phone }, deal: { title: enquiry, source } })));
  };
  return (
    <FormDialog title={client ? 'Change the client' : 'Add a client'} submitLabel={client ? 'Save' : 'Add client'} failure="The client could not be saved." onSubmit={save} onClose={onClose}>
      <Field label="Name"><input data-autofocus required minLength={2} maxLength={160} value={values.name} onChange={on('name')} className={FIELD} /></Field>
      <div className={TWO}>
        <Choice label="Kind" words={CLIENT_KINDS} value={values.kind} onChange={on('kind')} />
        <Choice label="Status" words={CLIENT_STATUSES} value={values.status} onChange={on('status')} />
      </div>
      {!client && <>
        <Field label="Contact person" optional><input maxLength={120} value={values.contactName} onChange={on('contactName')} className={FIELD} /></Field>
        {values.contactName.trim() && <div className={TWO}>
          <Field label="Email address" optional><input type="email" maxLength={254} value={values.email} onChange={on('email')} className={FIELD} /></Field>
          <Field label="Phone" optional><input type="tel" maxLength={40} value={values.phone} onChange={on('phone')} className={FIELD} /></Field>
        </div>}
        <Field label="What do they ask for?" optional><input maxLength={200} value={values.enquiry} onChange={on('enquiry')} className={FIELD} placeholder="A website for the shop" /></Field>
        {values.enquiry.trim() && <Field label="Where did it come from?" optional><input maxLength={120} value={values.source} onChange={on('source')} className={FIELD} placeholder="Recommendation, website, event" /></Field>}
      </>}
      {client && <>
        <div className={TWO}>
          <Field label="Website" optional><input type="url" maxLength={300} value={values.website} onChange={on('website')} className={FIELD} placeholder="https://" /></Field>
          <Field label="Industry" optional><input maxLength={120} value={values.industry} onChange={on('industry')} className={FIELD} /></Field>
        </div>
        <Field label="Address" optional><textarea rows={2} maxLength={500} value={values.address} onChange={on('address')} className={FIELD} /></Field>
        <Field label="Notes" optional><textarea rows={4} maxLength={8000} value={values.notes} onChange={on('notes')} className={FIELD} /></Field>
        <p className="text-xs text-neutral-400">The client never sees the notes, the status or the deals.</p>
      </>}
    </FormDialog>
  );
};

export const ContactDialog = ({ clientId, contact, onSaved, onClose }) => {
  const [values, on] = useValues({ fullName: '', position: '', email: '', phone: '', ...contact });
  return (
    <FormDialog title={contact ? 'Change the contact' : 'Add a contact'} submitLabel="Save" failure="The contact could not be saved." onSubmit={async () => onSaved(await clientsApi.saveContact(clientId, contact?.id, values))} onClose={onClose}>
      <Field label="Name"><input data-autofocus required minLength={2} maxLength={120} value={values.fullName} onChange={on('fullName')} className={FIELD} /></Field>
      <Field label="Position" optional><input maxLength={120} value={values.position} onChange={on('position')} className={FIELD} /></Field>
      <div className={TWO}>
        <Field label="Email address" optional><input type="email" maxLength={254} value={values.email} onChange={on('email')} disabled={Boolean(contact?.access)} className={FIELD} /></Field>
        <Field label="Phone" optional><input type="tel" maxLength={40} value={values.phone} onChange={on('phone')} className={FIELD} /></Field>
      </div>
      {contact?.access && <p className="text-xs text-neutral-400">This address signs in to the portal. Take the access away to change it.</p>}
    </FormDialog>
  );
};

export const DealDialog = ({ client, deal, onSaved, onClose }) => {
  const [values, on, put] = useValues({ title: '', description: '', source: '', stage: 'ENQUIRY', value: '', currency: 'INR', closeOn: '', deliverOn: '', contactId: '', projectId: '', lostReason: '', ...Object.fromEntries(Object.entries(deal || {}).map(([key, value]) => [key, value ?? ''])), ownerId: deal ? deal.owner?.id || '' : client.owner?.id || '' });
  const people = useActivePeople();
  return (
    <FormDialog title={deal ? 'Change the deal' : 'Add a deal'} submitLabel="Save" failure="The deal could not be saved." onSubmit={async () => onSaved(await clientsApi.saveDeal(client.id, deal?.id, values))} onClose={onClose}>
      <Field label="Title"><input data-autofocus required minLength={2} maxLength={200} value={values.title} onChange={on('title')} className={FIELD} /></Field>
      <div className={TWO}>
        <Choice label="Stage" words={STAGES} value={values.stage} onChange={on('stage')} />
        <PersonSelect label="Owner" optional people={people} value={values.ownerId} onChange={(id) => put('ownerId', id)} />
      </div>
      {values.stage === 'LOST' && <Field label="Why was it lost?"><input required maxLength={1000} value={values.lostReason} onChange={on('lostReason')} className={FIELD} /></Field>}
      <div className="grid grid-cols-[1fr_6rem] gap-3">
        <Field label="Value" optional><input type="number" min="0" step="0.01" inputMode="decimal" value={values.value} onChange={on('value')} className={FIELD} /></Field>
        <Field label="Currency"><input required pattern="[A-Za-z]{3}" title="Three letters, for example INR" maxLength={3} value={values.currency} onChange={on('currency')} className={`${FIELD} uppercase`} /></Field>
      </div>
      <div className={TWO}>
        <Field label="Expected decision" optional><input type="date" value={values.closeOn} onChange={on('closeOn')} className={FIELD} /></Field>
        <Field label="Expected delivery" optional><input type="date" value={values.deliverOn} onChange={on('deliverOn')} className={FIELD} /></Field>
        <Field label="Contact" optional><select value={values.contactId} onChange={on('contactId')} className={FIELD}><option value="">Nobody</option>{client.contacts.map(({ id, fullName }) => <option key={id} value={id}>{fullName}</option>)}</select></Field>
        <Field label="Project" optional><select value={values.projectId} onChange={on('projectId')} className={FIELD}><option value="">None yet</option>{deal?.projectId && !client.projects.some(({ id }) => id === deal.projectId) && <option value={deal.projectId}>{deal.projectName}</option>}{client.projects.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>
      </div>
      <Field label="Where did it come from?" optional><input maxLength={120} value={values.source} onChange={on('source')} className={FIELD} /></Field>
      <Field label="Description" optional><textarea rows={3} maxLength={8000} value={values.description} onChange={on('description')} className={FIELD} /></Field>
    </FormDialog>
  );
};

/** Asks why, because a lost deal without a reason teaches nothing. */
export const LostDialog = ({ deal, onSaved, onClose }) => {
  const [reason, setReason] = useState('');
  return (
    <FormDialog title={`"${deal.title}" was lost`} submitLabel="Save as lost" failure="The deal could not be moved." onSubmit={async () => onSaved(await clientsApi.moveDeal(deal.clientId, deal.id, { stage: 'LOST', lostReason: reason }))} onClose={onClose}>
      <Field label="Why was it lost?"><textarea data-autofocus required rows={3} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} className={FIELD} /></Field>
    </FormDialog>
  );
};

export const NoteDialog = ({ client, onSaved, onClose }) => {
  const [values, on, put] = useValues({ kind: 'CALL', body: '', happenedAt: '', dealId: '', contactId: '', followUpOn: '', followUpBy: '' });
  const people = [client.owner, ...client.team].filter(Boolean);
  const save = async () => onSaved(await clientsApi.addNote(client.id, { ...values, happenedAt: values.happenedAt && new Date(values.happenedAt).toISOString() }));
  return (
    <FormDialog title="Write down what happened" submitLabel="Save" failure="This could not be saved." onSubmit={save} onClose={onClose}>
      <div className={TWO}>
        <Choice label="Kind" words={NOTE_KINDS} value={values.kind} onChange={on('kind')} />
        <Field label="When" optional><input type="datetime-local" value={values.happenedAt} onChange={on('happenedAt')} className={FIELD} /></Field>
      </div>
      <Field label="What was said or decided?"><textarea data-autofocus required rows={4} maxLength={8000} value={values.body} onChange={on('body')} className={FIELD} /></Field>
      <div className={TWO}>
        <Field label="With" optional><select value={values.contactId} onChange={on('contactId')} className={FIELD}><option value="">Nobody named</option>{client.contacts.map(({ id, fullName }) => <option key={id} value={id}>{fullName}</option>)}</select></Field>
        <Field label="About" optional><select value={values.dealId} onChange={on('dealId')} className={FIELD}><option value="">The client in general</option>{client.deals.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}</select></Field>
        <Field label="Follow up on" optional><input type="date" value={values.followUpOn} onChange={on('followUpOn')} className={FIELD} /></Field>
        {values.followUpOn && <PersonSelect label="Who follows up?" optional none="Me" people={people} value={values.followUpBy} onChange={(id) => put('followUpBy', id)} />}
      </div>
    </FormDialog>
  );
};

export const TeamDialog = ({ client, onSaved, onClose }) => {
  const [ownerId, setOwnerId] = useState(client.owner?.id || '');
  const [memberIds, setMemberIds] = useState(client.team.map(({ id }) => id));
  const people = useActivePeople();
  return (
    <FormDialog title="Who looks after this client?" submitLabel="Save" failure="This could not be saved." canSubmit={Boolean(ownerId)} onSubmit={async () => onSaved(await clientsApi.setTeam(client.id, { ownerId, memberIds }))} onClose={onClose}>
      <PersonSelect label="Owner" people={people} value={ownerId} onChange={setOwnerId} data-autofocus />
      <fieldset className="space-y-2">
        <legend className="text-xs font-semibold text-neutral-300">Team</legend>
        <p className="text-xs text-neutral-400">The team reads everything about this client and answers their messages. The client sees their names.</p>
        <div className="max-h-56 space-y-1 overflow-y-auto rounded-xl border border-neutral-800 p-2">
          {people.filter(({ id }) => id !== ownerId).map(({ id, full_name: name }) => (
            <label key={id} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-xs text-neutral-200 hover:bg-neutral-900">
              <input type="checkbox" checked={memberIds.includes(id)} onChange={(event) => setMemberIds((prev) => (event.target.checked ? [...prev, id] : prev.filter((one) => one !== id)))} className="h-4 w-4 accent-white" />{name}
            </label>
          ))}
        </div>
      </fieldset>
    </FormDialog>
  );
};

/** Connects a project. The client reads the name and the words written here, never those of the project. */
export const ProjectDialog = ({ client, project, onSaved, onClose }) => {
  const [values, on, put] = useValues({ projectId: project?.id || '', title: project?.title || '', summary: project?.summary || '', deliverOn: project?.deliverOn || '', isShared: project?.isShared ?? false });
  const [projects, setProjects] = useState([]);
  useEffect(() => { if (!project) projectsApi.getProjects().then(setProjects).catch((err) => showError(err, 'The projects could not be loaded.')); }, [project]);
  const free = projects.filter(({ id }) => !client.projects.some((one) => one.id === id));
  const choose = (event) => { const found = free.find(({ id }) => id === event.target.value); put('projectId', event.target.value); if (found && !values.title) put('title', found.name); };
  return (
    <FormDialog title={project ? `Share "${project.name}"` : 'Connect a project'} submitLabel="Save" failure="The project could not be connected." canSubmit={Boolean(values.projectId)} onSubmit={async () => onSaved(await clientsApi.saveProject(client.id, values.projectId, values))} onClose={onClose}>
      {!project && <Field label="Project"><select data-autofocus required value={values.projectId} onChange={choose} className={FIELD}><option value="">Choose a project</option>{free.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>}
      <Field label="Name for the client"><input required minLength={2} maxLength={200} value={values.title} onChange={on('title')} className={FIELD} /></Field>
      <Field label="What is it about?" optional><textarea rows={3} maxLength={4000} value={values.summary} onChange={on('summary')} className={FIELD} /></Field>
      <Field label="Expected delivery" optional><input type="date" value={values.deliverOn} onChange={on('deliverOn')} className={FIELD} /></Field>
      <CheckField label="Show it in the portal" hint="Only this name, this text and what you share below it. Tasks, chats and the team of the project stay inside." checked={values.isShared} onChange={(isShared) => put('isShared', isShared)} />
    </FormDialog>
  );
};

const ITEM_HINTS = { UPDATE: 'Tell the client how far the work is.', MILESTONE: 'A part of the work with a day.', DOCUMENT: 'A file or a text to read.', DELIVERABLE: 'Something finished that the client gets.' };
export const ItemDialog = ({ client, item, projectId = '', onSaved, onClose }) => {
  const [values, on, put] = useValues({ kind: 'UPDATE', title: '', body: '', milestoneId: '', projectId, ...item, percent: item?.percent ?? '', dueOn: item?.dueOn || '', asksReview: Boolean(item) && item.review !== 'NONE' });
  const [files, setFiles] = useState([]);
  const project = client.projects.find(({ id }) => id === values.projectId);
  const canAsk = REVIEWED_KINDS.includes(values.kind);
  const chooseMilestone = (event) => {
    const found = project.milestones.find(({ id }) => id === event.target.value);
    put('milestoneId', event.target.value);
    if (found) { put('title', found.title); put('dueOn', found.dueOn || ''); }
  };
  return (
    <FormDialog title={item ? `Change "${item.title}"` : 'Share with the client'} submitLabel={item ? 'Save' : 'Share'} failure="This could not be shared." onSubmit={async () => onSaved(await clientsApi.saveItem(client.id, item?.id, { ...values, asksReview: canAsk && values.asksReview }, files))} onClose={onClose}>
      {!item && <div className={TWO}>
        <Choice label="What is it?" words={ITEM_KINDS} value={values.kind} onChange={on('kind')} data-autofocus />
        <Field label="Project" optional><select value={values.projectId || ''} onChange={on('projectId')} className={FIELD}><option value="">None, for the client in general</option>{client.projects.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}</select></Field>
      </div>}
      <p className="text-xs text-neutral-400">{ITEM_HINTS[values.kind]}{project && !project.isShared && ' The project is not shown in the portal yet, so the client does not see this either.'}</p>
      {!item && values.kind === 'MILESTONE' && project?.milestones.length > 0 && <Field label="From the project" optional><select value={values.milestoneId} onChange={chooseMilestone} className={FIELD}><option value="">Write it yourself</option>{project.milestones.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}</select></Field>}
      <Field label="Title"><input required minLength={2} maxLength={200} value={values.title} onChange={on('title')} className={FIELD} /></Field>
      <Field label="Text" optional><textarea rows={4} maxLength={8000} value={values.body} onChange={on('body')} className={FIELD} /></Field>
      <div className={TWO}>
        {values.kind === 'UPDATE' && <Field label="Progress in percent" optional><input type="number" min="0" max="100" step="1" value={values.percent} onChange={on('percent')} className={FIELD} /></Field>}
        {values.kind !== 'UPDATE' && values.kind !== 'DOCUMENT' && <Field label="Day" optional><input type="date" value={values.dueOn} onChange={on('dueOn')} className={FIELD} /></Field>}
      </div>
      {canAsk && <CheckField label="Ask the client to accept it" hint={item && item.review !== 'NONE' ? 'The client is asked again after your change.' : 'They accept it or tell you what to change.'} checked={values.asksReview} onChange={(asksReview) => put('asksReview', asksReview)} />}
      {item?.files.length > 0 && <FileList files={item.files} />}
      <FilePicker files={files} onChange={setFiles} />
    </FormDialog>
  );
};

/** Makes a task of a request. Its project is the one the client named. */
export const TaskDialog = ({ request, onSaved, onClose }) => {
  const [values, on, put] = useValues({ personId: '', deadline: '', priority: 'MEDIUM' });
  const people = useActivePeople();
  return (
    <FormDialog title="Make a task of it" submitLabel="Create task" failure="The task could not be created." canSubmit={Boolean(values.personId)} onSubmit={async () => onSaved(await clientsApi.setRequest(request.clientId, request.id, { task: values }))} onClose={onClose}>
      <p className="text-xs leading-relaxed text-neutral-400">&quot;{request.title}&quot; becomes a task. The client sees &quot;In progress&quot;, not the task.</p>
      <PersonSelect label="Who does it?" people={people} value={values.personId} onChange={(id) => put('personId', id)} data-autofocus />
      <div className={TWO}>
        <Field label="Deadline"><input type="date" required value={values.deadline} onChange={on('deadline')} className={FIELD} /></Field>
        <Choice label="Priority" words={PRIORITY_LABELS} value={values.priority} onChange={on('priority')} />
      </div>
    </FormDialog>
  );
};
