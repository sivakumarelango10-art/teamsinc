import React from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { TRIGGER_DATA, ACTIONS, WORDS_OF } from '../../utils/workflowCatalog';
import { canConnect, KINDS, stepsBefore, wayName, waysOf } from '../../utils/workflowGraph';
import { APPROVERS, DELAY_UNITS, describeStep } from '../../utils/workflowRules';
import { FIELD, Field } from '../common/FormDialog';
import { DANGER, Heading, QUIET } from '../workspace/ui';
import { ActionFields, startConfig } from './ActionFields';
import { Conditions } from './Conditions';
import { offeredSteps } from './StepLibrary';

const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
/** What a new step starts with. */
export const newStep = (key) => ({
  BRANCH: () => ({ kind: 'BRANCH', ways: [{ id: 'yes', name: 'Yes', conditions: { match: 'ALL', groups: [] } }] }), DELAY: () => ({ kind: 'DELAY', config: { amount: 1, unit: 'DAYS' } }), APPROVAL: () => ({ kind: 'APPROVAL', config: { approver: 'ADMIN', text: '' } })
}[key]?.() || { kind: 'ACTION', type: key, config: startConfig(key) });

/** Where the ways of a step lead, as a list: the same as the lines on the canvas, for keyboards, phones and screen readers. */
const Connections = ({ workflow, step, entity, names, onConnect, onDisconnect }) => (
  <div className="space-y-3">
    <Heading>What comes next</Heading>
    {(step ? waysOf(step).map((way) => [step.id, way, wayName(step, way)]) : [['start', 'start', 'Then']]).map(([from, way, name]) => {
      const targets = (from === 'start' ? workflow.start : step.next[way]) || [];
      const possible = workflow.steps.filter(({ id }) => canConnect(workflow, { from, way, to: id }));
      const label = (id) => `${id}: ${describeStep(workflow.steps.find((one) => one.id === id), entity, names)}`;
      return (
        <div key={way} className="space-y-1.5">
          <p className="text-[11px] font-semibold text-neutral-300">{name}</p>
          {targets.map((id) => <div key={id} className="flex items-center gap-2 rounded-lg border border-neutral-800 px-2.5 py-1.5 text-xs text-neutral-200"><span className="min-w-0 flex-1 truncate">{label(id)}</span><button type="button" onClick={() => onDisconnect({ from, way, to: id })} aria-label={`Remove the connection from "${name}" to ${id}`} className="rounded p-0.5 text-neutral-400 hover:text-white"><X className="h-3.5 w-3.5" /></button></div>)}
          {possible.length > 0 && <select value="" onChange={(e) => onConnect({ from, way, to: e.target.value })} aria-label={`Connect "${name}" to a step`} className={`${FIELD} !py-1.5 !text-xs`}><option value="">{targets.length ? 'Connect to another step too' : 'Connect to a step'}</option>{possible.map(({ id }) => <option key={id} value={id}>{label(id)}</option>)}</select>}
          {!targets.length && !possible.length && <p className="text-[11px] text-neutral-400">It ends here. Add a step from the library.</p>}
        </div>
      );
    })}
  </div>
);

const Branch = ({ step, onChange, ...rest }) => {
  const setWay = (index, way) => onChange({ ...step, ways: step.ways.map((one, i) => (i === index ? way : one)) });
  const add = () => { let number = step.ways.length + 1; while (step.ways.some(({ id }) => id === `w${number}`)) number += 1; onChange({ ...step, ways: [...step.ways, { id: `w${number}`, name: `Way ${number}`, conditions: { match: 'ALL', groups: [] } }] }); };
  const remove = (index) => { const { [step.ways[index].id]: _, ...next } = step.next; onChange({ ...step, ways: step.ways.filter((_way, i) => i !== index), next }); };
  return <>
    {step.ways.length > 1 && <p className="text-[11px] text-neutral-400">The first way that fits is taken, from top to bottom.</p>}
    {step.ways.map((way, index) => (
      <div key={way.id} className="space-y-3 rounded-xl border border-neutral-800 p-3">
        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1"><Field label={step.ways.length > 1 ? `Name of way ${index + 1}` : 'Name of the way when it fits'}><input value={way.name} maxLength={40} onChange={(e) => setWay(index, { ...way, name: e.target.value })} className={`${FIELD} !py-1.5`} /></Field></div>
          {step.ways.length > 1 && <button type="button" onClick={() => remove(index)} aria-label={`Remove way ${index + 1}`} className="rounded-lg p-2 text-neutral-400 transition hover:bg-neutral-900 hover:text-white"><Trash2 className="h-4 w-4" /></button>}
        </div>
        <Conditions conditions={way.conditions} onChange={(conditions) => setWay(index, { ...way, conditions })} {...rest} />
      </div>
    ))}
    {step.ways.length < 6 && <button type="button" onClick={add} className={QUIET}><Plus className="h-4 w-4" /> Another way</button>}
  </>;
};

