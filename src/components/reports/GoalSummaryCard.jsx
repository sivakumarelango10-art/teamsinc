import React, { useCallback } from 'react';
import { Target } from 'lucide-react';
import { Link } from 'react-router-dom';
import { goalsApi } from '../../api/goalsApi';
import { useLoaded } from '../../hooks/useLoaded';
import { Bar, Loaded, Nothing, Panel } from '../workspace/ui';

/** How far the open goals of the departments are, next to their tasks. */
export const GoalSummaryCard = () => {
  const load = useCallback(() => goalsApi.getOverview(), []);
  const state = useLoaded(load, { tables: ['goals', 'key_results', 'goal_checkins'], failure: 'The goals could not be loaded.' });
  const summary = state.data?.summary;
  return (
    <Loaded {...state} isEmpty={!summary?.active} empty={<Nothing icon={Target} title="No open goals" action={<Link to="/goals" className="text-xs font-semibold text-white underline">Open the goals</Link>}>Goals of the departments and their progress appear here.</Nothing>}>
      {summary && (
        <Panel title="Goals" actions={<Link to="/goals?view=progress" className="text-xs font-semibold text-neutral-300 underline hover:text-white">Open the goals</Link>}>
          <p className="border-b border-neutral-800 px-4 py-3 text-xs text-neutral-300">{summary.active} open, {summary.progress}% on average{summary.atRisk > 0 && `, ${summary.atRisk} need attention`}. {summary.completed} reached.</p>
          <ul className="divide-y divide-neutral-800">
            {summary.departments.map(({ id, name, count, progress, atRisk }) => (
              <li key={id} className="space-y-2 px-4 py-3 text-xs">
                <p className="flex flex-wrap justify-between gap-2"><span className="font-semibold text-white">{name}</span><span className="text-neutral-400">{count} open{atRisk > 0 && `, ${atRisk} need attention`}, <span className="font-semibold tabular-nums text-white">{progress}%</span></span></p>
                <Bar value={progress} label={`Average progress of the goals of ${name}`} />
              </li>
            ))}
            {!summary.departments.length && <li className="px-4 py-4 text-xs text-neutral-400">No open goal belongs to a department.</li>}
          </ul>
        </Panel>
      )}
    </Loaded>
  );
};
