import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CircleAlert } from 'lucide-react';
import { sumByCurrency, showMoney } from '../../utils/clients';
import { TASK_STATUSES } from '../../utils/projectMetrics';
import { Columns } from '../workspace/Columns';
import { Bar, Chip, Panel, Person, Select, showDay, showTime } from '../workspace/ui';

const LINK = 'text-xs font-semibold text-neutral-300 underline decoration-neutral-600 underline-offset-2 transition hover:text-white';
const More = ({ to, children }) => <Link to={to} className={LINK}>{children}</Link>;
const Empty = ({ children }) => <p className="px-4 py-3.5 text-xs text-neutral-400">{children}</p>;
const Rows = ({ children }) => <ul className="divide-y divide-neutral-900">{children}</ul>;
const Row = ({ to, title, detail, end }) => {
  const content = <><span className="min-w-0"><span className="block break-words text-xs font-semibold text-neutral-100">{title}</span>{detail && <span className="mt-0.5 block break-words text-[11px] text-neutral-400">{detail}</span>}</span>{end && <span className="shrink-0 text-right text-xs tabular-nums text-neutral-300">{end}</span>}</>;
  return <li>{to ? <Link to={to} className="flex items-center justify-between gap-4 px-4 py-2.5 transition hover:bg-neutral-900">{content}</Link> : <div className="flex items-center justify-between gap-4 px-4 py-2.5">{content}</div>}</li>;
};
/** Small figures inside a panel: [label, value]. */
const Counts = ({ items }) => (
  <dl className="flex flex-wrap gap-x-8 gap-y-3 border-b border-neutral-900 px-4 py-3.5">
    {items.map(([label, value]) => <div key={label}><dt className="text-[11px] text-neutral-400">{label}</dt><dd className="mt-0.5 text-lg font-bold tabular-nums text-white">{value}</dd></div>)}
  </dl>
);
const Heading = ({ children }) => <h3 className="px-4 pb-1 pt-3.5 text-[11px] font-semibold text-neutral-400">{children}</h3>;
const HEALTH = { OFF_TRACK: ['Off track', 'bad'], AT_RISK: ['At risk', 'warn'], ON_TRACK: ['On track', 'good'] };
const FIRST_CONCERNS = 6;

export const Concerns = ({ concerns }) => {
  const [showsAll, setShowsAll] = useState(false);
  const shown = showsAll ? concerns : concerns.slice(0, FIRST_CONCERNS);
  return (
    <Panel title={concerns.length ? `Needs attention (${concerns.length})` : 'Needs attention'}>
      {!concerns.length && <Empty>Nothing is late, blocked or at risk in the records you can see.</Empty>}
      <ul className="divide-y divide-neutral-900">
        {shown.map(({ key, tone, text, detail, link }) => {
          const Icon = tone === 'bad' ? CircleAlert : AlertTriangle;
          return (
            <li key={key}>
              <Link to={link} className="flex items-start gap-3 px-4 py-3 transition hover:bg-neutral-900">
                <Icon className={`mt-px h-4 w-4 shrink-0 ${tone === 'bad' ? 'text-red-400' : 'text-amber-400'}`} role="img" aria-label={tone === 'bad' ? 'Serious' : 'Watch'} />
                <span className="min-w-0"><span className="block break-words text-xs font-semibold text-white">{text}</span>{detail && <span className="mt-0.5 block break-words text-[11px] text-neutral-400">{detail}</span>}</span>
              </Link>
            </li>
          );
        })}
      </ul>
      {concerns.length > FIRST_CONCERNS && <button type="button" onClick={() => setShowsAll(!showsAll)} aria-expanded={showsAll} className="w-full border-t border-neutral-800 px-4 py-3 text-xs font-semibold text-neutral-300 transition hover:bg-neutral-900 hover:text-white">{showsAll ? 'Show fewer' : `Show all ${concerns.length}`}</button>}
    </Panel>
  );
};

