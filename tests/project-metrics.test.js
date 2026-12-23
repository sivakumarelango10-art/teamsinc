import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPortfolio, buildTimeline, getProjectHealth, getWorkload, isPastDue, selectProjects, selectTasks, shiftDay, summarizeTasks, toCsv
} from '../src/utils/projectMetrics.js';
import { projectsApi } from '../src/api/projectsApi.js';

const NOW = new Date('2026-06-15T12:00:00');
const task = (over) => ({ id: 't', project_id: 'p1', status: 'TODO', deadline: '2026-06-20', assigned_to: 'u1', title: 'Task', priority: 'LOW', ...over });
const project = (over) => ({ id: 'p1', name: 'Alpha', status: 'ACTIVE', priority: 'LOW', owner_id: 'u9', start_date: '2026-06-01', due_date: '2026-06-30', ...over });

describe('Project metrics', () => {
  it('counts a due date until the end of that day', () => {
    assert.equal(isPastDue('2026-06-15', NOW), false);
    assert.equal(isPastDue('2026-06-14', NOW), true);
    assert.equal(isPastDue(null, NOW), false);
  });

  it('leaves cancelled tasks out of progress', () => {
    const rows = [task({ status: 'COMPLETED', deadline: '2026-01-01' }), task({ status: 'CANCELLED' }), task({ deadline: '2026-06-01' })];
    assert.deepEqual(summarizeTasks(rows, NOW), { total: 2, completed: 1, open: 1, overdue: 1, progress: 50 });
    assert.equal(summarizeTasks([], NOW).progress, 0);
  });

  it('explains project health', () => {
    const health = (p, rows) => getProjectHealth(project(p), summarizeTasks(rows, NOW), NOW);
    assert.equal(health({}, [task(), task({ status: 'COMPLETED' })]).key, 'ON_TRACK');
    assert.equal(health({}, [task({ deadline: '2026-06-01' }), task(), task()]).key, 'AT_RISK');
    assert.equal(health({ due_date: '2026-06-01' }, []).key, 'OFF_TRACK');
    assert.equal(health({ due_date: '2026-06-16' }, [task()]).reasons.length, 1, 'time is running ahead of the work');
    assert.equal(health({ status: 'COMPLETED', due_date: '2026-01-01' }, []).key, 'CLOSED');
  });

  it('filters and sorts projects', () => {
    const rows = buildPortfolio([
      project({ created_at: '2026-01-01' }),
      project({ id: 'p2', name: 'Beta', priority: 'URGENT', owner_id: 'u2', due_date: null, created_at: '2026-02-01' })
    ], [task()], NOW);
    const names = (options) => selectProjects(rows, options).map((p) => p.name);
    assert.deepEqual(names({}), ['Beta', 'Alpha']);
    assert.deepEqual(names({ sort: 'due' }), ['Alpha', 'Beta']);
    assert.deepEqual(names({ sort: 'priority' }), ['Beta', 'Alpha']);
    assert.deepEqual(names({ mineFor: 'u1' }), ['Alpha'], 'assigned work counts as mine');
    assert.deepEqual(names({ mineFor: 'u2' }), ['Beta']);
    assert.deepEqual(names({ search: ' bet ' }), ['Beta']);
  });

  it('filters tasks and measures workload', () => {
    const rows = [task({ title: 'Write docs' }), task({ assigned_to: 'u2', deadline: '2026-06-01' }), task({ assigned_to: 'u2' })];
    assert.equal(selectTasks(rows, { search: 'DOCS' }, NOW).length, 1);
    assert.equal(selectTasks(rows, { overdueOnly: true }, NOW).length, 1);
    assert.deepEqual(getWorkload(rows, NOW).map((r) => [r.userId, r.open, r.overdue]), [['u2', 2, 1], ['u1', 1, 0]]);
  });

  it('keeps timeline bars inside the scale', () => {
    const { rows, today } = buildTimeline([{ id: 1, start: '2026-06-01', end: '2026-06-30' }, { id: 2, end: '2026-06-30' }, { id: 3 }], NOW);
    assert.equal(rows.length, 2);
    for (const row of rows) assert.ok(row.left >= 0 && row.left + row.width <= 100.001);
    assert.ok(today > 40 && today < 60);
    assert.deepEqual(buildTimeline([], NOW).rows, []);
  });

  it('moves dates with the project start, across daylight saving changes', () => {
    assert.equal(shiftDay('2026-03-10', '2026-03-01', '2026-04-01'), '2026-04-10');
    assert.equal(shiftDay(null, '2026-03-01', '2026-04-01'), null);
  });

  it('writes CSV that spreadsheets cannot run', () => {
    assert.equal(toCsv(['a', 'b'], [['=1+1', 'x, "y"'], [null, 5]]), 'a,b\r\n\'=1+1,"x, ""y"""\r\n,5');
  });
});

describe('Duplicating a project', () => {
  it('copies open work, resets it and moves its dates', async () => {
    const store = new Map();
    globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
    const source = await projectsApi.createProject({ name: 'Launch', status: 'ACTIVE', priority: 'HIGH', owner_id: 'u1', start_date: '2026-01-01', due_date: '2026-01-31' });
    await projectsApi.createProjectTask(source.id, { title: 'Done work', status: 'COMPLETED', deadline: '2026-01-11', assigned_to: 'u2', assigned_by: 'u1', priority: 'LOW' });
    await projectsApi.createProjectTask(source.id, { title: 'Dropped', status: 'CANCELLED', deadline: '2026-01-11', assigned_to: 'u2', assigned_by: 'u1', priority: 'LOW' });
    await projectsApi.createProjectMilestone(source.id, { title: 'Checkpoint', status: 'COMPLETED', due_date: '2026-01-21', created_by: 'u1' });

    const copy = await projectsApi.duplicateProject(source, 'u1');
    const days = (from, to) => Math.round((new Date(to) - new Date(from)) / 86400000);
    assert.notEqual(copy.id, source.id);
    assert.equal(copy.status, 'PLANNING');
    assert.equal(days(copy.start_date, copy.due_date), 30);
    const tasks = await projectsApi.getProjectTasks(copy.id);
    assert.deepEqual(tasks.map((t) => [t.title, t.status, days(copy.start_date, t.deadline)]), [['Done work', 'TODO', 10]]);
    assert.deepEqual((await projectsApi.getProjectMilestones(copy.id)).map((m) => m.status), ['PENDING']);
    assert.equal((await projectsApi.getProjectTasks(source.id)).length, 2, 'the original is untouched');
  });
});
