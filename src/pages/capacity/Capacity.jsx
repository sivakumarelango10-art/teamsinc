import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertTriangle, ChevronLeft, ChevronRight, Gauge, Pencil, Plus, Trash2 } from 'lucide-react';
import { departmentsApi } from '../../api/departmentsApi';
import { projectsApi } from '../../api/projectsApi';
import { capacityApi } from '../../api/timeApi';
import { FIELD, Field, FormDialog } from '../../components/common/FormDialog';
import { ActionButton, Chip, Figures, Loaded, Nothing, Page, Panel, Person, PRIMARY, QUIET, Select, showDay, Tabs } from '../../components/workspace/ui';
import { useAuth } from '../../hooks/useAuth';
import { useLoaded } from '../../hooks/useLoaded';
import { addDays, monthOf, today } from '../../utils/calendarDays';
import { showError } from '../../utils/notices';

const TABLES = ['leaves', 'project_allocations', 'tasks', 'holidays'];
const STATES = { OVERLOADED: { label: 'Too much', tone: 'bad' }, BALANCED: { label: 'Good', tone: 'good' }, UNDERUSED: { label: 'Has time', tone: 'info' }, AWAY: { label: 'Away', tone: 'quiet' } };
// Steps of one colour for how full a period is, and red only for too much. The number is always written on it.
const heat = ({ load, state }) => {
  if (state === 'OVERLOADED') return 'bg-red-500/25 text-red-300 font-bold';
  if (state === 'AWAY') return 'bg-neutral-900 text-neutral-400';
  if (load > 80) return 'bg-sky-500/40 text-white';
  if (load > 50) return 'bg-sky-500/25 text-white';
  if (load > 0) return 'bg-sky-500/10 text-neutral-200';
  return 'text-neutral-400';
};
const nameOf = (period, unit) => (unit === 'month' ? showDay(period.from, 'MMM yyyy') : showDay(period.from, 'd MMM'));
const sum = (people, field) => Math.round(people.reduce((total, person) => total + person.periods.reduce((all, period) => all + period[field], 0), 0));

