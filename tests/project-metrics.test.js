import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPortfolio, buildTimeline, getProjectHealth, getWorkload, isInDayPlan, isPastDue, planProjectCopy, selectProjects, selectTasks, shiftDay, summarizeTasks, toCsv
} from '../src/utils/projectMetrics.js';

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
    assert.deepEqual(summarizeTasks(rows, NOW), { total: 2, completed: 1, open: 1, todo: 1, started: 0, overdue: 1, progress: 50 });
    assert.equal(summarizeTasks([], NOW).progress, 0);
  });

  it('counts every open task as either to do or started', () => {
    const rows = ['TODO', 'IN_PROGRESS', 'ON_HOLD', 'BLOCKED', 'UNDER_REVIEW', 'COMPLETED'].map((status) => task({ status }));
    const { total, completed, todo, started } = summarizeTasks(rows, NOW);
    assert.deepEqual([todo, started, completed], [1, 4, 1]);
    assert.equal(todo + started + completed, total);
  });

  it('puts tasks into the plan of their day, and unfinished late or undated ones into today', () => {
    const today = '2026-06-15';
    const isPlanned = (over, day) => isInDayPlan(task(over), day, NOW);
    assert.equal(isPlanned({ deadline: '2026-06-16' }, '2026-06-16'), true, 'given for tomorrow, shown for tomorrow');
    assert.equal(isPlanned({ deadline: '2026-06-16' }, today), false);
    assert.equal(isPlanned({ deadline: today, status: 'COMPLETED' }, today), true);
    assert.equal(isPlanned({ deadline: today, status: 'CANCELLED' }, today), false);
    assert.equal(isPlanned({ deadline: '2026-06-10', status: 'BLOCKED' }, today), true, 'late work stays visible');
    assert.equal(isPlanned({ deadline: '2026-06-10', status: 'COMPLETED' }, today), false);
    assert.equal(isPlanned({ deadline: null }, today), true);
    assert.equal(isPlanned({ deadline: null }, '2026-06-16'), false);
    assert.equal(isPlanned({ deadline: null, status: 'COMPLETED' }, today), false);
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
    ], [{ project_id: 'p1', todo: 1, started: 1, completed: 2, overdue: 1, can_open: true, is_mine: true, chat_group_id: 'g1' }], NOW);
    assert.deepEqual([rows[0].summary.progress, rows[0].summary.open, rows[0].health.key, rows[0].canOpen, rows[0].chatGroupId], [50, 2, 'OFF_TRACK', true, 'g1']);
    assert.deepEqual([rows[1].summary.progress, rows[1].canOpen, rows[1].isMine], [0, false, false]);
    const names = (options) => selectProjects(rows, options).map((p) => p.name);
    assert.deepEqual(names({}), ['Beta', 'Alpha']);
    assert.deepEqual(names({ sort: 'due' }), ['Alpha', 'Beta']);
    assert.deepEqual(names({ sort: 'priority' }), ['Beta', 'Alpha']);
    assert.deepEqual(names({ mine: true }), ['Alpha']);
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
  it('copies open work, resets it and moves its dates', () => {
    const copy = planProjectCopy({
      project: project({ name: 'Launch', start_date: '2026-01-01', due_date: '2026-01-31' }),
      tasks: [task({ title: 'Done work', status: 'COMPLETED', deadline: '2026-01-11', assigned_to: 'u2' }), task({ title: 'Dropped', status: 'CANCELLED' }), task({ title: 'Left', assigned_to: 'u3', assignee: { is_active: false }, deadline: '2026-01-11' })],
      milestones: [{ title: 'Checkpoint', status: 'COMPLETED', due_date: '2026-01-21' }],
      ownerId: 'u1',
      now: NOW
    });
    assert.deepEqual(
      [copy.project.name, copy.project.status, copy.project.start_date, copy.project.due_date],
      ['Launch (copy)', 'PLANNING', '2026-06-15', '2026-07-15']
    );
    assert.deepEqual(copy.tasks.map((t) => [t.title, t.status, t.deadline, t.assigned_to, t.assigned_by]), [
      ['Done work', 'TODO', '2026-06-25', 'u2', 'u1'], ['Left', 'TODO', '2026-06-25', 'u1', 'u1']
    ]);
    assert.deepEqual(copy.milestones.map((m) => [m.status, m.due_date, m.created_by]), [['PENDING', '2026-07-05', 'u1']]);
  });
});
