import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTestDatabase } from './helpers/testDatabase.js';
import { startTestApi } from './helpers/testApi.js';
import { periodsFrom, planPerson, stateOf } from '../server/utils/capacity.js';
import { addDays, mondayOf, todayIn } from '../server/utils/workdays.js';
import { remindOfLongTimers } from '../server/services/timeService.js';
import { transaction } from '../server/db.js';

const today = todayIn('Asia/Kolkata');
const lastWeek = addDays(mondayOf(today), -7);
const HOUR = 3600;

describe('Capacity calculation', () => {
  const schedule = { weekdays: [1, 2, 3, 4, 5], hoursPerDay: 8 };
  const base = { periods: periodsFrom('2027-03-03', 2), today: '2027-03-01', schedule, holidays: new Set(), away: [], tasks: [], allocations: [] };

  it('starts weeks on Monday and months on the first', () => {
    assert.deepEqual(base.periods, [{ from: '2027-03-01', to: '2027-03-07' }, { from: '2027-03-08', to: '2027-03-14' }]);
    assert.deepEqual(periodsFrom('2027-01-31', 2, 'month'), [{ from: '2027-01-01', to: '2027-01-31' }, { from: '2027-02-01', to: '2027-02-28' }]);
  });
  it('takes holidays and leave away, but not a day at home', () => {
    const [week] = planPerson({ ...base, holidays: new Set(['2027-03-01']), away: [
      { startsOn: '2027-03-02', endsOn: '2027-03-02', part: 'FULL', effect: 'AWAY' }, { startsOn: '2027-03-03', endsOn: '2027-03-03', part: 'MORNING', effect: 'AWAY' }, { startsOn: '2027-03-04', endsOn: '2027-03-05', part: 'FULL', effect: 'REMOTE' }] });
    assert.equal(week.available, 20);
  });
  it('spreads open task hours until the deadline and puts late ones on today', () => {
    const plan = planPerson({ ...base, tasks: [{ projectId: 'a', deadline: '2027-03-12', openHours: 20 }, { projectId: null, deadline: '2027-02-01', openHours: 5 }] });
    assert.deepEqual(plan.map(({ planned }) => planned), [15, 10]);
    assert.equal(plan[0].remaining, 25);
  });
  it('counts the larger of reserved time and tasks for one project', () => {
    const plan = planPerson({ ...base, tasks: [{ projectId: 'a', deadline: '2027-03-05', openHours: 30 }], allocations: [{ projectId: 'a', hoursPerWeek: 10, startsOn: '2027-03-01', endsOn: '2027-03-31' }, { projectId: 'b', hoursPerWeek: 20, startsOn: '2027-03-01', endsOn: '2027-03-31' }] });
    assert.deepEqual(plan.map(({ planned }) => planned), [50, 30]);
    assert.deepEqual(plan.map(stateOf), ['OVERLOADED', 'BALANCED']);
    assert.equal(stateOf({ load: null, available: 0 }), 'OVERLOADED');
  });
});

