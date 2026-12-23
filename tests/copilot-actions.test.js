import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { bugsApi } from '../src/api/bugsApi.js';
import { copilotApi } from '../src/api/copilotApi.js';
import { tasksApi } from '../src/api/tasksApi.js';
import { canUseCopilot, statusOf } from '../src/utils/aiKeys.js';
import { readAnswer, runAction } from '../src/utils/copilotActions.js';

const person = { id: 'person-1', full_name: 'Ann Example', email: 'ann@example.test', role: 'FOUNDER' };
let number = 0;
const action = (type, data) => ({ id: `action-${++number}`, type, data });

describe('Confirmed actions of the Copilot', () => {
  beforeEach(() => {
    mock.method(tasksApi, 'createTask', async (task) => ({ ...task, id: 'task-1' }));
    mock.method(tasksApi, 'updateTaskStatus', async (id, status) => ({ id, title: 'Docs', status }));
    mock.method(bugsApi, 'reportBug', async (bug) => ({ ...bug, id: 'bug-1' }));
    mock.method(copilotApi, 'resolveIssue', async () => ({}));
  });
  afterEach(() => mock.restoreAll());

  it('creates a task in the name of the person who confirmed', async () => {
    const text = await runAction(action('CREATE_TASK', { title: 'Docs', priority: 'HIGH', deadline: '2030-01-31', assigned_to: 'person-2', department_id: null }), person);
    assert.match(text, /"Docs" was created/);
    const [task] = tasksApi.createTask.mock.calls[0].arguments;
    assert.deepEqual([task.assigned_to, task.assigned_by, task.status], ['person-2', 'person-1', 'TODO']);
  });

  it('sends no task without a person or a deadline', async () => {
    await assert.rejects(runAction(action('CREATE_TASK', { title: 'x', deadline: '2030-01-31' }), person), /who should do/);
    await assert.rejects(runAction(action('CREATE_TASK', { title: 'x', assigned_to: 'person-2' }), person), /deadline/);
    assert.equal(tasksApi.createTask.mock.callCount(), 0);
  });

  it('sends bug reports, changes a status and marks a problem as solved', async () => {
    assert.match(await runAction(action('CREATE_BUG', { title: 'Broken', description: 'x', severity: 'LOW' }), person), /"Broken" was sent/);
    assert.equal(bugsApi.reportBug.mock.calls[0].arguments[0].reporter.id, 'person-1');
    assert.match(await runAction(action('UPDATE_TASK_STATUS', { taskId: 'task-1', status: 'COMPLETED' }), person), /"Docs" is now COMPLETED/);
    assert.match(await runAction(action('RESOLVE_ISSUE', { issueId: 'issue-1' }), person), /solved/);
    assert.deepEqual(copilotApi.resolveIssue.mock.calls[0].arguments, ['issue-1']);
  });

  it('runs an action once, but again after a failure', async () => {
    const once = action('CREATE_BUG', { title: 'Broken', description: 'x' });
    bugsApi.reportBug.mock.mockImplementationOnce(async () => { throw new Error('offline'); });
    await assert.rejects(runAction(once, person), /offline/);
    await runAction(once, person);
    await assert.rejects(runAction(once, person), /already confirmed/);
    assert.equal(bugsApi.reportBug.mock.callCount(), 2);
  });

  it('refuses everything it does not know', async () => {
    for (const type of ['DELETE_TASK', 'constructor', undefined]) await assert.rejects(runAction(action(type, {}), person), /cannot do this/);
  });

  it('reads only a plain yes or no as an answer to a card', () => {
    for (const text of ['yes', ' Yes. ', 'ok', 'go ahead', 'Confirm']) assert.equal(readAnswer(text), 'yes', text);
    for (const text of ['no', 'Cancel', "don't do it", 'never mind']) assert.equal(readAnswer(text), 'no', text);
    for (const text of ['yes but change the date', 'yes?', 'no idea who that is', 'not Ann, Ben', 'okay then what is late', '']) assert.equal(readAnswer(text), null, text);
  });
});

describe('Whether the Copilot can answer', () => {
  const key = (status, isEnabled = true) => ({ status, isEnabled });
  it('needs the workspace AI or a key that was accepted', () => {
    const can = (inCopilot, ...keys) => canUseCopilot({ workspace: { inCopilot }, keys });
    assert.deepEqual([can(true), can(false), can(false, key('connected')), can(false, key('limited')), can(false, key('invalid')), can(false, key('denied')), can(false, key('connected', false))],
      [true, false, true, true, false, false, false]);
    assert.equal(statusOf(key('connected', false))[0], 'Switched off');
  });
});
