import React, { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, Target } from 'lucide-react';
import { goalsApi } from '../../api/goalsApi';
import { GoalDetails } from '../../components/goals/GoalDetails';
import { GoalDialog } from '../../components/goals/GoalForms';
import { goalTree, LEVEL_LABELS, stateChip } from '../../components/goals/goalText';
import { Bar, Chip, Figures, Loaded, Nothing, Page, Panel, Person, PRIMARY, SearchField, Select, showDay, Tabs } from '../../components/workspace/ui';
import { useAuth } from '../../hooks/useAuth';
import { useLoaded } from '../../hooks/useLoaded';
import { addDays } from '../../utils/calendarDays';

const VIEWS = [['open', 'Open goals'], ['mine', 'My goals'], ['progress', 'Departments and people'], ['closed', 'Past goals']];

const GoalList = ({ goals, onOpen }) => (
  <ul className="divide-y divide-neutral-800">
    {goalTree(goals).map(({ goal, depth }) => (
      <li key={goal.id} className="relative px-4 py-3.5 transition hover:bg-neutral-900/60">
        <div className={`flex flex-wrap items-center gap-x-4 gap-y-2 text-xs ${depth ? 'border-l border-neutral-700 pl-4' : ''}`} style={{ marginLeft: `${Math.min(depth, 3) * 1.25}rem` }}>
          <div className="min-w-0 flex-1 basis-56">
            <button type="button" onClick={() => onOpen(goal.id)} className="text-left text-sm font-semibold text-white after:absolute after:inset-0 hover:underline">{goal.title}</button>
            <p className="mt-0.5 text-neutral-400">{LEVEL_LABELS[goal.level]}{goal.department && `, ${goal.department.name}`}{goal.project && `, ${goal.project.name}`}, by {showDay(goal.targetOn)}</p>
          </div>
          <span className="relative"><Person person={goal.owner} fallback="No owner" /></span>
          <Chip tone={stateChip(goal).tone}>{stateChip(goal).label}</Chip>
          <div className="flex w-32 items-center gap-2"><div className="flex-1"><Bar value={goal.progress} label={`Progress of ${goal.title}`} /></div><span className="w-9 text-right font-semibold tabular-nums text-white">{goal.progress}%</span></div>
        </div>
      </li>
    ))}
  </ul>
);

const Groups = ({ title, groups, empty }) => (
  <Panel title={title}>
    {groups.length ? <ul className="divide-y divide-neutral-800">{groups.map(({ id, name, count, progress, atRisk }) => (
      <li key={id} className="space-y-2 px-4 py-3 text-xs"><p className="flex flex-wrap justify-between gap-2"><span className="font-semibold text-white">{name}</span><span className="text-neutral-400">{count} open{atRisk > 0 && `, ${atRisk} need attention`}, <span className="font-semibold tabular-nums text-white">{progress}%</span></span></p><Bar value={progress} label={`Average progress of ${name}`} /></li>
    ))}</ul> : <p className="px-4 py-6 text-xs text-neutral-400">{empty}</p>}
  </Panel>
);

const Goals = () => {
  const { profile } = useAuth();
  const [params, setParams] = useSearchParams();
  const view = params.get('view') || 'open';
  const openId = params.get('goal');
  const [search, setSearch] = useState('');
  const [level, setLevel] = useState('');
  const [isAdding, setIsAdding] = useState(false);
  const load = useCallback(() => goalsApi.getOverview(), []);
  const state = useLoaded(load, { tables: ['goals', 'key_results', 'goal_checkins', 'tasks'], failure: 'The goals could not be loaded.' });
  const { goals = [], summary, today = '9999-12-31' } = state.data || {};
  const change = (values) => setParams((prev) => { const next = new URLSearchParams(prev); Object.entries(values).forEach(([key, value]) => (value ? next.set(key, value) : next.delete(key))); return next; });

  const words = search.trim().toLowerCase();
  const shown = goals.filter((goal) => (view === 'closed' ? goal.status !== 'ACTIVE' : goal.status === 'ACTIVE') && (view !== 'mine' || goal.owner?.id === profile?.id) && (!level || goal.level === level) && (!words || `${goal.title} ${goal.owner?.full_name} ${goal.department?.name}`.toLowerCase().includes(words)));
  const soon = goals.filter(({ status, targetOn }) => status === 'ACTIVE' && targetOn <= addDays(today, 14));

  return (
    <Page title="Goals" description="What the organisation, the departments and each person want to reach, and what the records say about it."
      actions={<button type="button" className={PRIMARY} onClick={() => setIsAdding(true)}><Plus className="h-4 w-4" /> New goal</button>}>
      <Loaded {...state} isEmpty={!goals.length} empty={<Nothing icon={Target} title="No goals yet">Start with one thing you want to reach this quarter, and one or two key results that show it.</Nothing>}>
        {summary && <Figures items={[['Open goals', summary.active, summary.progress !== null && `${summary.progress}% on average`], ['Need attention', summary.atRisk], ['Due within 14 days', soon.length], ['Reached', summary.completed, summary.finalProgress !== null && `past goals ended at ${summary.finalProgress}% on average`]]} />}
        <Tabs label="Goals" value={view} onChange={(value) => change({ view: value })} tabs={VIEWS} />
        {view === 'progress' ? summary && (
          <div className="grid gap-5 lg:grid-cols-2">
            <Groups title="Departments" groups={summary.departments} empty="No open goal belongs to a department." />
            <Groups title="People" groups={summary.people} empty="No open goal has an owner." />
            {soon.length > 0 && <Panel title="Due next" className="lg:col-span-2"><GoalList goals={soon} onOpen={(id) => change({ goal: id })} /></Panel>}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-2"><SearchField label="Search goals, people and departments" value={search} onChange={setSearch} /><Select label="Level" value={level} onChange={setLevel} options={[['', 'Every level'], ...Object.entries(LEVEL_LABELS)]} /></div>
            {shown.length ? <Panel><GoalList goals={shown} onOpen={(id) => change({ goal: id })} /></Panel> : <Nothing icon={Target} title="Nothing here">{view === 'closed' ? 'Goals that were reached, closed or cancelled appear here.' : 'No goal fits what you chose.'}</Nothing>}
          </>
        )}
      </Loaded>
      {isAdding && <GoalDialog goals={goals} onSaved={async ({ id }) => { await state.reload(); change({ goal: id }); }} onClose={() => setIsAdding(false)} />}
      {openId && <GoalDetails key={openId} id={openId} goals={goals} onChanged={state.reload} onOpen={(id) => change({ goal: id })} onClose={() => change({ goal: '' })} />}
    </Page>
  );
};

export default Goals;