const AllocationDialog = ({ allocation, projects, people, onSaved, onClose }) => {
  const [values, setValues] = useState({ projectId: '', profileId: '', hoursPerWeek: '', startsOn: today(), endsOn: addDays(today(), 27), ...allocation });
  const set = (field) => (event) => setValues((prev) => ({ ...prev, [field]: event.target.value }));
  return (
    <FormDialog title={allocation?.id ? 'Change reserved time' : 'Reserve time for a project'} submitLabel="Save" failure="The time could not be reserved." canSubmit={Boolean(values.projectId && values.profileId && values.hoursPerWeek)} onSubmit={async () => { await capacityApi.saveAllocation(allocation?.id, values); await onSaved(); }} onClose={onClose}>
      <Field label="Project"><select data-autofocus required value={values.projectId} onChange={set('projectId')} className={FIELD}><option value="">Choose a project</option>{projects.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</select></Field>
      <Field label="Person"><select required value={values.profileId} onChange={set('profileId')} className={FIELD}><option value="">Choose a person</option>{people.map(({ id, full_name: name }) => <option key={id} value={id}>{name}</option>)}</select></Field>
      <Field label="Hours per week"><input type="number" required min={0.5} max={168} step={0.5} value={values.hoursPerWeek} onChange={set('hoursPerWeek')} className={FIELD} /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="From"><input type="date" required value={values.startsOn} onChange={set('startsOn')} className={FIELD} /></Field>
        <Field label="Until"><input type="date" required min={values.startsOn} value={values.endsOn} onChange={set('endsOn')} className={FIELD} /></Field>
      </div>
    </FormDialog>
  );
};

const People = ({ data }) => (
  <Panel>
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Load of each person">
      <table className="w-full min-w-[640px] text-xs">
        <thead><tr className="text-left text-[11px] text-neutral-400"><th scope="col" className="sticky left-0 z-10 bg-neutral-950 px-4 py-2.5 font-medium">Person</th>{data.periods.map((period) => <th key={period.from} scope="col" className="px-1 py-2.5 text-center font-medium">{nameOf(period, data.unit)}</th>)}<th scope="col" className="px-4 py-2.5 text-right font-medium">Free</th></tr></thead>
        <tbody>
          {data.people.map((person) => (
            <tr key={person.id} className="border-t border-neutral-900">
              <th scope="row" className="sticky left-0 z-10 max-w-52 bg-neutral-950 px-4 py-2 text-left font-medium text-neutral-200"><Person person={person} />{person.withoutEstimate > 0 && <span className="mt-0.5 block text-[11px] font-normal text-neutral-400">{person.withoutEstimate} {person.withoutEstimate === 1 ? 'task' : 'tasks'} without an estimate</span>}</th>
              {person.periods.map((period) => (
                <td key={period.from} className="px-0.5 py-1">
                  <span title={`${period.planned} of ${period.available} hours planned. ${STATES[period.state].label}.`} className={`flex h-10 flex-col items-center justify-center rounded-md tabular-nums ${heat(period)}`}>
                    {period.state === 'AWAY' ? 'Away' : period.load === null ? `${period.planned} h` : `${period.load}%`}
                    <span className="text-[10px] font-normal text-neutral-300">{period.planned}/{period.available} h</span>
                  </span>
                </td>
              ))}
              <td className="px-4 text-right font-semibold tabular-nums text-white">{Math.round(person.periods.reduce((total, { remaining }) => total + Math.max(0, remaining), 0))} h</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <p className="border-t border-neutral-800 px-4 py-3 text-[11px] leading-relaxed text-neutral-400">A percentage is planned time divided by available time. Available time is the working time without holidays and approved leave. Planned time is what is left of the estimates, spread until the deadline, or the time reserved for the project if that is more. Tasks without an estimate are not counted.</p>
  </Panel>
);

const Projects = ({ data, onEdit, onChanged }) => (data.projects.length ? (
  <div className="space-y-4">
    {data.projects.map((project) => {
      const own = data.allocations.filter(({ projectId }) => projectId === project.id);
      return (
        <Panel key={project.id} title={project.name} actions={project.overloaded.length > 0 && <Chip tone="bad">Too much for {project.overloaded.join(', ')}</Chip>}>
          <dl className="grid grid-cols-3 gap-px bg-neutral-800 sm:grid-cols-6">
            {data.periods.map((period, index) => <div key={period.from} className="bg-neutral-950 px-3 py-2.5"><dt className="text-[11px] text-neutral-400">{nameOf(period, data.unit)}</dt><dd className="text-sm font-semibold tabular-nums text-white">{project.periods[index]} h</dd></div>)}
          </dl>
          <p className="px-4 py-3 text-xs text-neutral-300">{project.people.length ? `Planned for ${project.people.map(({ full_name: name }) => name).join(', ')}.` : 'Nobody has planned time in these periods. Add estimates to the tasks or reserve time.'}</p>
          {own.length > 0 && (
            <ul className="divide-y divide-neutral-900 border-t border-neutral-800">
              {own.map((allocation) => (
                <li key={allocation.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-xs text-neutral-200">
                  <span className="min-w-0 flex-1 basis-40"><Person person={data.people.find(({ id }) => id === allocation.profileId)} /></span>
                  <span className="tabular-nums">{allocation.hoursPerWeek} h a week</span><span className="text-neutral-400">{showDay(allocation.startsOn, 'd MMM')} to {showDay(allocation.endsOn)}</span>
                  {project.canPlan && <span className="flex"><button type="button" aria-label="Change this reservation" onClick={() => onEdit(allocation)} className="p-1.5 text-neutral-400 hover:text-white"><Pencil className="h-3.5 w-3.5" /></button><ActionButton aria-label="Remove this reservation" className="p-1.5 text-neutral-400 hover:text-white" failure="It could not be removed." done="Removed." onAction={async () => { await capacityApi.removeAllocation(allocation.id); await onChanged(); }}><Trash2 className="h-3.5 w-3.5" /></ActionButton></span>}
                </li>
              ))}
            </ul>
          )}
        </Panel>
      );
    })}
  </div>
) : <Nothing icon={Gauge} title="No planned project work">Give tasks an estimate or reserve time for a project.</Nothing>);

const Conflicts = ({ conflicts, unit }) => (conflicts.length ? (
  <Panel>
    <ul className="divide-y divide-neutral-800">
      {conflicts.map((conflict, index) => (
        <li key={index} className="flex items-start gap-3 px-4 py-3 text-xs leading-relaxed text-neutral-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
          {conflict.type === 'OVERLOADED'
            ? <span><b className="text-white">{conflict.person}</b> has {conflict.hours} hours planned in the {unit} of {showDay(conflict.day)}, but only {conflict.available} hours of time.</span>
            : <span><b className="text-white">{conflict.person}</b> is away on {showDay(conflict.day)}, when &ldquo;{conflict.task}&rdquo; is due.</span>}
        </li>
      ))}
    </ul>
  </Panel>
) : <Nothing icon={Gauge} title="No conflicts">Nobody has too much in these periods, and nothing is due while somebody is away.</Nothing>);

const Capacity = () => {
  const { isFounder, isAdmin, isFoundingAdvisor } = useAuth();
  const seesAll = isFounder || isAdmin || isFoundingAdvisor;
  const [params, setParams] = useSearchParams();
  const view = params.get('view') || 'people';
  const [unit, setUnit] = useState('week');
  const [from, setFrom] = useState(today);
  const [department, setDepartment] = useState('');
  const [departments, setDepartments] = useState([]);
  const [projects, setProjects] = useState([]);
  const [dialog, setDialog] = useState(null);
  const load = useCallback(() => capacityApi.getCapacity({ unit, from, department }), [unit, from, department]);
  const state = useLoaded(load, { tables: TABLES, failure: 'The planning could not be loaded.' });
  const { data } = state;

  useEffect(() => {
    Promise.all([departmentsApi.getDepartments(), projectsApi.getProjects()])
      .then(([list, all]) => { setDepartments(list); setProjects(all); }).catch((err) => showError(err, 'Departments and projects could not be loaded.'));
  }, []);
  const move = (step) => setFrom(unit === 'week' ? addDays(from, step * 7) : step > 0 ? addDays(monthOf(from)[1], 1) : addDays(monthOf(from)[0], -1));
  const canPlan = data && (data.canPlanAll || data.projects.some((project) => project.canPlan));

  return (
    <Page wide title="Capacity" description={seesAll ? 'Who has time, who has too much, and what is planned for each project.' : 'How full your coming weeks are. Managers of a department also see its people.'}
      actions={canPlan && <button type="button" className={PRIMARY} onClick={() => setDialog({})}><Plus className="h-4 w-4" /> Reserve time</button>}>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={QUIET} aria-label="Earlier" onClick={() => move(-1)}><ChevronLeft className="h-4 w-4" /></button>
        <button type="button" className={QUIET} onClick={() => setFrom(today())}>Now</button>
        <button type="button" className={QUIET} aria-label="Later" onClick={() => move(1)}><ChevronRight className="h-4 w-4" /></button>
        <Select label="Show" value={unit} onChange={setUnit} options={[['week', 'Weeks'], ['month', 'Months']]} />
        {seesAll && <Select label="Department" value={department} onChange={setDepartment} options={[['', 'Every department'], ...departments.map(({ id, name }) => [id, name])]} />}
      </div>
      <Loaded {...state} isEmpty={!data?.people.length} empty={<Nothing icon={Gauge} title="Nobody to show">Choose another department.</Nothing>}>
        {data && (
          <>
            <Figures items={[
              ['Available', `${sum(data.people, 'available')} h`, `in ${data.periods.length} ${unit === 'week' ? 'weeks' : 'months'}`], ['Planned', `${sum(data.people, 'planned')} h`],
              ['With too much', data.people.filter(({ periods }) => periods.some((period) => period.state === 'OVERLOADED')).length, 'people, in at least one period'], ['With time now', data.people.filter(({ periods }) => periods[0].state === 'UNDERUSED').length, 'people, in the first period']
            ]} />
            <Tabs label="Capacity" value={view} onChange={(value) => setParams({ view: value })} tabs={[['people', 'People'], ['projects', 'Projects'], ['conflicts', 'Conflicts', data.conflicts.length]]} />
            {view === 'people' && <People data={data} />}
            {view === 'projects' && <Projects data={data} onEdit={(allocation) => setDialog({ allocation })} onChanged={state.reload} />}
            {view === 'conflicts' && <Conflicts conflicts={data.conflicts} unit={unit} />}
          </>
        )}
      </Loaded>
      {dialog && data && <AllocationDialog allocation={dialog.allocation} projects={data.canPlanAll ? projects : data.projects.filter((project) => project.canPlan)} people={data.people} onSaved={state.reload} onClose={() => setDialog(null)} />}
    </Page>
  );
};

export default Capacity;
