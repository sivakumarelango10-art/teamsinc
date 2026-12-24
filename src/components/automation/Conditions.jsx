import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { COMMON_FIELDS, FIELDS, OPERATORS } from '../../utils/workflowCatalog';
import { fieldOf } from '../../utils/workflowRules';
import { QUIET, SELECT } from '../workspace/ui';

const emptyValue = (type, operator) => (operator === 'in' ? [] : type === 'flag' ? true : '');
/** `data.` is where the name of a field begins that another service sends. */
const typeOf = (entity, field) => (field.startsWith('data.') ? [field, 'value'] : fieldOf(entity, field) || [field, 'text']);
const newRule = (entity, field = entity === 'HOOK' ? 'data.' : Object.keys(FIELDS[entity])[0] || 'weekday') => { const [, type] = typeOf(entity, field); const [operator] = Object.keys(OPERATORS[type]); return { field, operator, value: emptyValue(type, operator) }; };

/** The value side of a condition. It only offers what the field can have. */
const Value = ({ rule: { field, operator, value }, entity, options, onChange }) => {
  const [label, type, choices] = typeOf(entity, field);
  if (operator === 'empty') return null;
  const name = `Value of "${label}"`;
  const list = choices || { person: [{ id: 'me', name: 'Me' }, ...options.people], department: options.departments, project: options.projects }[type]?.map(({ id, name: text }) => [id, text]);
  if (operator === 'in') {
    return <div role="group" aria-label={name} className="order-last flex max-h-36 basis-full flex-wrap gap-1.5 overflow-y-auto">{list.map(([key, text]) => { const isOn = value.includes(key); return <button key={key} type="button" aria-pressed={isOn} onClick={() => onChange(isOn ? value.filter((one) => one !== key) : [...value, key])} className={`rounded-full border px-3 py-1 text-xs font-medium transition ${isOn ? 'border-white bg-white text-black' : 'border-neutral-700 text-neutral-300 hover:border-neutral-500'}`}>{text}</button>; })}</div>;
  }
  if (type === 'flag') return <select aria-label={name} value={String(value)} onChange={(e) => onChange(e.target.value === 'true')} className={SELECT}><option value="true">yes</option><option value="false">no</option></select>;
  if (list) return <select aria-label={name} value={value ?? ''} onChange={(e) => onChange(e.target.value)} className={`${SELECT} flex-1 basis-40`}><option value="">Choose</option>{list.map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select>;
  return <input aria-label={name} type={type === 'number' ? 'number' : 'text'} step="any" maxLength={200} value={value ?? ''} onChange={(e) => onChange(e.target.value)} className={`${SELECT} flex-1 basis-32`} />;
};
const Match = ({ value, onChange, label }) => <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={`${SELECT} !py-1.5 font-semibold`}><option value="ALL">all of these</option><option value="ANY">at least one of these</option></select>;

/** Groups of conditions, each joined with "and" or "or". */
export const Conditions = ({ conditions: { match, groups }, onChange, entity, results = [], options }) => {
  const fields = [...Object.entries(FIELDS[entity]).map(([key, [label]]) => [key, label]), ...(entity === 'HOOK' ? [['data.', 'A field that was sent']] : []), ...results, ...Object.entries(COMMON_FIELDS).map(([key, [label]]) => [key, label])];
  const setGroups = (next) => onChange({ match, groups: next });
  const setGroup = (index, group) => setGroups(group.rules.length ? groups.map((one, i) => (i === index ? group : one)) : groups.filter((_, i) => i !== index));
  return (
    <div className="space-y-3">
      {!groups.length && <p className="text-xs text-neutral-400">No condition yet.</p>}
      {groups.length > 1 && <p className="flex flex-wrap items-center gap-2 text-xs text-neutral-300">This fits when <Match label="How the groups are joined" value={match} onChange={(next) => onChange({ match: next, groups })} /> groups fit.</p>}
      {groups.map((group, index) => (
        <fieldset key={index} className="space-y-2.5 rounded-xl border border-neutral-800 p-3">
          <legend className="sr-only">Group {index + 1}</legend>
          {group.rules.length > 1 && <p className="flex flex-wrap items-center gap-2 text-xs text-neutral-300"><Match label={`How the conditions of group ${index + 1} are joined`} value={group.match} onChange={(next) => setGroup(index, { ...group, match: next })} /></p>}
          {group.rules.map((rule, at) => {
            const [, type] = typeOf(entity, rule.field);
            const isSent = rule.field.startsWith('data.');
            const setRule = (next) => setGroup(index, { ...group, rules: group.rules.map((one, i) => (i === at ? next : one)) });
            return (
              <div key={at} className="flex flex-wrap items-center gap-2">
                <select aria-label="What to check" value={isSent ? 'data.' : rule.field} onChange={(e) => setRule(newRule(entity, e.target.value))} className={`${SELECT} flex-1 basis-44`}>{!isSent && !fields.some(([key]) => key === rule.field) && <option value={rule.field}>Not known at this point</option>}{fields.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
                {isSent && <input aria-label="Name of the field, for example order.total" placeholder="order.total" maxLength={200} value={rule.field.slice(5)} onChange={(e) => setRule({ ...rule, field: `data.${e.target.value.trim()}` })} className={`${SELECT} flex-1 basis-32`} />}
                <select aria-label="How to compare" value={rule.operator} onChange={(e) => setRule({ ...rule, operator: e.target.value, value: e.target.value === 'in' || rule.operator === 'in' || rule.operator === 'empty' ? emptyValue(type, e.target.value) : rule.value })} className={SELECT}>{Object.entries(OPERATORS[type]).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
                <Value rule={rule} entity={entity} options={options} onChange={(value) => setRule({ ...rule, value })} />
                <button type="button" aria-label="Remove this condition" onClick={() => setGroup(index, { ...group, rules: group.rules.filter((_, i) => i !== at) })} className="rounded-lg p-2 text-neutral-400 transition hover:bg-neutral-900 hover:text-white"><Trash2 className="h-4 w-4" /></button>
              </div>
            );
          })}
          {group.rules.length < 10 && <button type="button" onClick={() => setGroup(index, { ...group, rules: [...group.rules, newRule(entity)] })} className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold text-neutral-300 transition hover:bg-neutral-900 hover:text-white"><Plus className="h-3.5 w-3.5" /> Condition in this group</button>}
        </fieldset>
      ))}
      {groups.length < 5 && <button type="button" onClick={() => setGroups([...groups, { match: 'ALL', rules: [newRule(entity)] }])} className={QUIET}><Plus className="h-4 w-4" /> {groups.length ? 'Add a group' : 'Add a condition'}</button>}
    </div>
  );
};