export const Projects = ({ projects }) => (
  <Panel title="Projects" actions={<More to="/projects">All projects</More>} className="overflow-hidden">
    <Counts items={[['Active', projects.active], ['On track', projects.onTrack], ['At risk', projects.atRisk], ['Off track', projects.offTrack], ['Late milestones', projects.overdueMilestones.length], ['Completed', projects.completed]]} />
    {projects.list.length === 0 && <Empty>No project is active.</Empty>}
    <ul className="-mb-px grid sm:grid-cols-2">
      {projects.list.map(({ id, name, health, progress, open, overdue, total, dueDate, link }) => (
        <li key={id} className="border-b border-neutral-900 sm:odd:border-r">
          <Link to={link} className="block h-full px-4 py-3 transition hover:bg-neutral-900">
            <span className="flex items-start justify-between gap-3"><span className="min-w-0 break-words text-xs font-semibold text-neutral-100">{name}</span><Chip tone={HEALTH[health][1]}>{HEALTH[health][0]}</Chip></span>
            <span className="mb-1.5 mt-2 block"><Bar value={progress} label={`Tasks of ${name} that are done`} /></span>
            <span className="block text-[11px] tabular-nums text-neutral-400">{total ? `${progress}% of ${total} ${total === 1 ? 'task' : 'tasks'} done, ${open} open${overdue ? `, ${overdue} overdue` : ''}` : 'No tasks yet'}{dueDate && `. Due ${showDay(dueDate)}`}</span>
          </Link>
        </li>
      ))}
    </ul>
  </Panel>
);

export const Tasks = ({ tasks }) => {
  const most = Math.max(...tasks.byDepartment.map(({ open }) => open), 1);
  return (
    <Panel title="Tasks" actions={<More to={tasks.link}>All tasks</More>}>
      <Counts items={[['Open', tasks.open], ['Overdue', tasks.overdue], ['Due in 7 days', tasks.dueSoon], ['Completed', tasks.completed]]} />
      <Heading>Open tasks by department</Heading>
      {!tasks.byDepartment.length && <Empty>No task is open.</Empty>}
      <ul className="space-y-3 px-4 pb-4 pt-1">
        {tasks.byDepartment.map(({ id, name, open, overdue }) => (
          <li key={id || 'none'} className="text-xs"><span className="mb-1 flex justify-between gap-3"><span className="min-w-0 truncate text-neutral-200">{name}</span><span className="shrink-0 tabular-nums text-neutral-400">{open}{overdue > 0 && `, ${overdue} overdue`}</span></span><Bar value={(open / most) * 100} label={`Open tasks of ${name}`} /></li>
        ))}
      </ul>
      <Heading>Where the open tasks are</Heading>
      <p className="px-4 pb-3.5 text-xs text-neutral-200">{TASK_STATUSES.map(({ value, label }) => [label, tasks.byStatus.find(({ status }) => status === value)?.count]).filter(([, count]) => count).map(([label, count]) => `${label} ${count}`).join(', ') || 'None'}</p>
    </Panel>
  );
};

