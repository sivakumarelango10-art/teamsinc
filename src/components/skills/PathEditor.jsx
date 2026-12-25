import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Sparkles, Trash2 } from 'lucide-react';
import { knowledgeApi } from '../../api/knowledgeApi';
import { skillsApi } from '../../api/skillsApi';
import { LEVELS, STEP_KINDS } from '../../utils/skills';
import ConfirmModal from '../common/ConfirmModal';
import { describeError } from '../../utils/notices';
import { CheckField, FIELD, Field } from '../common/FormDialog';
import { ActionButton, Heading, PANEL, PRIMARY, QUIET } from '../workspace/ui';

const ICON = 'rounded-lg p-2 text-neutral-400 transition hover:bg-neutral-900 hover:text-white disabled:opacity-30';
let made = 0;
const newStep = (values = {}) => ({ key: `new-${made += 1}`, kind: 'LINK', title: '', description: '', url: '', articleId: '', isOptional: false, ...values, hours: values.hours ?? '' });

const StepFields = ({ step, number, articles, onChange, onMove, onRemove, isFirst, isLast }) => {
  const on = (field) => (event) => onChange({ [field]: event.target.value });
  return (
    <li className={`${PANEL} space-y-3 p-4`}>
      <div className="flex items-center justify-between gap-2">
        <Heading>Step {number}</Heading>
        <div className="flex">
          <button type="button" className={ICON} disabled={isFirst} onClick={() => onMove(-1)} aria-label={`Move step ${number} up`}><ArrowUp className="h-3.5 w-3.5" /></button>
          <button type="button" className={ICON} disabled={isLast} onClick={() => onMove(1)} aria-label={`Move step ${number} down`}><ArrowDown className="h-3.5 w-3.5" /></button>
          <button type="button" className={ICON} onClick={onRemove} aria-label={`Remove step ${number}`}><Trash2 className="h-3.5 w-3.5" /></button>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
        <Field label="What to do"><input required minLength={2} maxLength={200} value={step.title} onChange={on('title')} className={FIELD} /></Field>
        <Field label="Kind"><select value={step.kind} onChange={on('kind')} className={FIELD}>{Object.entries(STEP_KINDS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></Field>
      </div>
      <Field label="Details" optional><textarea rows={2} maxLength={2000} value={step.description} onChange={on('description')} className={FIELD} /></Field>
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_7rem]">
        {step.kind === 'ARTICLE'
          ? <Field label="Article"><select required value={step.articleId || ''} onChange={on('articleId')} className={FIELD}><option value="">Choose an article</option>{articles.map(({ id, title, spaceName }) => <option key={id} value={id}>{title} ({spaceName})</option>)}</select></Field>
          : <Field label="Address" optional><input type="url" pattern="https://.*" maxLength={1000} value={step.url || ''} onChange={on('url')} className={FIELD} placeholder="https://" /></Field>}
        <Field label="Hours" optional><input type="number" min={0.5} max={1000} step={0.5} value={step.hours} onChange={on('hours')} className={FIELD} /></Field>
      </div>
      <label className="flex cursor-pointer items-center gap-2 text-xs text-neutral-300"><input type="checkbox" checked={step.isOptional} onChange={(event) => onChange({ isOptional: event.target.checked })} className="h-4 w-4 accent-white" /> This step can be left out</label>
    </li>
  );
};

export const PathEditor = ({ path, skills, canShare, onSaved, onClose }) => {
  const [values, setValues] = useState({ title: '', objective: '', isShared: false, ...path, skillId: path?.skillId || '', level: path?.level || '' });
  const [steps, setSteps] = useState(() => (path?.steps.length ? path.steps.map((step) => newStep({ ...step, key: step.id })) : [newStep()]));
  const [articles, setArticles] = useState([]);
  const [wish, setWish] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const written = JSON.stringify([values, steps]);
  const [opened] = useState(written);
  useEffect(() => { knowledgeApi.getArticles().then(setArticles).catch((err) => setError(describeError(err, 'The articles could not be loaded.'))); }, []);
  const on = (field) => (event) => setValues((prev) => ({ ...prev, [field]: event.target.value }));
  const change = (index, more) => setSteps((prev) => prev.map((step, i) => (i === index ? { ...step, ...more } : step)));
  const move = (index, by) => setSteps((prev) => { const next = [...prev]; [next[index], next[index + by]] = [next[index + by], next[index]]; return next; });

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      onSaved(await skillsApi.savePath(path?.id, { ...values, steps }));
    } catch (err) {
      setError(describeError(err, 'The learning path could not be saved.'));
      setSaving(false);
    }
  };
  const suggest = async () => {
    const draft = await skillsApi.suggest({ goal: wish });
    setValues((prev) => ({ ...prev, title: draft.title, objective: draft.objective }));
    setSteps(draft.steps.map(newStep));
  };

  return (
    <form onSubmit={save} className="mx-auto max-w-3xl space-y-5">
      <h2 className="text-lg font-bold text-white">{path ? 'Change the learning path' : 'New learning path'}</h2>
      {!path && (
        <section className={`${PANEL} space-y-3 p-4`}>
          <Field label="Start with a draft of the AI" optional><textarea rows={2} maxLength={1000} value={wish} onChange={(event) => setWish(event.target.value)} className={FIELD} placeholder="A developer who knows Java wants to learn Spring Boot" /></Field>
          <div className="flex flex-wrap items-center gap-3"><ActionButton disabled={!wish.trim()} failure="The AI could not write a draft." onAction={suggest}><Sparkles className="h-3.5 w-3.5" /> Write a draft</ActionButton><p className="min-w-0 flex-1 basis-56 text-xs text-neutral-400">It replaces what is below. The AI does not write web addresses: look for good sources and add them.</p></div>
        </section>
      )}
      <Field label="Title"><input required minLength={2} maxLength={150} value={values.title} onChange={on('title')} className={FIELD} /></Field>
      <Field label="What can somebody do at the end?" optional><textarea rows={3} maxLength={2000} value={values.objective} onChange={on('objective')} className={FIELD} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Leads to the skill" optional><select value={values.skillId} onChange={on('skillId')} className={FIELD}><option value="">None</option>{skills.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>
        {values.skillId && <Field label="At the level" optional><select value={values.level} onChange={on('level')} className={FIELD}><option value="">Not said</option>{LEVELS.map(([level, name]) => <option key={level} value={level}>{name}</option>)}</select></Field>}
      </div>
      <ol className="space-y-3">{steps.map((step, index) => <StepFields key={step.key} step={step} number={index + 1} articles={articles} isFirst={index === 0} isLast={index === steps.length - 1} onChange={(more) => change(index, more)} onMove={(by) => move(index, by)} onRemove={() => setSteps((prev) => prev.filter((_, i) => i !== index))} />)}</ol>
      <button type="button" className={QUIET} disabled={steps.length >= 60} onClick={() => setSteps((prev) => [...prev, newStep()])}><Plus className="h-3.5 w-3.5" /> Step</button>
      {canShare ? <CheckField label="Offer it to everybody" hint="Otherwise only you, the people you give it to and Admins see it" checked={values.isShared} onChange={(isShared) => setValues((prev) => ({ ...prev, isShared }))} /> : <p className="text-xs text-neutral-400">Only you and Admins see this path. Managers can offer a path to everybody.</p>}
      {error && <p role="alert" className="text-xs font-medium text-red-300">{error}</p>}
      <div className="flex gap-2"><button type="submit" disabled={saving || !steps.length} className={PRIMARY}>{saving ? 'Saving' : 'Save the path'}</button><button type="button" className={QUIET} onClick={() => (written === opened ? onClose() : setIsLeaving(true))}>Cancel</button></div>
      <ConfirmModal isOpen={isLeaving} title="Leave without saving?" message="What you changed in this path is lost." confirmText="Leave" onConfirm={onClose} onCancel={() => setIsLeaving(false)} />
    </form>
  );
};
