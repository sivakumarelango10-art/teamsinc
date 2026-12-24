import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, FlaskConical, Plus, Trash2 } from 'lucide-react';
import { automationApi } from '../../api/automationApi';
import { showNotice } from '../../utils/notices';
import { ACTIONS, EMPTY_WORKFLOW, entityOf, EVERY, FIELDS, TRIGGERS } from '../../utils/workflowCatalog';
import { checkWorkflow, describeWorkflow } from '../../utils/workflowRules';
import { CheckField, FIELD, Field } from '../common/FormDialog';
import { ActionButton, Chip, Panel, PRIMARY, QUIET } from '../workspace/ui';
import { ActionFields, startConfig } from './ActionFields';
import { STATUS_LABELS, STATUS_TONES } from './automationText';
import { Conditions } from './Conditions';

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const GROUPS = Object.entries(TRIGGERS).reduce((all, [key, [group, label]]) => ({ ...all, [group]: [...(all[group] || []), [key, label]] }), {});
const startOf = (trigger) => (trigger === 'SCHEDULE' ? { every: 'WEEK', weekday: 1, time: '09:00' } : Object.fromEntries(Object.entries(TRIGGERS[trigger][3] || {}).map(([key, [, , , start]]) => [key, start])));

const Step = ({ word, title, children }) => (
  <section className="relative pl-6 sm:pl-10">
    <span aria-hidden="true" className="absolute bottom-[-1.25rem] left-[7px] top-6 w-px bg-neutral-800 sm:left-[11px]" />
    <span aria-hidden="true" className="absolute left-0 top-5 h-[15px] w-[15px] rounded-full border-[3px] border-neutral-600 bg-black sm:left-1" />
    <div className="space-y-4 rounded-2xl border border-neutral-800 bg-neutral-950 p-4 sm:p-5">
      <h2 className="text-sm text-neutral-300"><span className="font-bold text-white">{word}</span> {title}</h2>
      {children}
    </div>
  </section>
);

