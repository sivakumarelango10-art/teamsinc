import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { leaveApi } from '../../api/leaveApi';
import { WEEKDAYS } from '../../utils/calendarDays';
import { CheckField, FIELD, Field, FormDialog } from '../common/FormDialog';
import MemberPicker from '../chat/MemberPicker';
import { ActionButton, FilePicker, QUIET } from '../workspace/ui';
import { EFFECTS } from './AvailabilityCalendar';

export const ApplyDialog = ({ categories, balances, today, onSaved, onClose }) => {
  const [values, setValues] = useState({ categoryId: '', startsOn: today, endsOn: today, part: 'FULL', reason: '' });
  const [files, setFiles] = useState([]);
  const set = (field) => (event) => setValues((prev) => ({ ...prev, [field]: event.target.value }));
  const category = categories.find(({ id }) => id === values.categoryId);
  const balance = balances.find(({ categoryId }) => categoryId === values.categoryId);
  const isOneDay = values.startsOn === values.endsOn;
  return (
    <FormDialog
      title="Apply for leave" submitLabel="Send request" failure="The leave could not be sent." onClose={onClose}
      canSubmit={Boolean(category && (!category.needsDocument || files.length))}
      onSubmit={async () => onSaved(await leaveApi.apply({ ...values, part: isOneDay ? values.part : 'FULL', files }))}
    >
      <Field label="Kind of leave">
        <select data-autofocus required value={values.categoryId} onChange={set('categoryId')} className={FIELD}><option value="">Choose</option>{categories.filter(({ isActive }) => isActive).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select>
      </Field>
      {balance?.allocated != null && <p className="text-xs text-neutral-400">{balance.remaining} of {balance.allocated} days are left this year.</p>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="First day"><input type="date" required value={values.startsOn} onChange={(e) => setValues((prev) => ({ ...prev, startsOn: e.target.value, endsOn: prev.endsOn < e.target.value ? e.target.value : prev.endsOn }))} className={FIELD} /></Field>
        <Field label="Last day"><input type="date" required min={values.startsOn} value={values.endsOn} onChange={set('endsOn')} className={FIELD} /></Field>
      </div>
      {isOneDay && category?.allowsHalfDay && <Field label="How much of the day"><select value={values.part} onChange={set('part')} className={FIELD}><option value="FULL">The whole day</option><option value="MORNING">The morning</option><option value="AFTERNOON">The afternoon</option></select></Field>}
      <Field label="Reason" optional><textarea rows={3} maxLength={2000} value={values.reason} onChange={set('reason')} className={FIELD} /></Field>
      <p className="text-xs leading-relaxed text-neutral-400">Only you, your department manager and the people who approve it see the kind and the reason. Colleagues see that you are away.</p>
      <FilePicker files={files} onChange={setFiles} label={category?.needsDocument ? 'Add the document (needed)' : 'Add a document'} />
    </FormDialog>
  );
};

export const WithdrawDialog = ({ leave, onSaved, onClose }) => {
  const [reason, setReason] = useState('');
  return (
    <FormDialog title="Ask to withdraw this leave" submitLabel="Send" failure="It could not be sent." onSubmit={async () => onSaved(await leaveApi.withdraw(leave.id, reason))} onClose={onClose}>
      <p className="text-xs leading-relaxed text-neutral-300">The leave is approved, so the approver has to confirm it. Until then it stays as it is.</p>
      <Field label="Reason" optional><textarea data-autofocus rows={3} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} className={FIELD} /></Field>
    </FormDialog>
  );
};

export const LeaveCategoryDialog = ({ category, onSaved, onClose }) => {
  const [values, setValues] = useState({ name: '', description: '', effect: 'AWAY', needsDocument: false, allowsHalfDay: true, isActive: true, ...category });
  const set = (field, value) => setValues((prev) => ({ ...prev, [field]: value }));
  return (
    <FormDialog title={category ? 'Change this kind of leave' : 'New kind of leave'} submitLabel="Save" failure="It could not be saved." canSubmit={values.name.trim().length > 1} onSubmit={async () => { await leaveApi.saveCategory(category?.id, values); await onSaved(); }} onClose={onClose}>
      <Field label="Name"><input data-autofocus required minLength={2} maxLength={60} value={values.name} onChange={(e) => set('name', e.target.value)} className={FIELD} /></Field>
      <Field label="Colleagues see"><select value={values.effect} onChange={(e) => set('effect', e.target.value)} className={FIELD}>{Object.entries(EFFECTS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>
      <CheckField label="Half days are possible" checked={values.allowsHalfDay} onChange={(value) => set('allowsHalfDay', value)} />
      <CheckField label="A document is needed" checked={values.needsDocument} onChange={(value) => set('needsDocument', value)} />
      <CheckField label="Can be used" checked={values.isActive} onChange={(value) => set('isActive', value)} />
    </FormDialog>
  );
};

export const HolidaysDialog = ({ year, onSaved, onClose }) => {
  const [days, setDays] = useState([{ day: `${year}-01-01`, name: '' }]);
  const change = (index, values) => setDays(days.map((entry, i) => (i === index ? { ...entry, ...values } : entry)));
  return (
    <FormDialog title="Add holidays" submitLabel="Save holidays" failure="The holidays could not be saved." onSubmit={async () => { await leaveApi.saveHolidays(days); await onSaved(); }} onClose={onClose}>
      {days.map((entry, index) => (
        <div key={index} className="flex items-center gap-2">
          <input type="date" required aria-label={`Day ${index + 1}`} value={entry.day} onChange={(e) => change(index, { day: e.target.value })} className={`${FIELD} w-40 shrink-0`} />
          <input required minLength={2} maxLength={120} aria-label={`Name ${index + 1}`} placeholder="Name" value={entry.name} onChange={(e) => change(index, { name: e.target.value })} className={FIELD} />
          <button type="button" disabled={days.length === 1} onClick={() => setDays(days.filter((_, i) => i !== index))} aria-label={`Remove line ${index + 1}`} className="p-1.5 text-neutral-400 hover:text-white disabled:opacity-30"><Trash2 className="h-4 w-4" /></button>
        </div>
      ))}
      <button type="button" className={QUIET} onClick={() => setDays([...days, { day: days.at(-1).day, name: '' }])}><Plus className="h-3.5 w-3.5" /> Another day</button>
      <p className="text-xs leading-relaxed text-neutral-400">Leave that was already counted keeps its number of days.</p>
    </FormDialog>
  );
};

/** Days of a year for one or many people, with the reason for the number. */
export const EntitlementDialog = ({ categories, people, year, onSaved, onClose }) => {
  const [values, setValues] = useState({ categoryId: '', days: '', basis: '', profileIds: people.map(({ id }) => id) });
  const set = (field) => (event) => setValues((prev) => ({ ...prev, [field]: event.target.value }));
  return (
    <FormDialog title={`Days for ${year}`} submitLabel="Save days" failure="The days could not be saved." canSubmit={Boolean(values.categoryId && values.days !== '' && values.basis.trim().length > 2 && values.profileIds.length)} onSubmit={async () => { await leaveApi.saveEntitlements({ ...values, year }); await onSaved(); }} onClose={onClose}>
      <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
        <Field label="Kind of leave"><select data-autofocus required value={values.categoryId} onChange={set('categoryId')} className={FIELD}><option value="">Choose</option>{categories.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>
        <Field label="Days"><input type="number" required min={0} max={366} step={0.5} value={values.days} onChange={set('days')} className={FIELD} /></Field>
      </div>
      <Field label="What this is based on"><input required minLength={3} maxLength={500} placeholder="For example: leave policy 2027, section 2" value={values.basis} onChange={set('basis')} className={FIELD} /></Field>
      <MemberPicker people={people} selectedIds={values.profileIds} onChange={(profileIds) => setValues((prev) => ({ ...prev, profileIds }))} />
    </FormDialog>
  );
};

export const ScheduleDialog = ({ person, schedule, onSaved, onClose }) => {
  const [weekdays, setWeekdays] = useState(schedule.weekdays);
  const [hours, setHours] = useState(schedule.hoursPerDay);
  return (
    <FormDialog title={person ? `Working time of ${person.full_name}` : 'Working time of the company'} submitLabel="Save" failure="It could not be saved." canSubmit={weekdays.length > 0} onSubmit={async () => { await leaveApi.saveSchedule({ profileId: person?.id, weekdays, hoursPerDay: hours }); await onSaved(); }} onClose={onClose}>
      <fieldset>
        <legend className="mb-1.5 text-xs font-semibold text-neutral-300">Working days</legend>
        <div className="grid grid-cols-7 gap-1.5">
          {WEEKDAYS.map((name, index) => {
            const isOn = weekdays.includes(index + 1);
            return <button key={name} type="button" aria-pressed={isOn} onClick={() => setWeekdays(isOn ? weekdays.filter((day) => day !== index + 1) : [...weekdays, index + 1])} className={`rounded-lg border py-2 text-xs font-semibold ${isOn ? 'border-white bg-white text-black' : 'border-neutral-800 text-neutral-400 hover:text-white'}`}>{name}</button>;
          })}
        </div>
      </fieldset>
      <Field label="Hours on a working day"><input type="number" required min={0.5} max={24} step={0.25} value={hours} onChange={(e) => setHours(e.target.value)} className={FIELD} /></Field>
      {person?.schedule && <ActionButton failure="The working time could not be changed." onAction={async () => { await leaveApi.saveSchedule({ profileId: person.id, weekdays: null }); await onSaved(); onClose(); }}>Use the working time of the company</ActionButton>}
    </FormDialog>
  );
};
