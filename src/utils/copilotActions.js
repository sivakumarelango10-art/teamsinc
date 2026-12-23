/** What the Copilot may prepare and the person has to confirm. Row level security and the API check the rights again. */
import { bugsApi } from '../api/bugsApi.js';
import { copilotApi } from '../api/copilotApi.js';
import { tasksApi } from '../api/tasksApi.js';

const startedActions = new Set();

const RUN = {
  async CREATE_TASK({ title, description, priority, deadline, assigned_to, department_id }, person) {
    if (!assigned_to) throw new Error('Choose who should do this task first.');
    if (!deadline) throw new Error('Choose a deadline for this task first.');
    const task = await tasksApi.createTask({ title, description, priority, deadline, assigned_to, department_id, assigned_by: person.id, status: 'TODO' });
    return `The task "${task.title}" was created.`;
  },
  async CREATE_BUG({ title, description, steps_to_reproduce: stepsToReproduce, severity }, person) {
    const bug = await bugsApi.reportBug({ title, description, stepsToReproduce, severity, reporter: person });
    return `The bug report "${bug.title}" was sent.`;
  },
  async UPDATE_TASK_STATUS({ taskId, status }) {
    const task = await tasksApi.updateTaskStatus(taskId, status);
    return `The status of "${task.title}" is now ${task.status}.`;
  },
  async RESOLVE_ISSUE({ issueId }) {
    await copilotApi.resolveIssue(issueId);
    return 'The problem is marked as solved. It opens again if it comes back.';
  }
};

/** Carries out a confirmed action once and returns what happened. After a failure it can be tried again. */
export async function runAction({ id, type, data }, person) {
  if (!Object.hasOwn(RUN, type)) throw new Error('The Copilot cannot do this.');
  if (startedActions.has(id)) throw new Error('This was already confirmed.');
  startedActions.add(id);
  try {
    return await RUN[type](data, person);
  } catch (err) {
    startedActions.delete(id);
    throw err;
  }
}

const YES = /^(yes|yes please|yep|yeah|ok|okay|sure|confirm|do it|go ahead|proceed)[.!]?$/i;
const NO = /^(no|no thanks|nope|cancel|stop|never ?mind|don'?t do it)[.!]?$/i;

/** 'yes', 'no' or null. Anything with more words than a plain answer goes to the Copilot. */
export const readAnswer = (text) => (YES.test(text.trim()) ? 'yes' : NO.test(text.trim()) ? 'no' : null);
