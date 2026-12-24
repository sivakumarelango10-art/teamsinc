import React, { useCallback, useEffect, useState } from 'react';
import { addDays, format } from 'date-fns';
import { CalendarPlus, CalendarX, ExternalLink, Pencil, Video } from 'lucide-react';
import { departmentsApi } from '../../api/departmentsApi';
import { integrationsApi } from '../../api/integrationsApi';
import { useAuth } from '../../hooks/useAuth';
import { useLoaded } from '../../hooks/useLoaded';
import { showError, showNotice } from '../../utils/notices';
import ConfirmModal from '../common/ConfirmModal';
import { CheckField, Field, FIELD, FormDialog } from '../common/FormDialog';
import { Chip, Facts, Loaded, Nothing, Panel, PRIMARY, QUIET, RecordDialog, SearchField, Select, showDay, showTime } from '../workspace/ui';

const ANSWERS = { accepted: 'comes', declined: 'does not come', tentative: 'perhaps', needsAction: 'no answer yet' };
const RANGES = [['7', 'Next 7 days'], ['14', 'Next 14 days'], ['30', 'Next 30 days'], ['90', 'Next 90 days']];
const whenOf = ({ start, end, isAllDay }) => (isAllDay ? 'All day' : `${format(new Date(start), 'HH:mm')} to ${format(new Date(end), 'HH:mm')}`);
const dayOf = ({ start, isAllDay }) => (isAllDay ? start : format(new Date(start), 'yyyy-MM-dd'));
const REMINDERS = [['', 'As set in the calendar'], ['10', '10 minutes before'], ['30', '30 minutes before'], ['60', '1 hour before'], ['1440', '1 day before']];

