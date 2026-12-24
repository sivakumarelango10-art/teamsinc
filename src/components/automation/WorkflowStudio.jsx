import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, FlaskConical, Plus, SlidersHorizontal, Undo2 } from 'lucide-react';
import { automationApi } from '../../api/automationApi';
import { showError, showNotice } from '../../utils/notices';
import { EMPTY_WORKFLOW, entityOf } from '../../utils/workflowCatalog';
import { addStep, asSteps, connect, disconnect, removeStep, waysOf } from '../../utils/workflowGraph';
import { checkWorkflow, describeWorkflow } from '../../utils/workflowRules';
import ConfirmModal from '../common/ConfirmModal';
import { FIELD, Field } from '../common/FormDialog';
import { ActionButton, Chip, Heading, PRIMARY, QUIET, RecordDialog } from '../workspace/ui';
import { SCOPE_LABELS, STATUS_LABELS, STATUS_TONES } from './automationText';
import { StartFields, startOf } from './StartFields';
import { StepLibrary } from './StepLibrary';
import { newStep, StepPanel } from './StepPanel';
import StudioCanvas from './StudioCanvas';

/** Moves the automation to another kind of record. What only the old kind has is taken out. */
const changeTrigger = (workflow, trigger) => {
  const next = { ...workflow, trigger, triggerConfig: startOf(trigger) };
  if (entityOf(trigger) === entityOf(workflow.trigger)) return next;
  const keep = (value) => (typeof value === 'string' && value.startsWith('ref:') ? '' : value);
  return { ...next, steps: workflow.steps.map((step) => {
    if (step.kind === 'BRANCH') return { ...step, ways: step.ways.map((way) => ({ ...way, conditions: { match: 'ALL', groups: [] } })) };
    return { ...step, config: Object.fromEntries(Object.entries(step.config).map(([key, value]) => [key, Array.isArray(value) ? value.map(keep).filter(Boolean) : keep(value)])) };
  }) };
};
/** A template or a draft may be a list; the canvas needs steps with places. */
const opened = (initial, options) => {
  const all = { ...EMPTY_WORKFLOW, scope: options.scopes.includes('WORKSPACE') ? 'WORKSPACE' : 'PERSONAL', triggerConfig: startOf(EMPTY_WORKFLOW.trigger), ...initial };
  const { key: _key, conditions: _conditions, actions: _actions, otherwise: _otherwise, needsApproval: _needsApproval, isPersonal, ...rest } = all;
  const steps = asSteps(Array.isArray(initial.steps) || !initial.actions ? all : { ...all, steps: undefined });
  return { ...rest, ...(isPersonal && { scope: 'PERSONAL' }), start: steps.start, steps: steps.steps };
};

/** What was changed, so it can be taken back. Changes with the same `group` count as one, such as typing a word or moving a step. */
function useChanges(initial) {
  const [{ now, past }, setState] = useState(() => ({ now: initial, past: [], group: '' }));
  const change = useCallback((next, group = '') => setState((prev) => {
    const value = typeof next === 'function' ? next(prev.now) : { ...prev.now, ...next };
    return value === prev.now ? prev : { now: value, past: group && group === prev.group ? prev.past : [...prev.past.slice(-49), prev.now], group };
  }), []);
  const undo = () => setState((prev) => (prev.past.length ? { now: prev.past.at(-1), past: prev.past.slice(0, -1), group: '' } : prev));
  const reset = (value) => setState({ now: value, past: [], group: '' });
  return { now, canUndo: past.length > 0, change, undo, reset };
}