export const StepPanel = ({ workflow, step, entity, options, names, onChange, onRemove, onConnect, onDisconnect, children }) => {
  if (!step) return <div className="space-y-4">{children}<Connections workflow={workflow} entity={entity} names={names} onConnect={onConnect} onDisconnect={onDisconnect} /></div>;
  const before = stepsBefore(workflow, step.id);
  const results = workflow.steps.filter(({ id, type }) => before.has(id) && ACTIONS[type]?.output).map(({ id, type }) => [`${id}.text`, `Result of ${id} (${ACTIONS[type].label})`]);
  const words = [...WORDS_OF[entity].map((word) => [word]), ...(TRIGGER_DATA[workflow.trigger] || []).map((word) => [`data.${word}`, word]), ...results.map(([word]) => [word, `result of ${word.slice(0, -5)}`])];
  const setConfig = (values) => onChange({ ...step, config: { ...step.config, ...values } });
  const actions = offeredSteps(entity, options).filter(({ key }) => ACTIONS[key]);
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3"><h2 className="text-sm font-bold text-white">{KINDS[step.kind]} {step.id}</h2><button type="button" onClick={() => onRemove(step.id)} className={`${DANGER} !px-2.5 !py-1.5`}><Trash2 className="h-3.5 w-3.5" /> Remove</button></div>
      {step.kind === 'ACTION' && <>
        <Field label="What it does"><select value={step.type || ''} onChange={(e) => onChange({ ...step, type: e.target.value, config: startConfig(e.target.value) })} className={FIELD}>
          {!actions.some(({ key }) => key === step.type) && <option value={step.type || ''}>{ACTIONS[step.type]?.label || 'Choose'} (does not fit here)</option>}
          {actions.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
        </select></Field>
        {ACTIONS[step.type] && <ActionFields type={step.type} config={step.config} onChange={(config) => onChange({ ...step, config })} entity={entity} words={words} options={options} names={names} />}
        {ACTIONS[step.type]?.output && <p className="text-[11px] leading-relaxed text-neutral-400">Later steps can use its result as {`{{${step.id}.text}}`}.</p>}
        {step.type === 'ask_ai' && <p className="text-[11px] leading-relaxed text-neutral-400">It uses the AI key and model of the person who switched this automation on. The AI can be wrong, so do not let it decide alone about something important.</p>}
      </>}
      {step.kind === 'BRANCH' && <Branch step={step} onChange={onChange} entity={entity} results={results} options={options} />}
      {step.kind === 'DELAY' && <div className="grid grid-cols-2 gap-3">
        <Field label="Wait"><input type="number" min={DELAY_UNITS[step.config.unit][1]} max={DELAY_UNITS[step.config.unit][2]} value={step.config.amount ?? ''} onChange={(e) => setConfig({ amount: e.target.value })} className={FIELD} /></Field>
        <Field label="Unit"><select value={step.config.unit} onChange={(e) => setConfig({ unit: e.target.value })} className={FIELD}>{Object.entries(DELAY_UNITS).map(([key, [label]]) => <option key={key} value={key}>{capital(label)}</option>)}</select></Field>
      </div>}
      {step.kind === 'APPROVAL' && <>
        <Field label="Who decides"><select value={step.config.approver} onChange={(e) => setConfig({ approver: e.target.value })} className={FIELD}>{Object.entries(APPROVERS).map(([key, label]) => <option key={key} value={key}>{capital(label)}</option>)}</select></Field>
        <Field label="What they should know" optional><textarea rows={3} maxLength={1000} value={step.config.text} onChange={(e) => setConfig({ text: e.target.value })} className={FIELD} /></Field>
        <p className="text-[11px] leading-relaxed text-neutral-400">It appears in the Approval Centre. The owner of this automation cannot decide about it.</p>
      </>}
      <Connections workflow={workflow} step={step} entity={entity} names={names} onConnect={onConnect} onDisconnect={onDisconnect} />
    </div>
  );
};