describe('Time tracking and planning', () => {
  let t, api, founder, admin, lead, member, outsider, project, secret, department;
  const task = {};
  before(async () => {
    t = await useTestDatabase();
    api = await startTestApi();
    [founder, admin, lead, member, outsider] = await Promise.all([t.createUser('Boss', 'FOUNDER'), t.createUser('Asha', 'ADMIN'), t.createUser('Lead'), t.createUser('Mina'), t.createUser('Outsider')]);
    department = (await t.query("INSERT INTO public.departments (name, manager_id) VALUES ('Design', $1) RETURNING id", [lead.id])).rows[0].id;
    for (const person of [lead, member]) await t.query('INSERT INTO public.department_members (department_id, user_id) VALUES ($1, $2)', [department, person.id]);
    for (const name of ['Website', 'Secret']) {
      const { id } = (await t.query('INSERT INTO public.projects (name, owner_id) VALUES ($1, $2) RETURNING id', [name, founder.id])).rows[0];
      if (name === 'Website') project = id; else secret = id;
    }
    await t.query('INSERT INTO public.project_members (project_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [project, member.id]);
    const add = async (title, to, estimate, projectId) => (await t.query(
      "INSERT INTO public.tasks (title, assigned_to, assigned_by, deadline, estimated_hours, project_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id", [title, to.id, founder.id, addDays(today, 4), estimate, projectId])).rows[0].id;
    task.mine = await add('Draw the page', member, 10, project);
    task.other = await add('Hidden work', outsider, null, secret);
  });
  after(() => api.close());
  const time = (user, method, path, body) => api.request(user, method, `/api/v1/time${path}`, body);
  const plan = (user, method, path, body) => api.request(user, method, `/api/v1/capacity${path}`, body);
  const entry = (values) => ({ workDate: lastWeek, seconds: 2 * HOUR, taskId: task.mine, description: 'Sketches', ...values });
  const decide = async (user, requestId, decision) => {
    const { stageId } = (await api.request(user, 'GET', `/api/v1/requests/${requestId}`)).body.request;
    return api.request(user, 'POST', `/api/v1/requests/${requestId}/decision`, { decision, note: 'Please check', stageId });
  };

  it('has one timer per person that pauses, goes on and stops', async () => {
    const started = await Promise.all([1, 2].map(() => time(member, 'POST', '/timer', { taskId: task.mine })));
    assert.deepEqual(started.map(({ status }) => status).sort(), [201, 409]);
    await t.query("UPDATE public.time_entries SET running_since = now() - interval '30 minutes' WHERE profile_id = $1", [member.id]);
    const paused = await time(member, 'POST', '/timer/pause');
    assert.equal(paused.body.timer.timer, 'PAUSED');
    assert.ok(Math.abs(paused.body.timer.seconds - 1800) < 5);
    assert.equal((await time(member, 'POST', '/timer/pause')).status, 409);
    await time(member, 'POST', '/timer/resume');
    const stopped = await time(member, 'POST', '/timer/stop');
    assert.equal(stopped.body.timer, null);
    assert.ok(stopped.body.entry.seconds >= 1800);
    assert.equal((await time(member, 'POST', '/timer/stop')).status, 409);
    const { rows: [saved] } = await t.query('SELECT project_id FROM public.time_entries WHERE profile_id = $1', [member.id]);
    assert.equal(saved.project_id, project, 'the task brings its project');
    await t.query('DELETE FROM public.time_entries');
  });

  it('refuses hidden tasks, impossible times and entries of others', async () => {
    assert.equal((await time(member, 'POST', '/timer', { taskId: task.other })).status, 404);
    assert.equal((await time(member, 'POST', '/entries', entry({ projectId: secret, taskId: null }))).status, 404);
    for (const wrong of [{ seconds: 0 }, { seconds: 90_000 }, { workDate: addDays(today, 1) }, { workDate: '' }]) assert.equal((await time(member, 'POST', '/entries', entry(wrong))).status, 400, JSON.stringify(wrong));
    const { body: { id } } = await time(member, 'POST', '/entries', entry({ seconds: 20 * HOUR }));
    assert.equal((await time(member, 'POST', '/entries', entry({ seconds: 5 * HOUR }))).status, 400, 'more than 24 hours');
    assert.equal((await time(outsider, 'PUT', `/entries/${id}`, entry({ taskId: null }))).status, 404);
    assert.equal((await time(outsider, 'DELETE', `/entries/${id}`)).status, 404);
    assert.equal((await time(admin, 'DELETE', `/entries/${id}`)).status, 404, 'an Admin sees time but does not change it');
    assert.equal((await time(member, 'PUT', `/entries/${id}`, entry({ seconds: 3 * HOUR }))).status, 200);
    await assert.rejects(t.as(member, 'UPDATE public.time_entries SET seconds = 1'), /permission denied/);
  });

  it('closes a week that was sent, and keeps every later change', async () => {
    assert.equal((await time(outsider, 'POST', '/week/submit', { week: lastWeek })).status, 400, 'nothing recorded');
    const sent = await time(member, 'POST', '/week/submit', { week: addDays(lastWeek, 3) });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.deepEqual([sent.body.sheet.status, sent.body.sheet.seconds], ['SUBMITTED', 3 * HOUR]);
    const [{ id }] = sent.body.entries;
    assert.equal((await time(member, 'PUT', `/entries/${id}`, entry())).status, 409);
    assert.equal((await time(member, 'DELETE', `/entries/${id}`)).status, 409);
    assert.equal((await time(member, 'POST', '/entries', entry())).status, 409);
    assert.equal((await time(member, 'POST', '/week/submit', { week: lastWeek })).status, 409);

    // Asked for changes: the week opens, and sending it again continues the same request.
    const { requestId } = sent.body.sheet;
    assert.equal((await decide(member, requestId, 'APPROVE')).status, 403);
    assert.equal((await decide(lead, requestId, 'REQUEST_CHANGES')).status, 200);
    assert.equal((await time(member, 'PUT', `/entries/${id}`, entry({ seconds: 4 * HOUR }))).status, 200);
    const again = (await time(member, 'POST', '/week/submit', { week: lastWeek })).body.sheet;
    assert.deepEqual([again.status, again.seconds, again.requestId], ['SUBMITTED', 4 * HOUR, requestId]);
    await decide(lead, requestId, 'APPROVE');

    // Approved: a correction needs a decision, and the change is on record.
    assert.equal((await time(member, 'POST', '/week/reopen', { week: lastWeek })).status, 400, 'a reason is needed');
    const asked = (await time(member, 'POST', '/week/reopen', { week: lastWeek, reason: 'Wrong day' })).body.sheet;
    assert.equal(asked.status, 'APPROVED');
    assert.equal((await time(member, 'POST', '/week/reopen', { week: lastWeek, reason: 'Again' })).status, 409);
    assert.equal((await time(member, 'DELETE', `/entries/${id}`)).status, 409);
    await decide(lead, asked.requestId, 'APPROVE');
    await time(member, 'PUT', `/entries/${id}`, entry({ workDate: addDays(lastWeek, 1), seconds: 4 * HOUR }));
    const week = (await time(lead, 'GET', `/week?sheet=${asked.id}`)).body;
    assert.equal(week.sheet.status, 'CORRECTION');
    assert.equal(week.person.id, member.id);
    assert.deepEqual(week.changes.map(({ action, before, after: next }) => [action, before.seconds, next.seconds, next.day]), [['UPDATE', 4 * HOUR, 4 * HOUR, addDays(lastWeek, 1)], ['UPDATE', 3 * HOUR, 4 * HOUR, lastWeek]]);
    assert.equal((await time(outsider, 'GET', `/week?sheet=${asked.id}`)).status, 404);
    assert.equal((await time(outsider, 'GET', `/week?person=${member.id}&week=${lastWeek}`)).body.entries.length, 0);
  });

  it('lets a person take back a week nobody decided', async () => {
    await time(outsider, 'POST', '/entries', entry({ taskId: task.other }));
    await time(outsider, 'POST', '/week/submit', { week: lastWeek });
    assert.equal((await time(outsider, 'POST', '/week/reopen', { week: lastWeek })).body.sheet.status, 'WITHDRAWN');
    assert.equal((await time(outsider, 'POST', '/week/submit', { week: lastWeek })).body.sheet.status, 'SUBMITTED');
  });

  it('reports hours only to the person, their manager, Admins and the Founder', async () => {
    const report = async (user, extra = '') => (await time(user, 'GET', `/report?from=${lastWeek}&to=${addDays(lastWeek, 6)}${extra}`)).body;
    assert.equal((await report(admin)).totals.seconds, 6 * HOUR);
    assert.equal((await report(lead)).totals.seconds, 4 * HOUR);
    assert.equal((await report(member)).totals.seconds, 4 * HOUR);
    assert.equal((await report(admin, `&department=${department}`)).totals.seconds, 4 * HOUR);
    const [row] = (await report(member)).tasks;
    assert.deepEqual([row.title, row.estimatedHours, row.totalSeconds], ['Draw the page', 10, 4 * HOUR]);
    assert.equal((await time(admin, 'GET', '/report?from=2020-01-01&to=2026-01-01')).status, 400);
  });

  it('plans hours from estimates, recorded time, reservations and leave', async () => {
    const wish = { projectId: project, profileId: member.id, hoursPerWeek: 20, startsOn: today, endsOn: addDays(today, 60) };
    assert.equal((await plan(member, 'POST', '/allocations', wish)).status, 403);
    const { body: { id } } = await plan(admin, 'POST', '/allocations', wish);
    assert.ok(id);
    const all = (await plan(admin, 'GET', '/?count=8')).body;
    const mina = all.people.find((person) => person.id === member.id);
    assert.deepEqual([mina.periods[3].available, mina.periods[3].planned, mina.periods[3].state], [40, 20, 'BALANCED']);
    for (const person of [founder, admin, lead, member, outsider]) assert.ok(all.people.some(({ id: other }) => other === person.id));
    assert.equal(all.people.find((person) => person.id === outsider.id).withoutEstimate, 1);

    assert.deepEqual((await plan(lead, 'GET', '/')).body.people.map(({ full_name: name }) => name), ['Lead', 'Mina'], 'the manager sees the department');
    assert.deepEqual((await plan(outsider, 'GET', '/')).body.people.map(({ full_name: name }) => name), ['Outsider']);

    const people = (await plan(admin, 'GET', `/suggestions?hours=10&until=${addDays(today, 20)}`)).body.people;
    const [mine, free] = ['Mina', 'Lead'].map((wanted) => people.find(({ name }) => name === wanted));
    assert.ok(mine.freeHours < free.freeHours, 'the busiest comes later');
    assert.ok(people.indexOf(free) < people.indexOf(mine));
    assert.equal((await plan(lead, 'DELETE', `/allocations/${id}`)).status, 403);
    assert.equal((await plan(founder, 'DELETE', `/allocations/${id}`)).status, 200);
  });

  it('warns about work that is due while somebody is away', async () => {
    await t.query("INSERT INTO public.leaves (profile_id, category_id, starts_on, ends_on, days, basis, status) SELECT $1, id, $2, $2, 1, '{}', 'APPROVED' FROM public.leave_categories WHERE name = 'Sick leave'", [member.id, addDays(today, 4)]);
    const conflict = (await plan(admin, 'GET', '/')).body.conflicts.find(({ type }) => type === 'DUE_WHILE_AWAY');
    assert.equal(conflict.task, 'Draw the page');
    assert.ok(!JSON.stringify((await plan(lead, 'GET', '/')).body).includes('Sick'));
  });

  it('keeps the estimate of a task with the people who may change its details', async () => {
    await assert.rejects(t.as(member, `UPDATE public.tasks SET estimated_hours = 99 WHERE id = '${task.mine}'`), /Only Administrators/);
    await t.as(admin, `UPDATE public.tasks SET estimated_hours = 12 WHERE id = '${task.mine}'`);
  });

  it('reminds once about a timer that runs for very long', async () => {
    await time(lead, 'POST', '/timer', {});
    await t.query("UPDATE public.time_entries SET running_since = now() - interval '11 hours' WHERE timer IS NOT NULL");
    assert.equal(await transaction(remindOfLongTimers), 1);
    assert.equal(await transaction(remindOfLongTimers), 0);
    assert.equal((await time(lead, 'GET', '/timer')).body.timer.timer, 'RUNNING', 'it is not stopped by itself');
  });
});
