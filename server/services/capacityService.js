/** Who has time, who has too much, and what is planned for each project. Figures of people follow visiblePeople(). */
import { query, readAs, transaction } from '../db.js';
import { planPerson, periodsFrom, stateOf } from '../utils/capacity.js';
import { readChoice, readDay, readId, readNumber } from '../utils/fields.js';
import { httpError } from '../utils/httpError.js';
import { addDays } from '../utils/workdays.js';
import { workspaceToday } from './leaveService.js';
import { isManager, notify, record, visiblePeople } from './workspaceService.js';

const OPEN_TASKS = "t.status NOT IN ('COMPLETED', 'CANCELLED')";

/** Plans every visible person over the coming weeks or months. */
export async function getCapacity(user, { from, count, unit: wantedUnit, department } = {}) {
  const today = await workspaceToday();
  const unit = readChoice(wantedUnit, ['week', 'month'], 'The period', 'week');
  const periods = periodsFrom(readDay(from, 'The first day') || today, readNumber(count, 'The number of periods', { min: 1, max: unit === 'month' ? 6 : 13, whole: true, fallback: unit === 'month' ? 3 : 6 }), unit);
  const [first, last] = [periods[0].from, periods.at(-1).to];
  const departmentId = readId(department, 'The department');
  const people = (await visiblePeople(user)).filter(({ departments }) => !departmentId || departments.some(({ id }) => id === departmentId));
  const ids = people.map(({ id }) => id);

  const [schedules, holidays, away, tasks, allocations, visibleTasks] = await Promise.all([
    query('SELECT profile_id AS "profileId", weekdays, hours_per_day::float AS "hoursPerDay" FROM public.work_schedules WHERE profile_id IS NULL OR profile_id = ANY($1::uuid[])', [ids]),
    query('SELECT day::text FROM public.holidays WHERE day BETWEEN $1 AND $2', [first < today ? first : today, last]),
    query(`SELECT l.profile_id AS "profileId", l.starts_on::text AS "startsOn", l.ends_on::text AS "endsOn", l.part, c.effect FROM public.leaves l JOIN public.leave_categories c ON c.id = l.category_id
      WHERE l.status IN ('APPROVED', 'WITHDRAWAL_REQUESTED') AND l.profile_id = ANY($1::uuid[]) AND l.starts_on <= $3 AND l.ends_on >= $2`, [ids, first, last]),
    query(`SELECT t.id, t.title, t.assigned_to AS "profileId", t.project_id AS "projectId", t.deadline::date::text AS deadline, t.estimated_hours::float AS estimate,
        COALESCE((SELECT sum(e.seconds) FROM public.time_entries e WHERE e.task_id = t.id), 0)::float / 3600 AS recorded
      FROM public.tasks t WHERE ${OPEN_TASKS} AND t.assigned_to = ANY($1::uuid[])`, [ids]),
    query(`SELECT a.id, a.profile_id AS "profileId", a.project_id AS "projectId", a.hours_per_week::float AS "hoursPerWeek", a.starts_on::text AS "startsOn", a.ends_on::text AS "endsOn"
      FROM public.project_allocations a WHERE a.profile_id = ANY($1::uuid[]) AND a.starts_on <= $3 AND a.ends_on >= $2`, [ids, first, last]),
    readAs(user, (run) => run(`SELECT t.id FROM public.tasks t WHERE ${OPEN_TASKS}`))
  ].map((promise) => promise.then((result) => result.rows || result)));

  const standard = schedules.find(({ profileId }) => !profileId);
  const free = new Set(holidays.map(({ day }) => day));
  const of = (rows, id) => rows.filter(({ profileId }) => profileId === id);
  const mayOpen = new Set(visibleTasks.map(({ id }) => id));
  const projectIds = [...new Set([...tasks, ...allocations].map(({ projectId }) => projectId).filter(Boolean))];
  const { rows: names } = await query('SELECT x.id, x.name, x.owner_id AS "ownerId" FROM public.projects x WHERE x.id = ANY($1::uuid[]) ORDER BY x.name', [projectIds]);

  const conflicts = [];
  const planned = people.map((person) => {
    const own = of(tasks, person.id);
    const absences = of(away, person.id);
    const plan = planPerson({
      periods, today, schedule: schedules.find(({ profileId }) => profileId === person.id) || standard, holidays: free, away: absences,
      tasks: own.filter(({ estimate }) => estimate).map((task) => ({ ...task, openHours: Math.max(0, task.estimate - task.recorded) })), allocations: of(allocations, person.id)
    }).map((period) => ({ ...period, state: stateOf(period) }));
    for (const { from: start, state, planned: hours, available } of plan) {
      if (state === 'OVERLOADED') conflicts.push({ type: 'OVERLOADED', personId: person.id, person: person.full_name, day: start, unit, hours, available });
    }
    for (const task of own) {
      const absence = absences.find(({ startsOn, endsOn, effect }) => effect !== 'REMOTE' && task.deadline && startsOn <= task.deadline && endsOn >= task.deadline);
      if (absence) conflicts.push({ type: 'DUE_WHILE_AWAY', personId: person.id, person: person.full_name, day: task.deadline, taskId: mayOpen.has(task.id) ? task.id : null, task: mayOpen.has(task.id) ? task.title : 'A task you cannot open' });
    }
    return { ...person, periods: plan, openTasks: own.length, withoutEstimate: own.filter(({ estimate }) => !estimate).length };
  });

  const projects = names.map(({ ownerId, ...project }) => ({
    ...project, canPlan: isManager(user) || ownerId === user.id,
    periods: periods.map((_, index) => Math.round(planned.reduce((sum, person) => sum + (person.periods[index].projects.find(({ projectId }) => projectId === project.id)?.hours || 0), 0) * 10) / 10),
    people: planned.filter((person) => person.periods.some((period) => period.projects.some(({ projectId }) => projectId === project.id))).map(({ id, full_name: name }) => ({ id, full_name: name })),
    // People who are over their time in a period in which they work on this project.
    overloaded: planned.filter((person) => person.periods.some((period) => period.state === 'OVERLOADED' && period.projects.some(({ projectId }) => projectId === project.id))).map(({ full_name: name }) => name)
  }));
  return { today, unit, periods, people: planned, projects, conflicts: conflicts.sort((a, b) => a.day.localeCompare(b.day)), allocations, canPlanAll: isManager(user) };
}