const Trial = ({ workflow, trial, onTry, isReady }) => {
  const [sample, setSample] = useState('{\n  "order": { "id": 1, "total": 250 }\n}');
  const run = () => {
    if (workflow.trigger !== 'WEBHOOK') return onTry(workflow);
    let data;
    try { data = JSON.parse(sample); } catch { throw new Error('The example is not valid JSON.'); }
    return onTry({ ...workflow, sample: data });
  };
  return (
    <section className="space-y-3 border-t border-neutral-800 pt-4">
      <Heading>Test</Heading>
      <p className="text-neutral-400">{workflow.trigger === 'WEBHOOK' ? 'Shows what would happen with this example. Nothing is changed or sent.' : 'Shows what would happen with the newest record. Nothing is changed or sent.'}</p>
      {workflow.trigger === 'WEBHOOK' && <Field label="Example of what is sent (JSON)"><textarea rows={4} value={sample} onChange={(e) => setSample(e.target.value)} className={`${FIELD} font-mono !text-xs`} /></Field>}
      <ActionButton disabled={!isReady} failure="The test did not work." onAction={run}><FlaskConical className="h-4 w-4" /> Test</ActionButton>
      <div role="status" className="space-y-3 text-neutral-300">
        {trial?.problems.map((problem) => <p key={problem} className="text-amber-300">{problem}</p>)}
        {trial && !trial.problems.length && !trial.subject && <p>There is no record of this kind that you can see yet, so there is nothing to test with.</p>}
        {trial?.subject && <>
          <p>With <span className="font-semibold text-white">{trial.subject}</span>{trial.passed ? ', this would happen:' : ', no action would run.'}</p>
          <ol className="space-y-2">{trial.steps.map(({ id, title, text }) => <li key={id} className="rounded-xl border border-neutral-800 p-3"><p className="font-semibold text-white">{id}: {title}</p>{text && <p className="mt-1 whitespace-pre-line break-words">{text}</p>}</li>)}</ol>
        </>}
      </div>
    </section>
  );
};