const TriggerSettings = ({ trigger, config, onChange }) => {
  if (trigger === 'SCHEDULE') {
    const set = (key) => (e) => onChange({ ...config, [key]: e.target.value });
    return (
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="How often"><select value={config.every} onChange={(e) => onChange({ time: config.time, every: e.target.value, ...(e.target.value === 'WEEK' ? { weekday: 1 } : e.target.value === 'MONTH' ? { day: 1 } : {}) })} className={FIELD}>{EVERY.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></Field>
        {config.every === 'WEEK' && <Field label="Day"><select value={config.weekday} onChange={set('weekday')} className={FIELD}>{WEEKDAYS.map((label, index) => <option key={label} value={index + 1}>{label}</option>)}</select></Field>}
        {config.every === 'MONTH' && <Field label="Day of the month"><input type="number" min={1} max={28} value={config.day} onChange={set('day')} className={FIELD} /></Field>}
        <Field label="Time"><input type="time" value={config.time} onChange={set('time')} className={FIELD} /></Field>
      </div>
    );
  }
  return Object.entries(TRIGGERS[trigger][3] || {}).map(([key, [label, min, max]]) => <Field key={key} label={label}><input type="number" min={min} max={max} value={config[key] ?? ''} onChange={(e) => onChange({ ...config, [key]: e.target.value })} className={`${FIELD} sm:max-w-40`} /></Field>);
};

/** Moves the automation to another kind of record. What only the old kind has is taken out. */
const changeTrigger = (workflow, trigger) => {
  const next = { ...workflow, trigger, triggerConfig: startOf(trigger) };
  if (entityOf(trigger) === entityOf(workflow.trigger)) return next;
  const keep = (value) => (typeof value === 'string' && value.startsWith('ref:') ? '' : value);
  return { ...next, conditions: { match: 'ALL', groups: [] }, actions: workflow.actions.map((action) => ({ ...action, config: Object.fromEntries(Object.entries(action.config).map(([key, value]) => [key, Array.isArray(value) ? value.map(keep).filter(Boolean) : keep(value)])) })) };
};
let lastKey = 0;
const withKeys = (workflow) => ({ ...workflow, actions: workflow.actions.map((action) => ({ ...action, key: action.key || (lastKey += 1) })) });

/** `initial` is a saved automation, a template, a draft of the Copilot or nothing. */
export const WorkflowBuilder = ({ initial, options, onSaved, onClose }) => {
  const [workflow, setWorkflow] = useState(() => withKeys({ ...EMPTY_WORKFLOW, ...initial }));
  const [trial, setTrial] = useState(null);
  const names = useMemo(() => Object.fromEntries([...options.people, ...options.departments, ...options.projects, ...options.groups, ...options.goalResults].map(({ id, name }) => [id, name])), [options]);
  const entity = entityOf(workflow.trigger);
  const { problems } = useMemo(() => checkWorkflow(workflow), [workflow]);
  const change = (values) => { setTrial(null); setWorkflow((prev) => ({ ...prev, ...values })); };
  const setting = (values) => change({ settings: { ...workflow.settings, ...values } });
  const setAction = (index, action) => change({ actions: workflow.actions.map((one, i) => (i === index ? action : one)) });
  const move = (index, by) => { const actions = [...workflow.actions]; [actions[index], actions[index + by]] = [actions[index + by], actions[index]]; change({ actions }); };
  const offered = Object.entries(ACTIONS).filter(([type, action]) => (!action.entity || action.entity === entity) && (type !== 'send_email' || options.canSendMail));
  const isOn = workflow.status === 'ACTIVE';

  const save = async (switchOn) => {
    const saved = await automationApi.save(workflow.id, workflow);
    // From here on it exists, so a failure while switching on must not create it twice.
    setWorkflow(withKeys(saved));
    if (switchOn) await automationApi.setStatus(saved.id, 'ACTIVE');
    showNotice(switchOn ? `"${saved.name}" is on.` : 'Saved.');
    onSaved();
  };

  return (
    <div className="mx-auto w-full max-w-7xl space-y-5 pb-20">
      <header className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={onClose} className={QUIET}><ArrowLeft className="h-4 w-4" /> Automations</button>
        <h1 className="text-xl font-extrabold tracking-tight text-white">{workflow.id ? 'Edit automation' : 'New automation'}</h1>
        {workflow.id && <Chip tone={STATUS_TONES[workflow.status]}>{STATUS_LABELS[workflow.status]}</Chip>}
      </header>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-5">
          <div className="grid gap-3 rounded-2xl border border-neutral-800 bg-neutral-950 p-4 sm:grid-cols-2 sm:p-5">
            <Field label="Name"><input value={workflow.name} maxLength={120} onChange={(e) => change({ name: e.target.value })} className={FIELD} /></Field>
            <Field label="What it is for" optional><input value={workflow.description} maxLength={1000} onChange={(e) => change({ description: e.target.value })} className={FIELD} /></Field>
          </div>
          <Step word="When" title="this happens">
            <select aria-label="When it starts" value={workflow.trigger || ''} onChange={(e) => { setTrial(null); setWorkflow((prev) => changeTrigger(prev, e.target.value)); }} className={FIELD}>
              {Object.entries(GROUPS).map(([group, triggers]) => <optgroup key={group} label={group}>{triggers.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</optgroup>)}
            </select>
            <TriggerSettings trigger={workflow.trigger} config={workflow.triggerConfig} onChange={(triggerConfig) => change({ triggerConfig })} />
          </Step>
          {Object.keys(FIELDS[entity]).length > 0 && <Step word="Only if" title="these conditions fit"><Conditions key={entity} conditions={workflow.conditions} onChange={(conditions) => change({ conditions })} entity={entity} options={options} /></Step>}
          {workflow.actions.map((action, index) => (
            <Step key={action.key} word={index ? 'And then' : 'Then'} title="do this">
              <div className="flex items-center gap-1">
                <select aria-label={`Action ${index + 1}`} value={action.type || ''} onChange={(e) => setAction(index, { key: action.key, type: e.target.value, config: startConfig(e.target.value) })} className={FIELD}>
                  {!offered.some(([type]) => type === action.type) && <option value={action.type || ''}>{ACTIONS[action.type]?.label || 'Choose'} (does not fit here)</option>}
                  {offered.map(([type, { label }]) => <option key={type} value={type}>{label}</option>)}
                </select>
                {[['Move up', ArrowUp, index === 0, () => move(index, -1)], ['Move down', ArrowDown, index === workflow.actions.length - 1, () => move(index, 1)], ['Remove', Trash2, false, () => change({ actions: workflow.actions.filter((_, i) => i !== index) })]].map(([label, Icon, isOff, run]) => <button key={label} type="button" disabled={isOff} onClick={run} aria-label={`${label}: action ${index + 1}`} className="shrink-0 rounded-lg p-2 text-neutral-400 transition hover:bg-neutral-900 hover:text-white disabled:opacity-30"><Icon className="h-4 w-4" /></button>)}
              </div>
              {ACTIONS[action.type] && <ActionFields type={action.type} config={action.config} onChange={(config) => setAction(index, { ...action, config })} entity={entity} options={options} names={names} />}
            </Step>
          ))}
          {workflow.actions.length < 10 && <div className="pl-6 sm:pl-10">
            <select aria-label="Add an action" value="" onChange={(e) => change({ actions: [...workflow.actions, { key: (lastKey += 1), type: e.target.value, config: startConfig(e.target.value) }] })} className={`${FIELD} border-dashed`}>
              <option value="">{workflow.actions.length ? 'Add another action' : 'Add the first action'}</option>
              {offered.map(([type, { label }]) => <option key={type} value={type}>{label}</option>)}
            </select>
            {!options.canSendMail && <p className="mt-2 text-[11px] text-neutral-400">Email is not offered, because no email service is set up on the server.</p>}
          </div>}
          <Panel title="Settings"><div className="space-y-4 p-4 sm:p-5">
            <CheckField label="Ask for approval before each run" hint="It waits until an Admin or the Founder other than its owner approves." checked={workflow.settings.needsApproval} onChange={(needsApproval) => setting({ needsApproval })} />
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="At most, runs in an hour"><input type="number" min={1} max={100} value={workflow.settings.hourlyLimit ?? ''} onChange={(e) => setting({ hourlyLimit: e.target.value })} className={FIELD} /></Field>
              <Field label="Tries after a failure"><input type="number" min={0} max={5} value={workflow.settings.maxRetries ?? ''} onChange={(e) => setting({ maxRetries: e.target.value })} className={FIELD} /></Field>
              <Field label="Tell me"><select value={workflow.settings.tells} onChange={(e) => setting({ tells: e.target.value })} className={FIELD}><option value="FAILURE">when it fails</option><option value="ALWAYS">after every run</option><option value="NEVER">never</option></select></Field>
            </div>
          </div></Panel>
        </div>
        <aside className="space-y-4 lg:sticky lg:top-4">
          <Panel title="In words"><div className="space-y-4 p-4 text-xs leading-relaxed">
            <p className="whitespace-pre-line break-words text-neutral-200">{describeWorkflow(workflow, names)}</p>
            {problems.length > 0 && <div><p className="font-semibold text-amber-300">Still missing</p><ul className="mt-1 list-disc space-y-1 pl-4 text-neutral-300">{problems.map((problem) => <li key={problem}>{problem}</li>)}</ul></div>}
            <p className="text-neutral-400">It runs with your rights: it can only see and change what you can. {isOn ? 'Changes count from the moment you save them.' : 'Nothing happens until you switch it on.'}</p>
            <div className="flex flex-wrap gap-2">
              {isOn ? <ActionButton className={PRIMARY} disabled={problems.length > 0} failure="The automation could not be saved." onAction={() => save(false)}>Save changes</ActionButton> : <>
                <ActionButton className={PRIMARY} disabled={problems.length > 0} failure="The automation could not be switched on." onAction={() => save(true)}>Save and switch on</ActionButton>
                <ActionButton disabled={workflow.name.trim().length < 3 || !workflow.actions.length} failure="The draft could not be saved." onAction={() => save(false)}>Save as draft</ActionButton>
              </>}
              <ActionButton disabled={problems.length > 0} failure="The test did not work." onAction={async () => setTrial(await automationApi.tryOut(workflow))}><FlaskConical className="h-4 w-4" /> Test</ActionButton>
            </div>
          </div></Panel>
          {trial && <Panel title="Test, nothing was changed"><div role="status" className="space-y-3 p-4 text-xs leading-relaxed text-neutral-300">
            {trial.problems.map((problem) => <p key={problem} className="text-amber-300">{problem}</p>)}
            {!trial.problems.length && !trial.subject && <p>There is no record of this kind yet, so there is nothing to test with.</p>}
            {trial.subject && <>
              <p>With the newest record, <span className="font-semibold text-white">{trial.subject}</span>: {trial.passed ? 'the conditions fit, and this would happen.' : 'the conditions do not fit, so nothing would happen. Otherwise:'}</p>
              <ol className="space-y-2">{trial.actions.map(({ title, text }, index) => <li key={index} className="rounded-xl border border-neutral-800 p-3"><p className="font-semibold text-white">{title}</p>{text && <p className="mt-1 whitespace-pre-line break-words">{text}</p>}</li>)}</ol>
            </>}
          </div></Panel>}
        </aside>
      </div>
    </div>
  );
};
export const NewButton = (props) => <button type="button" className={PRIMARY} {...props}><Plus className="h-4 w-4" /> New automation</button>;