/** People with the most free time until a day, for a task of so many hours. Uses only recorded schedules, leave, estimates and allocations. */
export async function suggestPeople(user, { hours, until, department } = {}) {
  const today = await workspaceToday();
  const end = readDay(until, 'The deadline') || addDays(today, 13);
  if (end < today) throw httpError(400, 'The deadline is in the past.');
  const weeks = Math.min(13, Math.ceil((Date.parse(end) - Date.parse(today)) / 604_800_000) + 1);
  const needed = readNumber(hours, 'The hours', { min: 0.5, max: 2000 });
  const { people } = await getCapacity(user, { count: weeks, department });
  return people.map(({ id, full_name: name, departments, periods, withoutEstimate }) => {
    const usable = periods.filter(({ from }) => from <= end);
    const free = Math.round(usable.reduce((sum, { remaining }) => sum + Math.max(0, remaining), 0) * 10) / 10;
    return { id, name, departments: departments.map((entry) => entry.name), freeHours: free, busiestLoad: Math.max(...usable.map(({ load }) => load ?? 999)), tasksWithoutEstimate: withoutEstimate, fits: needed === null ? null : free >= needed };
  }).sort((a, b) => b.freeHours - a.freeHours);
}

// ---------------------------------------------------------------------------
// Allocations
// ---------------------------------------------------------------------------
async function requirePlanner(client, user, projectId) {
  const { rows: [project] } = await client.query('SELECT id, name, owner_id FROM public.projects WHERE id = $1', [projectId]);
  if (!project) throw httpError(404, 'This project does not exist.');
  if (!isManager(user) && project.owner_id !== user.id) throw httpError(403, 'Only the Founder, Admins and the owner of the project can reserve time.');
  return project;
}

export async function saveAllocation(user, id, input) {
  const values = [
    readId(input.projectId, 'The project', { required: true }), readId(input.profileId, 'The person', { required: true }),
    readNumber(input.hoursPerWeek, 'The hours per week', { min: 0.5, max: 168, required: true }), readDay(input.startsOn, 'The first day', { required: true }), readDay(input.endsOn, 'The last day', { required: true })
  ];
  const [projectId, profileId, hours, startsOn, endsOn] = values;
  if (endsOn < startsOn) throw httpError(400, 'The last day is before the first one.');
  return transaction(async (client) => {
    const project = await requirePlanner(client, user, projectId);
    if (!(await client.query('SELECT 1 FROM public.profiles WHERE id = $1 AND is_active', [profileId])).rows.length) throw httpError(404, 'This person does not exist.');
    if (id) {
      const { rows: [old] } = await client.query('SELECT project_id FROM public.project_allocations WHERE id = $1 FOR UPDATE', [readId(id, 'The reservation', { required: true })]);
      if (!old) throw httpError(404, 'This reservation does not exist.');
      await requirePlanner(client, user, old.project_id);
    }
    const { rows: [saved] } = id
      ? await client.query('UPDATE public.project_allocations SET project_id = $1, profile_id = $2, hours_per_week = $3, starts_on = $4, ends_on = $5 WHERE id = $6 RETURNING id', [...values, id])
      : await client.query('INSERT INTO public.project_allocations (project_id, profile_id, hours_per_week, starts_on, ends_on, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', [...values, user.id]);
    await record(client, user, id ? 'allocation.changed' : 'allocation.created', 'project', projectId, { profileId, hours, startsOn, endsOn });
    await notify(client, { to: profileId, from: user.id, kind: 'capacity', type: 'ALLOCATION', title: 'Time was reserved for a project', message: `${user.full_name} planned ${hours} hours a week for "${project.name}" from ${startsOn} to ${endsOn}.`, link: '/capacity', referenceId: projectId });
    return saved.id;
  });
}

export const deleteAllocation = (user, id) => transaction(async (client) => {
  const { rows: [row] } = await client.query('SELECT project_id FROM public.project_allocations WHERE id = $1 FOR UPDATE', [readId(id, 'The reservation', { required: true })]);
  if (!row) throw httpError(404, 'This reservation does not exist.');
  await requirePlanner(client, user, row.project_id);
  await client.query('DELETE FROM public.project_allocations WHERE id = $1', [id]);
  await record(client, user, 'allocation.removed', 'project', row.project_id);
});
