import React, { useRef } from 'react';
import { X } from 'lucide-react';
import { ACTIONS, PEOPLE_OF } from '../../utils/workflowCatalog';
import { describePerson, ROLE_REFS } from '../../utils/workflowRules';
import { FIELD, Field } from '../common/FormDialog';

const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const WORD_LABELS = { openTasks: 'open tasks', overdueTasks: 'overdue tasks', openActions: 'open action items' };
const LISTS = { group: 'groups', department: 'departments', project: 'projects', goalResult: 'goalResults', mcpTool: 'mcpTools' };
const HINTS = { emails: 'name@example.com, name@example.com', repo: 'owner/name' };

const RecordOptions = ({ list, value }) => <>
  {value && !list.some(({ id }) => id === value) && <option value={value}>Not there any more</option>}
  {list.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
</>;
const PeopleOptions = ({ entity, people, withRoles }) => <>
  <option value="me">Me</option>
  {Object.keys(PEOPLE_OF[entity] || {}).length > 0 && <optgroup label="From the record">{Object.entries(PEOPLE_OF[entity]).map(([key, label]) => <option key={key} value={`ref:${key}`}>{capital(label)}</option>)}</optgroup>}
  {withRoles && <optgroup label="Roles">{Object.entries(ROLE_REFS).map(([key, label]) => <option key={key} value={key}>{capital(label)}</option>)}</optgroup>}
  <optgroup label="People">{people.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</optgroup>
</>;

/** Several people: chosen ones as chips, more from one list. */
const PeopleField = ({ label, optional, value, onChange, entity, options, names }) => (
  <fieldset className="space-y-1.5">
    <legend className="text-xs font-semibold text-neutral-300">{label}{optional && <span className="font-normal text-neutral-500"> (optional)</span>}</legend>
    {value.length > 0 && <ul className="flex flex-wrap gap-1.5">
      {value.map((one) => <li key={one} className="inline-flex max-w-full items-center gap-1 rounded-full border border-neutral-700 bg-neutral-900 py-1 pl-3 pr-1.5 text-xs text-neutral-100"><span className="truncate">{capital(describePerson(one, entity, names))}</span><button type="button" onClick={() => onChange(value.filter((other) => other !== one))} aria-label={`Remove ${describePerson(one, entity, names)}`} className="rounded-full p-0.5 text-neutral-400 hover:text-white"><X className="h-3.5 w-3.5" /></button></li>)}
    </ul>}
    <select value="" onChange={(e) => onChange([...new Set([...value, e.target.value])])} aria-label={`Add to "${label}"`} className={FIELD}>
      <option value="">{value.length ? 'Add somebody else' : 'Choose'}</option>
      <PeopleOptions entity={entity} people={options.people} withRoles />
    </select>
  </fieldset>
);

/** A text in which words of the record and results of earlier steps can be used: [word, label]. A click puts one where the cursor is. */
const TextWithWords = ({ label, optional, value, onChange, words, isLine }) => {
  const ref = useRef(null);
  const insert = (word) => {
    const { selectionStart: from, selectionEnd: to } = ref.current;
    onChange(`${value.slice(0, from)}{{${word}}}${value.slice(to)}`);
    const at = from + word.length + 4;
    requestAnimationFrame(() => { ref.current?.focus(); ref.current?.setSelectionRange(at, at); });
  };
  const Input = isLine ? 'input' : 'textarea';
  return (
    <div className="space-y-1.5">
      <Field label={label} optional={optional}><Input ref={ref} {...(isLine ? { type: 'text', maxLength: 200 } : { rows: 3, maxLength: 2000 })} value={value} onChange={(e) => onChange(e.target.value)} className={FIELD} /></Field>
      {words.length > 0 && <div className="flex flex-wrap items-center gap-1 text-[11px] text-neutral-400" role="group" aria-label={`Words for "${label}"`}><span className="mr-1">Insert:</span>{words.map(([word, name]) => <button key={word} type="button" onClick={() => insert(word)} className="rounded-md border border-neutral-800 px-1.5 py-0.5 text-neutral-200 transition hover:border-neutral-600 hover:bg-neutral-900">{WORD_LABELS[word] || name || word}</button>)}</div>}
    </div>
  );
};

export const startConfig = (type) => Object.fromEntries(Object.entries(ACTIONS[type].fields).map(([key, [, kind, { start } = {}]]) => [key, start ?? (['people', 'list'].includes(kind) ? [] : '')]));

export const ActionFields = ({ type, config, onChange, entity, words, options, names }) => Object.entries(ACTIONS[type].fields).map(([key, [label, kind, { isRequired, min, max, choices } = {}]]) => {
  const value = config[key] ?? (['people', 'list'].includes(kind) ? [] : '');
  const set = (next) => onChange({ ...config, [key]: next });
  const shared = { label, optional: !isRequired };
  if (kind === 'people') return <PeopleField key={key} {...shared} value={value} onChange={set} entity={entity} options={options} names={names} />;
  if (kind === 'line' || kind === 'words') return <TextWithWords key={key} {...shared} value={value} onChange={set} words={words} isLine={kind === 'line'} />;
  const input = { value, onChange: (e) => set(e.target.value), className: FIELD };
  return (
    <Field key={key} {...shared}>
      {kind === 'list' ? <textarea {...input} rows={4} value={value.join('\n')} onChange={(e) => set(e.target.value.split('\n'))} />
        : kind === 'number' ? <input type="number" min={min} max={max} {...input} />
          : HINTS[kind] ? <input type="text" placeholder={HINTS[kind]} {...input} />
          : kind === 'time' ? <input type="time" {...input} />
            : kind === 'link' ? <input type="url" placeholder="https://" {...input} />
              : <select {...input}><option value="">{isRequired ? 'Choose' : 'Not chosen'}</option>
                {kind === 'choice' ? choices.map(([one, name]) => <option key={one} value={one}>{name}</option>) : kind === 'person' ? <PeopleOptions entity={entity} people={options.people} /> : <RecordOptions list={options[LISTS[kind]]} value={value} />}
              </select>}
    </Field>
  );
});
