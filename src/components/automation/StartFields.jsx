import React, { useState } from 'react';
import { Copy } from 'lucide-react';
import { Link } from 'react-router-dom';
import { SERVICES } from '../../utils/integrationCatalog';
import { EVERY, TRIGGER_SERVICES, TRIGGERS } from '../../utils/workflowCatalog';
import { nextStarts } from '../../utils/schedule';
import { showNotice } from '../../utils/notices';
import { FIELD, Field } from '../common/FormDialog';
import { ActionButton, QUIET, showTime } from '../workspace/ui';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const LONG = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const GROUPS = Object.entries(TRIGGERS).reduce((all, [key, [group, label]]) => ({ ...all, [group]: [...(all[group] || []), [key, label]] }), {});
export const startOf = (trigger) => (trigger === 'SCHEDULE' ? { every: 'WEEK', weekdays: [1], time: '09:00' } : Object.fromEntries(Object.entries(TRIGGERS[trigger][3] || {}).map(([key, [, min, , start]]) => [key, typeof min === 'number' ? start : ''])));
const START_OF_EVERY = { HOUR: { hours: 1 }, WEEK: { weekdays: [1] }, MONTH: { day: 1 }, ONCE: { date: '' } };

const Schedule = ({ config, onChange, timeZone }) => {
  const set = (key) => (e) => onChange({ ...config, [key]: e.target.value });
  const days = config.weekdays || [];
  const own = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zones = [...new Set([own, config.timeZone].filter((zone) => zone && zone !== timeZone))];
  let next = [];
  const isReady = config.every === 'HOUR' || (config.time && (config.every !== 'ONCE' || config.date) && (config.every !== 'WEEK' || days.length) && (config.every !== 'MONTH' || config.day));
  if (isReady) next = nextStarts({ ...config, hours: Number(config.hours), day: Number(config.day) }, timeZone);
  return <>
    <Field label="How often"><select value={config.every || ''} onChange={(e) => onChange({ every: e.target.value, ...(e.target.value !== 'HOUR' && { time: config.time || '09:00' }), ...(config.timeZone && { timeZone: config.timeZone }), ...START_OF_EVERY[e.target.value] })} className={FIELD}>{EVERY.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
    {config.every === 'HOUR' && <Field label="Hours between two starts, counted from midnight"><select value={config.hours} onChange={set('hours')} className={FIELD}>{[1, 2, 3, 4, 6, 8, 12].map((hours) => <option key={hours} value={hours}>{hours}</option>)}</select></Field>}
    {config.every === 'WEEK' && <div role="group" aria-label="Days of the week" className="flex flex-wrap gap-1.5">{WEEKDAYS.map((label, index) => { const day = index + 1; const isOn = days.includes(day); return <button key={label} type="button" aria-pressed={isOn} aria-label={LONG[index]} onClick={() => onChange({ ...config, weekdays: isOn ? days.filter((one) => one !== day) : [...days, day].sort() })} className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${isOn ? 'border-white bg-white text-black' : 'border-neutral-700 text-neutral-300 hover:border-neutral-500'}`}>{label}</button>; })}</div>}
    {config.every === 'MONTH' && <Field label="Day of the month (1 to 28)"><input type="number" min={1} max={28} value={config.day ?? ''} onChange={set('day')} className={FIELD} /></Field>}
    {config.every === 'ONCE' && <Field label="Date"><input type="date" value={config.date || ''} onChange={set('date')} className={FIELD} /></Field>}
    {config.every !== 'HOUR' && <Field label="Time"><input type="time" value={config.time || ''} onChange={set('time')} className={FIELD} /></Field>}
    <Field label="Time zone"><select value={config.timeZone || ''} onChange={(e) => { const { timeZone: _, ...rest } = config; onChange(e.target.value ? { ...rest, timeZone: e.target.value } : rest); }} className={FIELD}><option value="">Workspace ({timeZone.replaceAll('_', ' ')})</option>{zones.map((zone) => <option key={zone} value={zone}>{zone.replaceAll('_', ' ')}</option>)}</select></Field>
    <p className="text-[11px] leading-relaxed text-neutral-400">{next.length ? `Next: ${next.map((at) => showTime(at)).join('; ')}, by the clock of this device. ` : isReady && 'This time is over. '}It starts within five minutes of the time.</p>
  </>;
};

const Webhook = ({ workflow, onRenew }) => {
  const [address, setAddress] = useState('');
  return (
    <div className="space-y-3 text-xs leading-relaxed text-neutral-300">
      <p>Another service starts this automation by sending JSON (at most 64 KB) with POST to a secret address. Whoever knows the address can start it, so treat it like a password.</p>
      {address && <div className="space-y-2"><p className="break-all rounded-xl border border-neutral-700 bg-neutral-900 p-3 font-mono text-[11px] text-white">{address}</p><p className="text-amber-300">Copy it now. It is not shown again.</p><button type="button" className={QUIET} onClick={async () => { await navigator.clipboard.writeText(address); showNotice('Copied.'); }}><Copy className="h-4 w-4" /> Copy the address</button></div>}
      {workflow.hook && !address && <p>There is an address since {showTime(workflow.hook.createdAt)}, {workflow.hook.lastUsedAt ? `last used ${showTime(workflow.hook.lastUsedAt)}` : 'not used yet'}.</p>}
      {workflow.id ? <ActionButton failure="The address could not be made." onAction={async () => setAddress(`${window.location.origin}${await onRenew()}`)}>{workflow.hook || address ? 'Replace it by a new address' : 'Make the address'}</ActionButton> : <p className="text-neutral-400">Save the draft first. Then you can make the address here.</p>}
      <p className="text-neutral-400">What was sent can be used in texts as {'{{data.name}}'}, with dots for deeper fields. A header <span className="font-mono">Idempotency-Key</span> keeps a repeated call from starting it twice.</p>
    </div>
  );
};

export const StartFields = ({ workflow, onTrigger, onConfig, options, onRenew }) => <>
  <Field label="When it starts">
    <select value={workflow.trigger || ''} onChange={(e) => onTrigger(e.target.value)} className={FIELD}>
      {Object.entries(GROUPS).map(([group, triggers]) => <optgroup key={group} label={group}>{triggers.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</optgroup>)}
    </select>
  </Field>
  {workflow.trigger === 'SCHEDULE' && <Schedule config={workflow.triggerConfig} onChange={onConfig} timeZone={options.timeZone} />}
  {workflow.trigger === 'WEBHOOK' && <Webhook workflow={workflow} onRenew={onRenew} />}
  {TRIGGER_SERVICES[workflow.trigger] && <p className="text-[11px] leading-relaxed text-neutral-400">It uses your own connection with {SERVICES[TRIGGER_SERVICES[workflow.trigger][0]].name} and looks every five minutes. <Link to="/integrations" className="font-semibold text-white underline underline-offset-4">Integrations</Link></p>}
  {workflow.trigger !== 'SCHEDULE' && Object.entries(TRIGGERS[workflow.trigger]?.[3] || {}).map(([key, [label, min, max]]) => <Field key={key} label={label}><input {...(typeof min === 'number' ? { type: 'number', min, max } : { type: 'text', maxLength: 300, placeholder: max })} value={workflow.triggerConfig[key] ?? ''} onChange={(e) => onConfig({ ...workflow.triggerConfig, [key]: e.target.value })} className={FIELD} /></Field>)}
</>;
