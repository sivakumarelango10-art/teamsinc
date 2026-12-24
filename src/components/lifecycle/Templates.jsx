import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { knowledgeApi } from '../../api/knowledgeApi';
import { lifecycleApi } from '../../api/lifecycleApi';
import { DOERS, ITEM_KINDS, PERSONAL_KINDS } from '../../utils/lifecycle';
import { showError } from '../../utils/notices';
import ConfirmModal from '../common/ConfirmModal';
import { FIELD, Field, FormDialog } from '../common/FormDialog';
import { Loaded, Panel, QUIET } from '../workspace/ui';
import { count, DOER_LABELS, ITEM_LABELS } from './lifecycleText';

const ICON = 'rounded-lg p-2 text-neutral-400 transition hover:bg-neutral-900 hover:text-white disabled:opacity-30';
const NEW_STEP = { kind: 'STEP', title: '', detail: '', doer: 'MANAGER', days: 1 };

const StepFields = ({ item, index, isJoining, articles, onChange, onMove, onRemove, isLast }) => {
  const set = (values) => onChange({ ...item, ...values });
  const name = `Step ${index + 1}`;
  return (
    <fieldset className="space-y-3 rounded-xl border border-neutral-800 p-3">
      <legend className="sr-only">{name}</legend>
      <div className="flex items-center gap-1">
        <span className="flex-1 text-xs font-bold text-white">{name}</span>
        <button type="button" className={ICON} disabled={!index} onClick={() => onMove(-1)} aria-label={`Move step ${index + 1} up`}><ArrowUp className="h-3.5 w-3.5" /></button>
        <button type="button" className={ICON} disabled={isLast} onClick={() => onMove(1)} aria-label={`Move step ${index + 1} down`}><ArrowDown className="h-3.5 w-3.5" /></button>
        <button type="button" className={ICON} onClick={onRemove} aria-label={`Remove step ${index + 1}`}><Trash2 className="h-3.5 w-3.5" /></button>
      </div>
      {isJoining && <Field label="Kind"><select value={item.kind} onChange={(e) => set({ kind: e.target.value, ...(PERSONAL_KINDS.includes(e.target.value) && { doer: 'PERSON' }) })} className={FIELD}>{ITEM_KINDS.map((key) => <option key={key} value={key}>{ITEM_LABELS[key]}</option>)}</select></Field>}
      {item.kind === 'ARTICLE' && <Field label="Article"><select required value={item.articleId || ''} onChange={(e) => set({ articleId: e.target.value, title: item.title || `Read "${articles.find(({ id }) => id === e.target.value)?.title || ''}"`.slice(0, 200) })} className={FIELD}><option value="">Choose an article</option>{articles.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}</select></Field>}
      <Field label="What to do"><input required minLength={2} maxLength={200} value={item.title} onChange={(e) => set({ title: e.target.value })} className={FIELD} /></Field>
      <Field label="Details" optional><textarea rows={2} maxLength={2000} value={item.detail} onChange={(e) => set({ detail: e.target.value })} className={FIELD} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Who does it"><select value={item.doer} disabled={PERSONAL_KINDS.includes(item.kind)} onChange={(e) => set({ doer: e.target.value })} className={FIELD}>{DOERS.filter((key) => isJoining || key !== 'MENTOR').map((key) => <option key={key} value={key}>{DOER_LABELS[key]}</option>)}</select></Field>
        <Field label={isJoining ? 'Days after the first day' : 'Days before the last day'}><input type="number" min={0} max={180} required value={item.days} onChange={(e) => set({ days: e.target.value })} className={FIELD} /></Field>
      </div>
    </fieldset>
  );
};

