import React, { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { integrationsApi } from '../../api/integrationsApi';
import { meetingsApi } from '../../api/meetingsApi';
import { usersApi } from '../../api/usersApi';
import { showError } from '../../utils/notices';
import { MEETING_TYPES } from '../../utils/meetings';
import { toDayString } from '../../utils/projectMetrics';
import MemberPicker from '../chat/MemberPicker';
import { ActionButton } from '../workspace/ui';
import { CheckField, Field, FIELD, FormDialog } from '../common/FormDialog';

const MODES = [{ value: 'single', label: 'One meeting' }, { value: 'recurring', label: 'Repeating' }, { value: 'multiple', label: 'Several dates' }];
const AUDIENCES = [
  { value: 'ALL', label: 'Everyone' },
  { value: 'LEADERSHIP_ONLY', label: 'Leadership' },
  { value: 'DEPARTMENT_ONLY', label: 'One department' },
  { value: 'INVITED_ONLY', label: 'Only people I invite' }
];
const FREQUENCIES = [
  { value: 'DAILY', label: 'Every day' },
  { value: 'WEEKDAYS', label: 'Monday to Friday' },
  { value: 'WEEKLY', label: 'Every week' },
  { value: 'MONTHLY', label: 'Every month' }
];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const clock = (date) => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
const toTimes = ({ date, start, end }) => ({ startTime: new Date(`${date}T${start}`), endTime: new Date(`${date}T${end}`) });
const newSession = () => ({ date: toDayString(new Date()), start: '10:00', end: '11:00' });

const TimeFields = ({ value, onChange, children }) => (
  <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1.4fr_1fr_1fr_auto]">
    <div className="col-span-2 sm:col-span-1">
      <Field label="Date"><input type="date" required value={value.date} onChange={(e) => onChange({ ...value, date: e.target.value })} className={FIELD} /></Field>
    </div>
    <Field label="Starts"><input type="time" required value={value.start} onChange={(e) => onChange({ ...value, start: e.target.value })} className={FIELD} /></Field>
    <Field label="Ends"><input type="time" required value={value.end} onChange={(e) => onChange({ ...value, end: e.target.value })} className={FIELD} /></Field>
    {children}
  </div>
);

