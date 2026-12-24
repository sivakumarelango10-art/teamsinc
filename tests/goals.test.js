import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTestDatabase } from './helpers/testDatabase.js';
import { startTestApi } from './helpers/testApi.js';
import { remindOfGoals } from '../server/services/goalService.js';
import { healthOfGoal, progressOfGoal, progressOfResult } from '../server/utils/goalProgress.js';
import { addDays, todayIn } from '../server/utils/workdays.js';
import { transaction } from '../server/db.js';

describe('Progress of goals', () => {
  const percent = (result) => progressOfResult(result).percent;
  it('measures each kind from what is recorded', () => {
    assert.equal(percent({ kind: 'NUMERIC', start: 100, target: 200, current: 150 }), 50);
    assert.equal(percent({ kind: 'NUMERIC', start: 80, target: 20, current: 50 }), 50, 'a value can go down');
    assert.equal(percent({ kind: 'NUMERIC', start: 0, target: 1000, current: 999 }), 99, 'nearly done is not done');
    assert.equal(percent({ kind: 'NUMERIC', start: 0, target: 10, current: 25 }), 100);
    assert.equal(percent({ kind: 'STEPS', steps: [{ isDone: true }, { isDone: false }, { isDone: false }] }), 33);
    assert.equal(percent({ kind: 'TASKS', work: { completed: 3, total: 4 } }), 75);
    assert.equal(percent({ kind: 'PROJECT', work: { completed: 0, total: 0 } }), 0, 'a project without tasks is not done');
  });
  it('weighs the key results', () => assert.equal(progressOfGoal([{ percent: 100, weight: 3 }, { percent: 0, weight: 1 }]), 75));
  it('says why a goal is at risk', () => {
    const goal = { status: 'ACTIVE', startsOn: '2026-01-01', targetOn: '2026-04-11', results: [1] };
    assert.equal(healthOfGoal({ ...goal, progress: 50 }, '2026-02-20').state, 'ON_TRACK');
    assert.deepEqual(healthOfGoal({ ...goal, progress: 10 }, '2026-02-20').reasons, ['50% of the time is used, 10% is reached']);
    assert.equal(healthOfGoal({ ...goal, progress: 90 }, '2026-05-01').state, 'OFF_TRACK');
  });
});