const LOAD = { OVERLOADED: 'More work than time', BALANCED: 'Good', UNDERUSED: 'Have time', AWAY: 'Away' };
export const People = ({ people, organization }) => (
  <Panel title="People" actions={<More to="/capacity">Capacity</More>}>
    <Counts items={[['Active', organization.people], ['Away today', people.away], ['At home today', people.remote], ['Departments', organization.departments]]} />
    <Heading>Planned work this week</Heading>
    <p className="px-4 text-xs text-neutral-200">{people.workload.filter(({ count }) => count).map(({ state, count }) => `${LOAD[state]}: ${count}`).join(', ')}</p>
    {people.withoutEstimate > 0 && <p className="px-4 pt-1 text-[11px] text-neutral-400">{people.withoutEstimate} open {people.withoutEstimate === 1 ? 'task has' : 'tasks have'} no estimate and {people.withoutEstimate === 1 ? 'is' : 'are'} not counted here.</p>}
    {people.overloaded.length > 0 && <Rows>{people.overloaded.map((row) => <li key={row.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"><Person person={row} /><span className="shrink-0 tabular-nums text-neutral-400">{row.planned} of {row.available} hours</span></li>)}</Rows>}
    <Heading>Leave in the next 14 days</Heading>
    {people.leave.length ? <Rows>{people.leave.slice(0, 6).map((row) => <li key={`${row.id}${row.startsOn}`} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"><Person person={row} /><span className="shrink-0 text-neutral-400">{showDay(row.startsOn, 'd MMM')}{row.endsOn !== row.startsOn && ` to ${showDay(row.endsOn, 'd MMM')}`}</span></li>)}</Rows> : <Empty>Nobody has approved leave.</Empty>}
    <Heading>Skills the teams need</Heading>
    {people.skillGaps.length ? <Rows>{people.skillGaps.map((gap) => <Row key={gap.id} to={gap.link} title={gap.skill} detail={`${gap.team}, level "${gap.level}"`} end={`${gap.have} of ${gap.people}`} />)}</Rows>
      : <Empty>{people.skillNeeds ? 'Every need that was written down is covered.' : <>No team has written down what it needs yet. <More to="/skills?tab=teams">Add needs</More></>}</Empty>}
  </Panel>
);

export const Meetings = ({ meetings }) => (
  <Panel title="Meetings" actions={<More to="/meetings">All meetings</More>}>
    <Counts items={[['Next 7 days', meetings.upcoming.length], ['Open follow-ups', meetings.openActions], ['Late follow-ups', meetings.overdueActions]]} />
    <Heading>Upcoming</Heading>
    {meetings.upcoming.length ? <Rows>{meetings.upcoming.slice(0, 4).map(({ id, title, at, link }) => <Row key={id} to={link} title={title} detail={showTime(at)} />)}</Rows> : <Empty>No meeting in the next 7 days.</Empty>}
    <Heading>Summaries of the last 14 days ({meetings.withSummary} of {meetings.held} {meetings.held === 1 ? 'meeting' : 'meetings'})</Heading>
    {meetings.summaries.length ? <Rows>{meetings.summaries.map(({ id, title, at, link }) => <Row key={id} to={link} title={title} detail={showDay(at)} />)}</Rows> : <Empty>No summary was written.</Empty>}
  </Panel>
);

const hours = (minutes) => (minutes < 120 ? `${minutes} min` : minutes < 2880 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes / 1440)} days`);
export const Incidents = ({ incidents }) => (
  <Panel title="Incidents" actions={<More to="/incidents">All incidents</More>}>
    <Counts items={[['Open', incidents.open.length], ['Last 30 days', incidents.last30Days], ['Time to solve', incidents.minutesToResolve === null ? 'No data' : hours(incidents.minutesToResolve)]]} />
    {incidents.minutesToResolve !== null && <p className="px-4 pt-3 text-[11px] text-neutral-400">Average of the incidents solved in the last 90 days.</p>}
    <Heading>Open by severity</Heading>
    <p className="px-4 text-xs tabular-nums text-neutral-200">{incidents.bySeverity.map(({ severity, count }) => `${severity}: ${count}`).join(', ')}</p>
    <Heading>More than once in 90 days</Heading>
    {incidents.repeated.length ? <Rows>{incidents.repeated.map(({ service, count, last }) => <Row key={service} title={service} detail={`Last on ${showDay(last)}`} end={`${count} times`} />)}</Rows> : <Empty>No service had more than one incident.</Empty>}
  </Panel>
);

export const Approvals = ({ approvals }) => (
  <Panel title="Waiting for a decision" actions={<More to="/requests?box=all">All requests</More>}>
    <Counts items={[['Waiting', approvals.pending], ['Late', approvals.overdue]]} />
    {approvals.byKind.length > 0 && <p className="px-4 pt-3 text-xs text-neutral-200">{approvals.byKind.map(({ name, count }) => `${name} ${count}`).join(', ')}</p>}
    <Heading>Due first</Heading>
    {approvals.oldest.length ? <Rows>{approvals.oldest.map(({ id, title, requester, approver, dueAt, link }) => <Row key={id} to={link} title={title} detail={`${requester}${approver ? `, waits for ${approver}` : ''}`} end={dueAt && showDay(dueAt, 'd MMM')} />)}</Rows> : <Empty>Nothing waits for a decision.</Empty>}
  </Panel>
);

export const Automations = ({ automations }) => (
  <Panel title="Automations" actions={<More to="/automation">All automations</More>}>
    <Counts items={[['Active', automations.active], ['Successful', automations.succeeded], ['Failed', automations.failed], ['More than one try', automations.retried]]} />
    <p className="px-4 pt-3 text-[11px] text-neutral-400">Runs of the last 30 days. Personal automations of others are not counted, and saved time is not shown because nothing measures it.</p>
    <Heading>Failed in the last 7 days</Heading>
    {automations.failing.length ? <Rows>{automations.failing.map(({ id, name, error, failed, link }) => <Row key={id} to={link} title={name} detail={error} end={`${failed} ${failed === 1 ? 'time' : 'times'}`} />)}</Rows> : <Empty>No automation failed.</Empty>}
  </Panel>
);

export const Money = ({ money, today }) => {
  const [currency, setCurrency] = useState(money.totals[0]?.currency || '');
  const totals = money.totals.find((row) => row.currency === currency);
  const own = money.months.filter((row) => row.currency === currency);
  const [year, month] = today.split('-').map(Number);
  const months = Array.from({ length: 6 }, (_, index) => {
    const date = new Date(year, month - 6 + index, 1);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    return { key, label: showDay(`${key}-01`, 'MMM'), name: showDay(`${key}-01`, 'MMMM yyyy'), value: own.filter((row) => row.month === key).reduce((sum, row) => sum + row.sum, 0) };
  });
  const projects = [...new Set(own.map(({ project }) => project))].map((project) => ({ project, sum: sumByCurrency(own.filter((row) => row.project === project).map(({ sum }) => ({ value: sum, currency })))[0][1] })).sort((a, b) => b.sum - a.sum).slice(0, 6);
  return (
    <Panel title="Expenses" actions={<span className="flex items-center gap-3">{money.totals.length > 1 && <Select label="Currency" value={currency} onChange={setCurrency} options={money.totals.map((row) => [row.currency, row.currency])} />}<More to="/expenses?tab=report">Report</More></span>}>
      {!totals && <Empty>No expense was sent in the last 6 months.</Empty>}
      {totals && (
        <>
          <Counts items={[['Waits for a decision', showMoney(totals.waiting, currency)], ['Approved in 6 months', showMoney(totals.approved, currency)], ['To be paid back', showMoney(totals.payable, currency)]]} />
          <div className="grid md:grid-cols-2">
            <div><Heading>Approved by month</Heading><Columns label="Approved expenses by month" rows={months} show={(value) => showMoney(value, currency)} /></div>
            <div>
              <Heading>By project</Heading>
              <ul className="space-y-3 px-4 pb-4 pt-1">{projects.map(({ project, sum }) => <li key={project} className="text-xs"><span className="mb-1 flex justify-between gap-3"><span className="min-w-0 truncate text-neutral-200">{project}</span><span className="shrink-0 tabular-nums text-neutral-400">{showMoney(sum, currency)}</span></span><Bar value={(sum / projects[0].sum) * 100} label={`Expenses of ${project}`} /></li>)}</ul>
            </div>
          </div>
        </>
      )}
    </Panel>
  );
};

export const Activity = ({ organization, changes }) => (
  <Panel title="What happened">
    <Heading>New tasks in the last 14 days</Heading>
    <Columns label="New tasks by day" rows={organization.newTasks.map(({ day, tasks }) => ({ key: day, label: showDay(day, 'd'), name: showDay(day), value: tasks }))} />
    <Heading>Since yesterday</Heading>
    {changes.length ? <Rows>{changes.map(({ text, link, at }) => <Row key={`${link}${at}`} to={link} title={text} detail={showTime(at)} />)}</Rows> : <Empty>No new incident, project, goal, article or summary.</Empty>}
  </Panel>
);