/** Says which meeting is already planned at that time. It is a hint, so a failed check only goes to the console. */
function useOverlap(time, enabled) {
  const [conflict, setConflict] = useState(null);
  const { startTime, endTime } = toTimes(time);
  const [from, to] = [startTime.getTime(), endTime.getTime()];

  useEffect(() => {
    setConflict(null);
    if (!enabled || !(to > from)) return undefined;
    let isCurrent = true;
    const timer = setTimeout(() => {
      meetingsApi.checkOverlap(new Date(from).toISOString(), new Date(to).toISOString())
        .then(({ conflicts }) => { if (isCurrent) setConflict(conflicts[0] || null); })
        .catch((error) => console.warn('Could not check for overlapping meetings:', error));
    }, 400);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [enabled, from, to]);

  return conflict;
}

/** Schedules meetings, or changes `meeting`. Times are entered and saved in the time zone of this device. */
export const MeetingFormModal = ({ meeting = null, departments, onClose, onSaved }) => {
  const [mode, setMode] = useState('single');
  const [form, setForm] = useState({
    title: meeting?.title || '',
    meetingType: meeting?.meetingType || 'GENERAL',
    isWeeklyMeeting: meeting?.isWeeklyMeeting || false,
    meetingLink: meeting?.meetingLink || '',
    agenda: meeting?.agenda || '',
    description: meeting?.description || '',
    visibility: 'ALL',
    departmentId: '',
    participantIds: []
  });
  const [sessions, setSessions] = useState(() => [meeting
    ? { date: toDayString(new Date(meeting.startTime)), start: clock(new Date(meeting.startTime)), end: clock(new Date(meeting.endTime)) }
    : newSession()]);
  const [repeat, setRepeat] = useState({ frequency: 'WEEKLY', daysOfWeek: [new Date().getDay()], count: 6 });
  const [people, setPeople] = useState([]);
  const change = (name) => (event) => setForm((prev) => ({ ...prev, [name]: event.target.value }));
  const conflict = useOverlap(sessions[0], !meeting && mode === 'single');
  const isInviteOnly = form.visibility === 'INVITED_ONLY';
  const isLinkOptional = Boolean(meeting) && !meeting.meetingLink;

  useEffect(() => {
    if (isInviteOnly) usersApi.getUsers().then((rows) => setPeople(rows.filter((p) => p.is_active))).catch((error) => showError(error, 'The team could not be loaded.'));
  }, [isInviteOnly]);

  const save = async () => {
    const times = (mode === 'multiple' ? sessions : sessions.slice(0, 1)).map(toTimes);
    if (times.some(({ startTime, endTime }) => !(endTime > startTime))) throw new Error('A meeting has to end after it starts.');
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (meeting) {
      const { title, meetingType, isWeeklyMeeting, meetingLink, agenda, description } = form;
      await meetingsApi.updateMeeting(meeting.id, { title, meetingType, isWeeklyMeeting, meetingLink, agenda, description, timezone, ...times[0] });
    } else if (mode === 'single') {
      await meetingsApi.createMeeting({ ...form, timezone, ...times[0] });
    } else {
      await meetingsApi.createMultipleSessions({
        ...form,
        timezone,
        seriesTitle: form.title,
        ...(mode === 'recurring'
          ? { recurrenceRule: { ...repeat, initialStartTime: times[0].startTime, initialEndTime: times[0].endTime } }
          : { sessions: times.map((time, index) => ({ ...time, title: `${form.title.trim()} (${index + 1})` })) })
      });
    }
    onSaved();
  };

  const makeLink = async () => {
    const { startTime, endTime } = toTimes(sessions[0]);
    if (!(endTime > startTime)) throw new Error('Choose the date and time first.');
    const meetingLink = await integrationsApi.createMeetLink({ title: form.title.trim(), start: startTime.toISOString(), end: endTime.toISOString(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    setForm((prev) => ({ ...prev, meetingLink }));
  };

  const canSubmit = Boolean(form.title.trim())
    && (form.visibility !== 'DEPARTMENT_ONLY' || Boolean(form.departmentId))
    && (!isInviteOnly || form.participantIds.length > 0)
    && (mode !== 'recurring' || repeat.frequency !== 'WEEKLY' || repeat.daysOfWeek.length > 0);

  return (
    <FormDialog title={meeting ? 'Change the meeting' : 'Schedule a meeting'} submitLabel={meeting ? 'Save changes' : 'Schedule'} failure="The meeting could not be saved." canSubmit={canSubmit} onSubmit={save} onClose={onClose}>
      {!meeting && (
        <div role="group" aria-label="How often" className="grid grid-cols-3 gap-1 rounded-xl border border-neutral-800 bg-neutral-900 p-1">
          {MODES.map(({ value, label }) => (
            <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)} className={`rounded-lg px-2 py-2 text-xs font-semibold transition ${mode === value ? 'bg-white text-black' : 'text-neutral-400 hover:text-white'}`}>{label}</button>
          ))}
        </div>
      )}
      <Field label="Title"><input data-autofocus required maxLength={200} value={form.title} onChange={change('title')} className={FIELD} /></Field>

      {mode === 'multiple'
        ? (
          <div className="space-y-3">
            {sessions.map((session, index) => (
              <TimeFields key={index} value={session} onChange={(value) => setSessions((prev) => prev.map((row, i) => (i === index ? value : row)))}>
                {sessions.length > 1 && <button type="button" aria-label={`Remove date ${index + 1}`} onClick={() => setSessions((prev) => prev.filter((_, i) => i !== index))} className="self-end rounded-lg p-3 text-neutral-400 transition hover:bg-neutral-900 hover:text-white"><Trash2 className="h-4 w-4" /></button>}
              </TimeFields>
            ))}
            {sessions.length < 30 && <button type="button" onClick={() => setSessions((prev) => [...prev, prev.at(-1)])} className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-neutral-700 py-2 text-xs font-semibold text-neutral-300 transition hover:border-neutral-500 hover:text-white"><Plus className="h-3.5 w-3.5" /> Add date</button>}
          </div>
        )
        : <TimeFields value={sessions[0]} onChange={(value) => setSessions((prev) => [value, ...prev.slice(1)])} />}
      {conflict && <p role="status" className="text-xs text-amber-300">“{conflict.title}” is already planned at that time.</p>}

      {mode === 'recurring' && (
        <>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Repeats">
              <select value={repeat.frequency} onChange={(e) => setRepeat({ ...repeat, frequency: e.target.value })} className={FIELD}>
                {FREQUENCIES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
              </select>
            </Field>
            <Field label="Number of meetings"><input type="number" required min="2" max="30" value={repeat.count} onChange={(e) => setRepeat({ ...repeat, count: e.target.value })} className={FIELD} /></Field>
          </div>
          {repeat.frequency === 'WEEKLY' && (
            <div role="group" aria-label="Weekdays" className="grid grid-cols-7 gap-1">
              {WEEKDAYS.map((label, day) => {
                const isOn = repeat.daysOfWeek.includes(day);
                return (
                  <button key={label} type="button" aria-pressed={isOn} onClick={() => setRepeat({ ...repeat, daysOfWeek: isOn ? repeat.daysOfWeek.filter((d) => d !== day) : [...repeat.daysOfWeek, day] })} className={`rounded-lg border py-2 text-xs font-semibold transition ${isOn ? 'border-white bg-white text-black' : 'border-neutral-800 text-neutral-400 hover:text-white'}`}>{label}</button>
                );
              })}
            </div>
          )}
        </>
      )}

      <Field label="Meeting link" optional={isLinkOptional}><input type="url" required={!isLinkOptional} pattern="https://.+" title="A link that starts with https://" placeholder="https://" value={form.meetingLink} onChange={change('meetingLink')} className={FIELD} /></Field>
      {mode !== 'multiple' && <ActionButton onAction={makeLink} done="The link is ready. It also has an event in your Google Calendar." failure="The Google Meet link could not be made.">Make a Google Meet link</ActionButton>}
      <Field label="Type">
        <select value={form.meetingType} onChange={change('meetingType')} className={FIELD}>
          {!MEETING_TYPES.some(({ value }) => value === form.meetingType) && <option value={form.meetingType}>{form.meetingType}</option>}
          {MEETING_TYPES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
        </select>
      </Field>
      <CheckField label="Weekly team meeting" checked={form.isWeeklyMeeting} onChange={(isWeeklyMeeting) => setForm((prev) => ({ ...prev, isWeeklyMeeting }))} />

      {!meeting && (
        <Field label="Who is it for?">
          <select value={form.visibility} onChange={change('visibility')} className={FIELD}>
            {AUDIENCES.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
        </Field>
      )}
      {form.visibility === 'DEPARTMENT_ONLY' && (
        <Field label="Department">
          <select required value={form.departmentId} onChange={change('departmentId')} className={FIELD}>
            <option value="">Choose a department</option>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </Field>
      )}
      {isInviteOnly && <MemberPicker people={people} selectedIds={form.participantIds} onChange={(participantIds) => setForm((prev) => ({ ...prev, participantIds }))} emptyText="Nobody to invite." />}

      <Field label="Agenda" optional><textarea rows={3} maxLength={5000} value={form.agenda} onChange={change('agenda')} className={`${FIELD} resize-none`} /></Field>
      <Field label="Notes" optional><textarea rows={2} maxLength={5000} value={form.description} onChange={change('description')} className={`${FIELD} resize-none`} /></Field>
    </FormDialog>
  );
};