describe('Goals', () => {
  let t, api, founder, admin, lead, member, outsider, department, project;
  const today = todayIn('Asia/Kolkata');
  before(async () => {
    t = await useTestDatabase();
    api = await startTestApi();
    [founder, admin, lead, member, outsider] = await Promise.all([t.createUser('Boss', 'FOUNDER'), t.createUser('Asha', 'ADMIN'), t.createUser('Lead'), t.createUser('Mina'), t.createUser('Outsider')]);
    department = (await t.query("INSERT INTO public.departments (name, manager_id) VALUES ('Backend', $1) RETURNING id", [lead.id])).rows[0].id;
    for (const person of [lead, member]) await t.query('INSERT INTO public.department_members (department_id, user_id) VALUES ($1, $2)', [department, person.id]);
    project = (await t.query("INSERT INTO public.projects (name, owner_id) VALUES ('Orbit', $1) RETURNING id", [founder.id])).rows[0].id;
  });
  after(() => api.close());
  const send = (user, method, path, body) => api.request(user, method, `/api/v1/goals${path}`, body);
  const create = (user, values) => send(user, 'POST', '', { title: 'Ship faster', startsOn: today, targetOn: addDays(today, 60), ...values });
  const addTask = async (person, status, inProject = null) => (await t.query("INSERT INTO public.tasks (title, status, assigned_to, assigned_by, deadline, project_id) VALUES ('Build it', $1, $2, $3, now(), $4) RETURNING id", [status, person.id, founder.id, inProject])).rows[0].id;

  it('lets each person set goals only where they lead', async () => {
    const cases = [
      [member, { level: 'ORGANIZATION' }, 403], [lead, { level: 'ORGANIZATION' }, 403], [admin, { level: 'ORGANIZATION' }, 201], [member, { level: 'DEPARTMENT', departmentId: department }, 403], [lead, { level: 'DEPARTMENT', departmentId: department }, 201],
      [lead, { level: 'TEAM', projectId: project }, 403], [founder, { level: 'TEAM', projectId: project }, 201], [member, { level: 'INDIVIDUAL' }, 201], [member, { level: 'INDIVIDUAL', ownerId: outsider.id }, 403], [lead, { level: 'INDIVIDUAL', ownerId: member.id }, 201],
      [lead, { level: 'INDIVIDUAL', ownerId: outsider.id }, 403], [member, { level: 'INDIVIDUAL', targetOn: addDays(today, -1) }, 400]
    ];
    for (const [user, values, status] of cases) assert.equal((await create(user, values)).status, status, `${user.full_name} ${JSON.stringify(values)}`);
    await t.query('DELETE FROM public.goals');
  });

  it('shows private and department goals to the right people only', async () => {
    const open = (await create(member, { level: 'INDIVIDUAL', title: 'Learn Rust', visibility: 'PRIVATE' })).body.goal;
    await create(lead, { level: 'DEPARTMENT', title: 'Fewer outages', departmentId: department, visibility: 'DEPARTMENT' });
    const seen = async (user) => (await send(user, 'GET', '')).body.goals.map(({ title }) => title).sort();
    assert.deepEqual(await seen(member), ['Fewer outages', 'Learn Rust']);
    assert.deepEqual(await seen(lead), ['Fewer outages', 'Learn Rust'], 'the manager of the owner');
    assert.deepEqual(await seen(admin), ['Fewer outages']);
    assert.deepEqual(await seen(outsider), []);
    assert.equal((await send(outsider, 'GET', `/${open.id}`)).status, 404);
    assert.equal((await send(outsider, 'POST', `/${open.id}/checkins`, { confidence: 'LOW' })).status, 404);
    for (const table of ['goals', 'key_results', 'goal_checkins', 'key_result_updates']) assert.equal((await t.as(outsider, `SELECT 1 FROM public.${table}`)).rows.length, 0, table);
    await assert.rejects(t.as(member, "UPDATE public.goals SET status = 'COMPLETED', closed_at = now()"), /permission denied/);
    await t.query('DELETE FROM public.goals');
  });

  it('connects goals only upwards', async () => {
    const top = (await create(admin, { level: 'ORGANIZATION' })).body.goal;
    const below = (await create(lead, { level: 'DEPARTMENT', departmentId: department, parentId: top.id })).body.goal;
    assert.equal((await create(admin, { level: 'ORGANIZATION', parentId: below.id })).status, 400);
    assert.equal((await send(admin, 'GET', `/${top.id}`)).body.goal.children[0].id, below.id);
    await t.query('DELETE FROM public.goals');
  });

  it('follows tasks and does not call a goal reached before they are done', async () => {
    const [mine, hidden] = [await addTask(member, 'COMPLETED', project), await addTask(outsider, 'TODO', project)];
    const { goal } = (await create(member, { level: 'INDIVIDUAL', results: [{ title: 'My work', kind: 'TASKS', taskIds: [mine] }] })).body;
    assert.equal(goal.progress, 100);
    assert.equal((await send(member, 'POST', `/${goal.id}/results`, { title: 'Other work', kind: 'TASKS', taskIds: [hidden] })).status, 400, 'a task of somebody else');
    const byProject = (await send(member, 'POST', `/${goal.id}/results`, { title: 'Orbit is built', kind: 'PROJECT', projectId: project })).body.goal;
    assert.equal(byProject.progress, 75);
    assert.match(byProject.results[1].method, /tasks of Orbit/);
    assert.equal((await send(member, 'PUT', `/${goal.id}/results/${byProject.results[1].id}/value`, { value: 100 })).status, 409, 'nobody can type a figure that comes from tasks');
    const refused = await send(member, 'POST', `/${goal.id}/status`, { status: 'COMPLETED' });
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /Orbit is built/);
    await t.query("UPDATE public.tasks SET status = 'COMPLETED' WHERE id = $1", [hidden]);
    assert.equal((await send(member, 'POST', `/${goal.id}/status`, { status: 'COMPLETED' })).status, 200);
    await t.query("UPDATE public.tasks SET status = 'TODO' WHERE id = $1", [hidden]);
    assert.equal((await send(member, 'GET', `/${goal.id}`)).body.goal.progress, 100, 'the figure of the day it was closed');
    assert.equal((await send(member, 'POST', `/${goal.id}/checkins`, { confidence: 'HIGH' })).status, 409);
    assert.equal((await create(member, { level: 'INDIVIDUAL' })).body.goal.progress, 0);
    await t.query('DELETE FROM public.goals');
  });

  it('keeps every change and check-in, and tells the leader about a blocker', async () => {
    const { goal } = (await create(lead, { level: 'INDIVIDUAL', ownerId: member.id, results: [{ title: 'Response time', kind: 'NUMERIC', start: 900, target: 300, unit: 'ms' }, { title: 'Steps', kind: 'STEPS', steps: ['Measure', 'Fix'] }] })).body;
    const [speed, steps] = goal.results;
    assert.equal((await send(outsider, 'PUT', `/${goal.id}/results/${speed.id}/value`, { value: 300 })).status, 403);
    const updated = (await send(member, 'PUT', `/${goal.id}/results/${speed.id}/value`, { value: 600, note: 'New index' })).body.goal;
    assert.equal(updated.progress, 25);
    assert.deepEqual([updated.updates[0].before, updated.updates[0].after], ['900 ms of 300 ms', '600 ms of 300 ms']);
    const checked = (await send(member, 'POST', `/${goal.id}/checkins`, { confidence: 'LOW', blockers: 'No test server', progress: 100, results: [{ id: steps.id, done: [0] }] })).body.goal;
    assert.equal(checked.checkins[0].progress, 50, 'worked out, not taken from the person');
    assert.equal(checked.health.state, 'AT_RISK');
    assert.equal((await t.query("SELECT 1 FROM public.collaboration_notifications WHERE recipient_id = $1 AND type = 'GOAL_NEEDS_HELP'", [lead.id])).rows.length, 1);
    const { summary } = (await send(founder, 'GET', '')).body;
    assert.deepEqual([summary.active, summary.atRisk, summary.people[0].name, summary.people[0].progress], [1, 1, 'Mina', 50]);
  });

  it('reminds the owner once', async () => {
    await t.query("UPDATE public.goals SET target_on = CURRENT_DATE + 2");
    assert.equal(await transaction(remindOfGoals), 1);
    assert.equal(await transaction(remindOfGoals), 0);
  });

  it('refuses to delete the goal of somebody else', async () => {
    const [goal] = (await send(member, 'GET', '')).body.goals;
    assert.equal((await send(member, 'DELETE', `/${goal.id}`)).status, 403, 'the owner did not create it');
    assert.equal((await send(lead, 'DELETE', `/${goal.id}`)).status, 200);
  });
});
