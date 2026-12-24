import React, { useState } from 'react';
import { ACTION_GROUPS, ACTIONS } from '../../utils/workflowCatalog';
import { SearchField } from '../workspace/ui';
import { STEP_DRAG } from './StudioCanvas';
import { iconOf } from './stepIcons';

const FLOW = [['BRANCH', 'Condition', 'if yes no filter branch switch'], ['DELAY', 'Wait', 'delay pause later'], ['APPROVAL', 'Ask for approval', 'decision permission']];
/** What can be added here, in groups: { key, label, group }. Actions that do not fit the start or the person are left out. */
export const offeredSteps = (entity, options) => [
  ...FLOW.map(([key, label, words]) => ({ key, label, words, group: 'Ways and time' })),
  ...Object.entries(ACTION_GROUPS).flatMap(([group, types]) => types.filter((type) => { const { entity: only, roles, integration } = ACTIONS[type]; return (!only || only === entity) && (!roles || roles.includes(options.role)) && (integration !== 'email' || options.canSendMail); }).map((key) => ({ key, label: ACTIONS[key].label, group })))
];

/** Steps to drag onto the canvas. A click adds one after the open step, so nothing needs a mouse. */
export const StepLibrary = ({ entity, options, onAdd, hint }) => {
  const [search, setSearch] = useState('');
  const found = offeredSteps(entity, options).filter(({ label, group, words = '' }) => `${label} ${group} ${words}`.toLowerCase().includes(search.trim().toLowerCase()));
  const groups = [...new Set(found.map(({ group }) => group))];
  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex shrink-0"><SearchField label="Search steps" value={search} onChange={setSearch} /></div>
      <p className="shrink-0 text-[11px] leading-relaxed text-neutral-400">{hint}</p>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
        {groups.map((group) => (
          <section key={group} aria-label={group}>
            <h3 className="mb-1.5 text-[11px] font-semibold text-neutral-400">{group}</h3>
            <ul className="space-y-1">{found.filter((one) => one.group === group).map(({ key, label }) => {
              const Icon = iconOf({ kind: key, type: key });
              return <li key={key}><button type="button" draggable onDragStart={(e) => { e.dataTransfer.setData(STEP_DRAG, key); e.dataTransfer.effectAllowed = 'copy'; }} onClick={() => onAdd(key)} className="flex w-full items-center gap-2.5 rounded-xl border border-neutral-800 bg-neutral-950 px-3 py-2 text-left text-xs font-medium text-neutral-100 transition hover:border-neutral-600 hover:bg-neutral-900"><Icon className="h-4 w-4 shrink-0 text-neutral-400" aria-hidden="true" /> {label}</button></li>;
            })}</ul>
          </section>
        ))}
        {!found.length && <p className="text-xs text-neutral-400">No step has this name.</p>}
      </div>
    </div>
  );
};
