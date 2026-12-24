import { addDays, daysBetween, mondayOf, WORKING_SHARE, workdaysIn } from './workdays.js';

/** Consecutive weeks from Monday, or months. */
export function periodsFrom(day, count, unit = 'week') {
  const periods = [];
  let from = unit === 'month' ? `${day.slice(0, 7)}-01` : mondayOf(day);
  for (let i = 0; i < count; i += 1) {
    const next = unit === 'month' ? `${addDays(from, 31).slice(0, 7)}-01` : addDays(from, 7);
    periods.push({ from, to: addDays(next, -1) });
    from = next;
  }
  return periods;
}

const add = (map, key, value) => map.set(key, (map.get(key) || 0) + value);
const round = (value) => Math.round(value * 10) / 10;

/**
 * What one person can do and is planned to do in each period.
 *
 * Available: hours of the schedule on working days, without holidays and absences (half days count half).
 * Planned: the open hours of a task are spread evenly over the working days until its deadline, starting today; late tasks count today.
 * An allocation reserves its hours per week, spread over the working days. For a project with both, the larger one counts,
 * because the tasks are what the reserved time is for.
 */
export function planPerson({ periods, today, schedule, holidays, away, tasks, allocations }) {
  const [first, last] = [periods[0].from, periods.at(-1).to];
  const hoursOn = new Map(workdaysIn(first, last, schedule, holidays).map((day) => [day, schedule.hoursPerDay]));
  for (const { startsOn, endsOn, part, effect } of away) {
    if (effect === 'REMOTE') continue;
    for (const day of daysBetween(startsOn < first ? first : startsOn, endsOn > last ? last : endsOn)) if (hoursOn.has(day)) hoursOn.set(day, hoursOn.get(day) * WORKING_SHARE[part]);
  }

  // project ('' for none) -> day -> hours
  const byTasks = new Map();
  const byAllocation = new Map();
  const daysOf = (map, project) => { if (!map.has(project)) map.set(project, new Map()); return map.get(project); };
  for (const { projectId, deadline, openHours } of tasks) {
    const end = deadline && deadline > today ? deadline : today;
    const possible = workdaysIn(today, end, schedule, holidays);
    const days = possible.length ? possible : [today];
    for (const day of days) add(daysOf(byTasks, projectId || ''), day, openHours / days.length);
  }
  for (const { projectId, hoursPerWeek, startsOn, endsOn } of allocations) {
    for (const day of workdaysIn(startsOn < first ? first : startsOn, endsOn > last ? last : endsOn, schedule, holidays)) add(daysOf(byAllocation, projectId), day, hoursPerWeek / schedule.weekdays.length);
  }

  return periods.map(({ from, to }) => {
    const sum = (days) => { let total = 0; for (const [day, hours] of days || []) if (day >= from && day <= to) total += hours; return total; };
    const projects = [...new Set([...byTasks.keys(), ...byAllocation.keys()])]
      .map((id) => ({ projectId: id || null, hours: round(Math.max(sum(byTasks.get(id)), sum(byAllocation.get(id)))) })).filter(({ hours }) => hours > 0);
    const available = round(sum(hoursOn));
    const planned = round(projects.reduce((total, { hours }) => total + hours, 0));
    return { from, to, available, planned, remaining: round(available - planned), load: available ? Math.round((planned / available) * 100) : planned ? null : 0, projects };
  });
}

export const OVERLOADED_ABOVE = 100;
export const UNDERUSED_BELOW = 50;
/** `load` is null when there is work but no time at all. */
export const stateOf = ({ load, available }) => (load === null || load > OVERLOADED_ABOVE ? 'OVERLOADED' : !available ? 'AWAY' : load < UNDERUSED_BELOW ? 'UNDERUSED' : 'BALANCED');