const General = ({ workflow, change, options, names, problems, trial, onTry }) => {
  const setting = (key) => (e) => change({ settings: { ...workflow.settings, [key]: e.target.value } }, `setting:${key}`);
  const canMove = !workflow.version && options.scopes.length > 1;
  return (
    <div className="space-y-4 text-xs leading-relaxed">
      <Field label="Name"><input value={workflow.name} maxLength={120} onChange={(e) => change({ name: e.target.value }, 'name')} className={FIELD} /></Field>
      <Field label="What it is for" optional><textarea rows={2} value={workflow.description} maxLength={1000} onChange={(e) => change({ description: e.target.value }, 'description')} className={FIELD} /></Field>
      {canMove ? <Field label="For whom"><select value={workflow.scope} onChange={(e) => change({ scope: e.target.value, departmentId: e.target.value === 'DEPARTMENT' ? options.managed[0] || '' : '' })} className={FIELD}>{options.scopes.map((scope) => <option key={scope} value={scope}>{SCOPE_LABELS[scope]}</option>)}</select></Field> : <p className="text-neutral-400">{SCOPE_LABELS[workflow.scope]}{workflow.department && `: ${workflow.department}`}</p>}
      {canMove && workflow.scope === 'DEPARTMENT' && <Field label="Department"><select value={workflow.departmentId || ''} onChange={(e) => change({ departmentId: e.target.value })} className={FIELD}><option value="">Choose</option>{options.departments.filter(({ id }) => options.managed.includes(id)).map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>}
      <section className="space-y-2 border-t border-neutral-800 pt-4">
        <Heading>In words</Heading>
        <p className="whitespace-pre-line break-words text-neutral-200">{describeWorkflow(workflow, names)}</p>
        {problems.length > 0 && <div><p className="font-semibold text-amber-300">Still missing</p><ul className="mt-1 list-disc space-y-1 pl-4 text-neutral-300">{problems.map((problem) => <li key={problem}>{problem}</li>)}</ul></div>}
        <p className="text-neutral-400">It runs with the rights of the person who publishes it: it can only see and change what they can.</p>
      </section>
      <Trial workflow={workflow} trial={trial} onTry={onTry} isReady={!problems.length} />
      <section className="space-y-3 border-t border-neutral-800 pt-4">
        <Heading>Limits and messages</Heading>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Runs in an hour"><input type="number" min={1} max={options.hourlyLimit} value={workflow.settings.hourlyLimit ?? ''} onChange={setting('hourlyLimit')} className={FIELD} /></Field>
          <Field label="Tries after a failure"><input type="number" min={0} max={5} value={workflow.settings.maxRetries ?? ''} onChange={setting('maxRetries')} className={FIELD} /></Field>
        </div>
        <Field label="Tell the owner"><select value={workflow.settings.tells} onChange={setting('tells')} className={FIELD}><option value="FAILURE">when it fails</option><option value="ALWAYS">after every run</option><option value="NEVER">never</option></select></Field>
      </section>
    </div>
  );
};

/** `initial` is a saved automation, a template, a draft that the AI wrote, or nothing. */
export const WorkflowStudio = ({ initial, options, onSaved, onClose }) => {
  const { now: workflow, canUndo, change, undo, reset } = useChanges(useMemo(() => opened(initial, options), [initial, options]));
  const [selected, setSelected] = useState(initial.id || initial.name ? null : 'start');
  const [trial, setTrial] = useState(null);
  const [isAdding, setIsAdding] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  // What the server has. A new automation counts as changed as soon as somebody touched it.
  const [saved, setSaved] = useState(workflow);
  const names = useMemo(() => Object.fromEntries([...options.people, ...options.departments, ...options.projects, ...options.groups, ...options.goalResults].map(({ id, name }) => [id, name])), [options]);
  const entity = entityOf(workflow.trigger);
  const { problems, stepProblems } = useMemo(() => checkWorkflow(workflow), [workflow]);
  const step = workflow.steps.find(({ id }) => id === selected);
  const isChanged = workflow !== saved;
  const canSave = workflow.name.trim().length >= 3;
  const edit = (next, group) => { setTrial(null); change(next, group); };

  const save = async () => {
    const result = await automationApi.save(workflow.id, workflow);
    const next = opened(result, options);
    setSaved(next);
    reset(next);
    onSaved(next.id);
    return next;
  };
  const publish = async () => {
    // From here on it is saved, so a failure while switching on must not create it twice.
    const { id, name } = isChanged || !workflow.id ? await save() : workflow;
    await automationApi.setStatus(id, 'ACTIVE');
    showNotice(`"${name}" is on.`);
    onClose(id);
  };

  // Whoever leaves by the menu keeps the draft. It cannot start anything, so saving it is harmless.
  const unsaved = useRef(null);
  unsaved.current = isChanged && canSave && !isLeaving ? workflow : null;
  useEffect(() => {
    const warn = (event) => { if (unsaved.current) event.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      const draft = unsaved.current;
      if (draft) automationApi.save(draft.id, draft).then(() => showNotice(`The draft of "${draft.name}" was saved.`)).catch((err) => showError(err, 'The draft of the automation could not be saved.'));
    };
  }, []);
  const leave = () => (isChanged ? setIsLeaving(true) : onClose(workflow.id));

  /** After the open step, on its first way without a next step. Without an open step, after the start or loose. */
  const add = (key, place = null) => {
    const from = selected === 'start' || !workflow.steps.length ? { kind: 'START', id: 'start' } : step;
    const free = from && (from.id === 'start' ? 'start' : waysOf(from).find((way) => way !== 'failed' && !from.next[way]?.length) || waysOf(from)[0]);
    const { workflow: next, id } = addStep(workflow, newStep(key), from && !place ? { from: from.id, way: free } : null, place);
    edit(next);
    setSelected(id);
    setIsAdding(false);
  };
  const actions = {
    onConnect: (edge) => edit((prev) => connect(prev, edge)), onDisconnect: (edge) => edit((prev) => disconnect(prev, edge)),
    onRemove: (id) => { edit((prev) => removeStep(prev, id)); setSelected(null); }
  };
  const library = <StepLibrary entity={entity} options={options} onAdd={add} hint={step ? `A click adds a step after ${step.id}. You can also drag one onto the canvas.` : 'A click adds a step after the open one. You can also drag one onto the canvas.'} />;

  return (
    <div className="flex flex-col gap-3 pb-16 lg:h-[calc(100dvh-7.5rem)] lg:min-h-[34rem] lg:pb-0">
      <header className="flex shrink-0 flex-wrap items-center gap-2">
        <button type="button" onClick={leave} className={QUIET}><ArrowLeft className="h-4 w-4" /> Back</button>
        <h1 className="min-w-0 max-w-full truncate px-1 text-lg font-extrabold tracking-tight text-white">{workflow.name || 'New automation'}</h1>
        {workflow.id && <Chip tone={STATUS_TONES[workflow.status]}>{STATUS_LABELS[workflow.status]}</Chip>}
        {(isChanged || workflow.hasChanges) && <Chip tone="info">{isChanged ? 'Not saved' : 'Not published'}</Chip>}
        <div className="flex w-full flex-wrap gap-2 sm:ml-auto sm:w-auto">
          <button type="button" onClick={undo} disabled={!canUndo} className={QUIET}><Undo2 className="h-4 w-4" /> Undo</button>
          <button type="button" onClick={() => setIsAdding(true)} className={`${QUIET} lg:hidden`}><Plus className="h-4 w-4" /> Add a step</button>
          <button type="button" onClick={() => setSelected(null)} aria-pressed={!selected} className={QUIET}><SlidersHorizontal className="h-4 w-4" /> Overview</button>
          <ActionButton disabled={!canSave || (!isChanged && Boolean(workflow.id))} failure="The draft could not be saved." done="The draft is saved." onAction={async () => { await save(); }}>Save draft</ActionButton>
          <ActionButton className={PRIMARY} disabled={problems.length > 0 || (workflow.status === 'ACTIVE' && !isChanged && !workflow.hasChanges)} failure="The automation could not be published." onAction={publish}>{workflow.status === 'ACTIVE' ? 'Publish the changes' : 'Publish and switch on'}</ActionButton>
        </div>
      </header>
      {initial.notice && <p role="status" className="shrink-0 rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-2.5 text-xs text-sky-300">{initial.notice}</p>}
      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[14.5rem_minmax(0,1fr)_21rem]">
        <aside aria-label="Steps to add" className="hidden min-h-0 rounded-2xl border border-neutral-800 bg-neutral-950 p-3 lg:block">{library}</aside>
        <div className="h-[52vh] min-h-72 overflow-hidden rounded-2xl border border-neutral-800 bg-black lg:h-auto">
          <StudioCanvas workflow={workflow} names={names} selected={selected} onSelect={setSelected} problems={stepProblems} states={trial?.steps && Object.fromEntries(trial.steps.map(({ id, way }) => [id, { state: 'TRIED', way }]))} onMove={(places) => change((prev) => ({ ...prev, steps: prev.steps.map((one) => (places[one.id] ? { ...one, ...places[one.id] } : one)) }), 'move')} onDrop={add} onConnect={actions.onConnect} onDelete={(steps, edges) => { edit((prev) => steps.reduce(removeStep, edges.filter(({ from, to }) => !steps.includes(from) && !steps.includes(to)).reduce(disconnect, prev))); if (steps.length) setSelected(null); }} />
        </div>
        <aside aria-label="Settings" className="min-h-0 rounded-2xl border border-neutral-800 bg-neutral-950 p-4 lg:overflow-y-auto">
          {selected === 'start' || step ? (
            <StepPanel key={selected} workflow={workflow} step={step} entity={entity} options={options} names={names} onChange={(next) => edit((prev) => ({ ...prev, steps: prev.steps.map((one) => (one.id === next.id ? next : one)) }), `step:${next.id}`)} {...actions}>
              <h2 className="text-sm font-bold text-white">Start</h2>
              <StartFields workflow={workflow} options={options} onTrigger={(trigger) => edit((prev) => changeTrigger(prev, trigger))} onConfig={(triggerConfig) => edit({ triggerConfig }, 'start')} onRenew={async () => (await automationApi.renewHook(workflow.id)).path} />
            </StepPanel>
          ) : <General workflow={workflow} change={edit} options={options} names={names} problems={problems} trial={trial} onTry={async (values) => setTrial(await automationApi.tryOut(values))} />}
        </aside>
      </div>
      {isAdding && <RecordDialog title="Add a step" onClose={() => setIsAdding(false)}><div className="h-[60vh]">{library}</div></RecordDialog>}
      <ConfirmModal isOpen={isLeaving} title="Leave without saving?" message="The last changes of this automation are not saved." confirmText="Leave" cancelText="Stay" onConfirm={() => onClose(workflow.id)} onCancel={() => setIsLeaving(false)} />
    </div>
  );
};
