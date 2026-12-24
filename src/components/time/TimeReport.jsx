import React, { useCallback, useEffect, useState } from 'react';
import { BarChart3, Download } from 'lucide-react';
import { departmentsApi } from '../../api/departmentsApi';
import { timeApi } from '../../api/timeApi';
import { useLoaded } from '../../hooks/useLoaded';
import { addDays, mondayOf, monthOf, showHours, today } from '../../utils/calendarDays';
import { downloadCsv } from '../../utils/downloadCsv';
import { showError } from '../../utils/notices';
import { Bar, Chip, Figures, Loaded, Nothing, Panel, Person, QUIET, Select } from '../workspace/ui';

const PERIODS = {
  week: ['This week', () => [mondayOf(today()), addDays(mondayOf(today()), 6)]], lastWeek: ['Last week', () => [addDays(mondayOf(today()), -7), addDays(mondayOf(today()), -1)]],
  month: ['This month', () => monthOf(today())], lastMonth: ['Last month', () => monthOf(addDays(monthOf(today())[0], -1))], quarter: ['Last 90 days', () => [addDays(today(), -89), today()]]
};
const hours = (seconds) => (seconds / 3600).toFixed(1);

const Shares = ({ title, rows, total }) => (
  <Panel title={title}>
    <ul className="space-y-3 p-4">
      {rows.map(({ key, name, seconds }) => (
        <li key={key} className="text-xs text-neutral-200">
          <span className="mb-1.5 flex justify-between gap-3"><span className="min-w-0 truncate">{name}</span><span className="tabular-nums text-neutral-400">{showHours(seconds)} h, {Math.round((seconds / total) * 100)}%</span></span>
          <Bar value={(seconds / total) * 100} label={`${typeof name === 'string' ? name : 'Share'}`} />
        </li>
      ))}
    </ul>
  </Panel>
);

/** Hours by project, person and task, with estimated against recorded hours. Shows only what the person may see. */
export const TimeReport = () => {
  const [period, setPeriod] = useState('month');
  const [department, setDepartment] = useState('');
  const [departments, setDepartments] = useState([]);
  const load = useCallback(() => { const [from, to] = PERIODS[period][1](); return timeApi.getReport({ from, to, department }); }, [period, department]);
  const state = useLoaded(load, { tables: ['time_entries'], failure: 'The report could not be loaded.' });
  useEffect(() => { departmentsApi.getDepartments().then(setDepartments).catch((err) => showError(err, 'The departments could not be loaded.')); }, []);
  const { totals, projects = [], people = [], tasks = [] } = state.data || {};

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Select label="Period" value={period} onChange={setPeriod} options={Object.entries(PERIODS).map(([key, [name]]) => [key, name])} />
        <Select label="Department" value={department} onChange={setDepartment} options={[['', 'Every department'], ...departments.map(({ id, name }) => [id, name])]} />
        <button type="button" disabled={!totals?.seconds} className={`${QUIET} sm:ml-auto`} onClick={() => downloadCsv(`time-${period}.csv`, ['Task', 'Project', 'Hours in this period', 'Hours in total', 'Estimated hours'], tasks.map((task) => [task.title, task.projectName || '', hours(task.seconds), hours(task.totalSeconds), task.estimatedHours ?? '']))}><Download className="h-3.5 w-3.5" /> Tasks as CSV</button>
      </div>
      <Loaded {...state} isEmpty={!totals?.seconds} empty={<Nothing icon={BarChart3} title="No time in this period">Start a timer or add time to see how it is spread.</Nothing>}>
        {totals && (
          <>
            <Figures items={[['Recorded', `${showHours(totals.seconds)} h`], ['Billable', `${showHours(totals.billableSeconds)} h`, `${Math.round((totals.billableSeconds / (totals.seconds || 1)) * 100)}% of the time`], ['People', totals.people], ['Tasks', tasks.length]]} />
            <div className="grid gap-4 lg:grid-cols-2">
              <Shares title="By project" total={totals.seconds} rows={projects.map(({ id, name, seconds }) => ({ key: id || 'none', name: name || 'Without a project', seconds }))} />
              {people.length > 1 && <Shares title="By person" total={totals.seconds} rows={people.map(({ person, seconds }) => ({ key: person.id, name: <Person person={person} />, seconds }))} />}
            </div>
            {tasks.length > 0 && (
              <Panel title="Estimated and recorded">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[620px] text-xs">
                    <thead><tr className="text-left text-[11px] text-neutral-400">{['Task', 'This period', 'In total', 'Estimated', 'Difference'].map((name) => <th key={name} scope="col" className="px-4 py-2 font-medium">{name}</th>)}</tr></thead>
                    <tbody>
                      {tasks.map((task) => {
                        const over = task.estimatedHours === null ? null : task.totalSeconds / 3600 - task.estimatedHours;
                        return (
                          <tr key={task.id} className="border-t border-neutral-900 tabular-nums text-neutral-200">
                            <th scope="row" className="max-w-64 px-4 py-2.5 text-left font-semibold text-white"><span className="block truncate">{task.title}</span>{task.projectName && <span className="font-normal text-neutral-400">{task.projectName}</span>}</th>
                            <td className="px-4">{showHours(task.seconds)}</td><td className="px-4">{showHours(task.totalSeconds)}</td><td className="px-4">{task.estimatedHours ?? 'None'}</td>
                            <td className="px-4">{over === null ? '' : over > 0 ? <Chip tone="bad">{over.toFixed(1)} h over</Chip> : `${Math.abs(over).toFixed(1)} h left`}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </Panel>
            )}
          </>
        )}
      </Loaded>
    </div>
  );
};