const EventDialog = ({ connection, calendarId, event, onSaved, onClose }) => {
  const begin = event ? new Date(event.start) : null;
  const [values, setValues] = useState({
    title: event?.title || '', description: event?.description || '', date: format(begin || addDays(new Date(), 1), 'yyyy-MM-dd'), from: begin ? format(begin, 'HH:mm') : '10:00', to: event ? format(new Date(event.end), 'HH:mm') : '10:30',
    people: event?.people.map(({ email }) => email).join(', ') || '', reminder: '', withMeet: false
  });
  const set = (key) => (e) => setValues((prev) => ({ ...prev, [key]: e.target.value }));
  const save = async () => {
    const { title, description, date, from, to, people, reminder, withMeet } = values;
    const [start, end] = [new Date(`${date}T${from}`), new Date(`${date}T${to}`)];
    if (!(end > start)) throw new Error('The event has to end after it starts.');
    const input = { calendarId, title, start: start.toISOString(), end: end.toISOString(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, reminder: reminder || null };
    if (!event || description !== event.description) input.description = description;
    if (!event || people !== event.people.map(({ email }) => email).join(', ')) input.people = people;
    await integrationsApi.use('calendar', event ? 'updateEvent' : 'createEvent', event ? { ...input, eventId: event.id } : { ...input, withMeet }, connection.id);
    showNotice(event ? 'The event was changed.' : 'The event is in the calendar.');
    await onSaved();
  };
  return (
    <FormDialog title={event ? 'Change the event' : 'New event'} submitLabel={event ? 'Save changes' : 'Create the event'} failure="The event could not be saved." canSubmit={Boolean(values.title.trim())} onSubmit={save} onClose={onClose}>
      <Field label="Title"><input data-autofocus required maxLength={300} value={values.title} onChange={set('title')} className={FIELD} /></Field>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="col-span-2 sm:col-span-1"><Field label="Date"><input type="date" required value={values.date} onChange={set('date')} className={FIELD} /></Field></div>
        <Field label="Starts"><input type="time" required value={values.from} onChange={set('from')} className={FIELD} /></Field>
        <Field label="Ends"><input type="time" required value={values.to} onChange={set('to')} className={FIELD} /></Field>
      </div>
      <Field label="Invited, by email address" optional><input value={values.people} onChange={set('people')} placeholder="name@example.com, name@example.com" className={FIELD} /></Field>
      {values.people.trim() && <p className="text-[11px] text-amber-300">Google sends these people an email about the event.</p>}
      <Field label="Reminder"><select value={values.reminder} onChange={set('reminder')} className={FIELD}>{REMINDERS.map(([key, label]) => <option key={key} value={key}>{event && !key ? 'Do not change' : label}</option>)}</select></Field>
      {!event && <CheckField label="Add a Google Meet link" checked={values.withMeet} onChange={(withMeet) => setValues((prev) => ({ ...prev, withMeet }))} />}
      <Field label="Description" optional><textarea rows={4} maxLength={8000} value={values.description} onChange={set('description')} className={FIELD} /></Field>
    </FormDialog>
  );
};

const ImportDialog = ({ connection, calendarId, event, onClose }) => {
  const [visibility, setVisibility] = useState('ALL');
  const [departmentId, setDepartmentId] = useState('');
  const [link, setLink] = useState('');
  const [departments, setDepartments] = useState([]);
  useEffect(() => { departmentsApi.getDepartments().then(setDepartments).catch((err) => showError(err, 'The departments could not be loaded.')); }, []);
  const save = async () => { await integrationsApi.importEvent({ integrationId: connection.id, calendarId, eventId: event.id, visibility, departmentId: departmentId || null, meetingLink: link }); showNotice('The meeting is in TeamSinc.'); };
  return (
    <FormDialog title={`Make a meeting: ${event.title}`} submitLabel="Create the meeting" failure="The meeting could not be created." canSubmit={visibility !== 'DEPARTMENT_ONLY' || Boolean(departmentId)} onSubmit={save} onClose={onClose}>
      <p className="text-xs leading-relaxed text-neutral-300">TeamSinc copies the title, time, description and video link. Later changes in Google are not copied.</p>
      <Field label="Who is it for?"><select value={visibility} onChange={(e) => setVisibility(e.target.value)} className={FIELD}><option value="ALL">Everyone</option><option value="LEADERSHIP_ONLY">Leadership</option><option value="DEPARTMENT_ONLY">One department</option></select></Field>
      {visibility === 'DEPARTMENT_ONLY' && <Field label="Department"><select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className={FIELD}><option value="">Choose a department</option>{departments.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>}
      {!event.meetLink && <Field label="Meeting link"><input type="url" required pattern="https://.+" placeholder="https://" value={link} onChange={(e) => setLink(e.target.value)} className={FIELD} /></Field>}
    </FormDialog>
  );
};

const EventDetails = ({ event, canChange, canImport, onAction, onClose }) => (
  <RecordDialog title={event.title} subtitle={`${showDay(event.start, 'EEEE, d MMMM yyyy')}, ${whenOf(event)}`} onClose={onClose} footer={<>
    {canChange && <button type="button" className={QUIET} onClick={() => onAction('cancel')}><CalendarX className="h-4 w-4" /> Cancel the event</button>}
    {canChange && !event.isAllDay && <button type="button" className={QUIET} onClick={() => onAction('edit')}><Pencil className="h-4 w-4" /> Change</button>}
    {canImport && !event.meetingId && !event.isAllDay && <button type="button" className={QUIET} onClick={() => onAction('import')}><CalendarPlus className="h-4 w-4" /> Make a TeamSinc meeting</button>}
    {event.meetLink && <a href={event.meetLink} target="_blank" rel="noopener noreferrer" className={PRIMARY}><Video className="h-4 w-4" /> Join Google Meet</a>}
  </>}>
    <Facts items={[['Organised by', event.organiser], ['Video call', event.meetLink || (event.meetStatus === 'pending' ? 'Google is making the link' : event.meetStatus === 'failure' ? 'Google could not make a link' : '')], ['Meeting', event.meetingId && 'Copied from TeamSinc'], ['In Google', event.link && <a href={event.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 underline">Open <ExternalLink className="h-3 w-3" aria-hidden="true" /></a>]]} />
    {event.description && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-neutral-200">{event.description}</p>}
    {event.people.length > 0 && <div><h3 className="mb-2 text-xs font-bold text-white">Invited</h3><ul className="space-y-1.5 text-xs text-neutral-200">{event.people.map(({ email, name, answer }) => <li key={email} className="flex flex-wrap justify-between gap-x-3"><span className="min-w-0 break-words">{name || email}</span><span className="text-neutral-400">{ANSWERS[answer] || answer}</span></li>)}</ul></div>}
  </RecordDialog>
);

export const CalendarTools = ({ connection }) => {
  const { profile } = useAuth();
  const [calendarId, setCalendarId] = useState('primary');
  const [range, setRange] = useState('14');
  const [search, setSearch] = useState('');
  const [words, setWords] = useState('');
  const [open, setOpen] = useState(null);
  const [dialog, setDialog] = useState('');
  const [isCancelling, setIsCancelling] = useState(false);
  const canRead = connection.myRights.includes('read');
  const canWrite = connection.myRights.includes('write');
  useEffect(() => { const timer = setTimeout(() => setWords(search.trim()), 400); return () => clearTimeout(timer); }, [search]);
  const loadCalendars = useCallback(() => (canRead ? integrationsApi.use('calendar', 'calendars', {}, connection.id) : Promise.resolve([])), [connection.id, canRead]);
  const calendars = useLoaded(loadCalendars, { failure: 'The calendars could not be loaded.' });
  const load = useCallback(() => (canRead ? integrationsApi.use('calendar', 'events', { calendarId, search: words, to: addDays(new Date(), Number(range)).toISOString() }, connection.id) : Promise.resolve([])), [calendarId, range, words, connection.id, canRead]);
  const list = useLoaded(load, { failure: 'The events could not be loaded.' });
  const events = list.data || [];
  const others = (calendars.data || []).filter(({ isPrimary }) => !isPrimary);
  const canChange = canWrite && (calendarId === 'primary' || others.some(({ id, canChange: may }) => id === calendarId && may));
  const days = [...new Set(events.map(dayOf))];
  const cancel = async () => {
    setIsCancelling(true);
    try {
      await integrationsApi.use('calendar', 'cancelEvent', { calendarId, eventId: open.id }, connection.id);
      showNotice('The event was cancelled.');
      setOpen(null);
      setDialog('');
      await list.reload();
    } catch (err) { showError(err, 'The event could not be cancelled.'); } finally { setIsCancelling(false); }
  };
  const closeDialog = () => setDialog('');
  return <>
    <div className="flex flex-wrap gap-2">
      {canRead && <>
        <SearchField label="Search events" value={search} onChange={setSearch} />
        {others.length > 0 && <Select label="Calendar" value={calendarId} onChange={setCalendarId} options={[['primary', 'My main calendar'], ...others.map(({ id, name }) => [id, name])]} />}
        <Select label="Time" value={range} onChange={setRange} options={RANGES} />
      </>}
      {canChange && <button type="button" className={PRIMARY} onClick={() => { setOpen(null); setDialog('edit'); }}><CalendarPlus className="h-4 w-4" /> New event</button>}
    </div>
    {canRead && <Loaded {...list} isEmpty={!events.length} empty={<Nothing title={words ? 'No event fits this search' : 'No events in this time'} />}>
      {days.map((day) => (
        <Panel key={day} title={showDay(day, 'EEEE, d MMMM')}><ul className="divide-y divide-neutral-800">
          {events.filter((event) => dayOf(event) === day).map((event) => (
            <li key={event.id} className="relative flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-3 text-xs transition hover:bg-neutral-900/60">
              <span className="w-28 shrink-0 tabular-nums text-neutral-400">{whenOf(event)}</span>
              <button type="button" onClick={() => setOpen(event)} className="min-w-0 flex-1 basis-48 break-words text-left text-sm font-semibold text-white after:absolute after:inset-0 hover:underline">{event.title}</button>
              {event.meetLink && <Chip>Google Meet</Chip>}{event.meetingId && <Chip tone="info">From TeamSinc</Chip>}
            </li>
          ))}
        </ul></Panel>
      ))}
    </Loaded>}
    {open && !dialog && <EventDetails event={open} canChange={canChange} canImport={['FOUNDER', 'ADMIN'].includes(profile.role)} onAction={setDialog} onClose={() => setOpen(null)} />}
    {dialog === 'edit' && <EventDialog connection={connection} calendarId={calendarId} event={open} onSaved={async () => { setOpen(null); await list.reload(); }} onClose={closeDialog} />}
    {dialog === 'import' && <ImportDialog connection={connection} calendarId={calendarId} event={open} onClose={closeDialog} />}
    <ConfirmModal isOpen={dialog === 'cancel'} title="Cancel this event?" message={open && `“${open.title}”, ${showTime(open.start)}. It is removed from the calendar${open.people.length ? `, and Google tells the ${open.people.length} invited people` : ''}.`} confirmText="Cancel the event" cancelText="Keep it" loading={isCancelling} onConfirm={cancel} onCancel={closeDialog} />
  </>;
};