const TemplateDialog = ({ template, kind, departments, onSaved, onClose }) => {
  const [values, setValues] = useState({ name: '', welcome: 'Welcome to {department}, {name}!', departmentId: departments[0]?.id || '', ...template });
  // Steps have no id of their own, so they get one for as long as the dialog is open.
  const [steps, setSteps] = useState(() => (template?.items || [NEW_STEP]).map((item) => ({ key: crypto.randomUUID(), item })));
  const [articles, setArticles] = useState([]);
  const isJoining = kind === 'ONBOARDING';
  useEffect(() => { if (isJoining) knowledgeApi.getArticles({ limit: 200 }).then(setArticles).catch((err) => showError(err, 'The articles could not be loaded.')); }, [isJoining]);
  const move = (index, by) => setSteps((prev) => { const next = [...prev]; [next[index], next[index + by]] = [next[index + by], next[index]]; return next; });
  const save = async () => onSaved(await lifecycleApi.saveTemplate(template?.id, { kind, departmentId: values.departmentId, name: values.name, welcome: values.welcome, items: steps.map(({ item }) => item) }));
  return (
    <FormDialog title={template ? `Change "${template.name}"` : `New checklist for ${isJoining ? 'joining' : 'leaving'}`} submitLabel="Save checklist" failure="The checklist could not be saved." onSubmit={save} onClose={onClose}>
      <p className="text-xs leading-relaxed text-neutral-400">It counts for people who start from now on. Lists that already run stay as they are.</p>
      <Field label="Name"><input data-autofocus required minLength={2} maxLength={120} value={values.name} onChange={(e) => setValues({ ...values, name: e.target.value })} className={FIELD} /></Field>
      {!template && <Field label="Department"><select required value={values.departmentId} onChange={(e) => setValues({ ...values, departmentId: e.target.value })} className={FIELD}>{departments.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>}
      {isJoining && <Field label="Welcome message" optional><textarea rows={3} maxLength={4000} value={values.welcome} onChange={(e) => setValues({ ...values, welcome: e.target.value })} className={FIELD} /></Field>}
      {isJoining && <p className="text-xs text-neutral-400">{'{name}'} and {'{department}'} are filled in.</p>}
      {steps.map(({ key, item }, index) => (
        <StepFields key={key} item={item} index={index} isLast={index === steps.length - 1} isJoining={isJoining} articles={articles} onMove={(by) => move(index, by)}
          onChange={(next) => setSteps((prev) => prev.map((step) => (step.key === key ? { key, item: next } : step)))} onRemove={() => setSteps((prev) => prev.filter((step) => step.key !== key))} />
      ))}
      {steps.length < 60 && <button type="button" className={QUIET} onClick={() => setSteps([...steps, { key: crypto.randomUUID(), item: NEW_STEP }])}><Plus className="h-3.5 w-3.5" /> Add a step</button>}
    </FormDialog>
  );
};

/** The checklists: one for everybody and one for each department that needs its own. */
export const Templates = ({ list, departments }) => {
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const templates = list.data || [];
  const remove = async () => { try { await lifecycleApi.deleteTemplate(deleting.id); await list.reload(); } catch (err) { showError(err, 'The checklist could not be deleted.'); } setDeleting(null); };
  return (
    <Loaded {...list} isEmpty={!templates.length}>
      <div className="space-y-5">
        {[['ONBOARDING', 'When somebody joins'], ['OFFBOARDING', 'When somebody leaves']].map(([kind, title]) => {
          const own = templates.filter((template) => template.kind === kind);
          const free = departments.filter(({ id }) => !own.some(({ department }) => department?.id === id));
          return (
            <Panel key={kind} title={title} actions={free.length > 0 && <button type="button" className={QUIET} onClick={() => setEditing({ kind, departments: free })}><Plus className="h-3.5 w-3.5" /> For a department</button>}>
              <ul className="divide-y divide-neutral-800">{own.map((template) => (
                <li key={template.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3.5 text-xs">
                  <div className="min-w-0 flex-1 basis-48"><p className="break-words text-sm font-semibold text-white">{template.name}</p><p className="mt-0.5 text-neutral-400">{template.department?.name || 'Every department without its own list'}, {count(template.items.length, ['step', 'steps'])}</p></div>
                  <button type="button" className={QUIET} onClick={() => setEditing({ kind, template, departments: [] })}>Change</button>
                  {template.department && <button type="button" className={ICON} onClick={() => setDeleting(template)} aria-label={`Delete ${template.name}`}><Trash2 className="h-4 w-4" /></button>}
                </li>
              ))}</ul>
            </Panel>
          );
        })}
      </div>
      {editing && <TemplateDialog {...editing} onSaved={list.reload} onClose={() => setEditing(null)} />}
      <ConfirmModal isOpen={Boolean(deleting)} title="Delete this checklist?" message={`${deleting?.department?.name} then uses the list for everybody. Lists that already run stay.`} confirmText="Delete" cancelText="Keep it" onConfirm={remove} onCancel={() => setDeleting(null)} />
    </Loaded>
  );
};
