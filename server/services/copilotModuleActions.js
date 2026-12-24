/**
 * What the Copilot can do in the modules around the tasks. The plans have the form that copilotActionTools.js describes.
 * Everything is saved by the service of the page, which checks the rights of the person, writes the history and notifies.
 */
import { query } from '../db.js';
import { byName, details, findDepartment, findPeople, findPerson, findProject, findTask, idsOf, inventedDay, page, say } from './copilotFinders.js';
import { day, input, isEmpty, list, oneOf, optional, PRIORITY, required, text, toolError } from './copilotInput.js';
import { saysADay } from './copilotNames.js';
import { addResult, checkIn, CONFIDENCE, getGoal, goalLink, LEVELS, planResultUpdate, readGoal, RESULT_KINDS, saveGoal, updateResult } from './goalService.js';
import { addIncidentUpdate, changeIncident, getIncident, INCIDENT_STATUS, INCIDENT_TYPES, incidentLink, reportIncident, setIncidentStatus, SEVERITIES } from './incidentService.js';
import { articleLink, CATEGORIES, createArticle, listSpaces } from './knowledgeService.js';
import { applyForLeave, listLeaves, prepareLeave, withdrawLeave, workspaceToday } from './leaveService.js';
import { addItem, getRoom, ITEM_KINDS, meetingLink } from './meetingRoomService.js';
import { KUDOS_KINDS, sendKudos } from './recognitionService.js';
import { cancelRequest, createRequest, decide, getRequest, listCategories, requestLink } from './requestService.js';
import { changeTimer, getTimer, getWeek, saveEntry, startTimer, submitWeek } from './timeService.js';
import { checkInput, getWorkflow, saveWorkflow, setStatus } from './workflowService.js';

/** The history then says that it was done with the Copilot. */
const by = ({ user }) => ({ ...user, actorKind: 'COPILOT' });
const number = (description) => ({ type: 'number', description });
const inHours = (seconds) => `${Math.round(seconds / 360) / 10} hours`;
const inventedDate = (value, { said }) => (value && !saysADay(said) ? `You did not say a day. ${value} is a suggestion.` : null);

/** The task or project an entry of time belongs to. */
async function timeTarget(wanted, context) {
  const task = isEmpty(wanted.taskId) ? null : await findTask(wanted.taskId, context);
  const project = task ? null : await findProject(wanted.projectId, context);
  return { task, project, about: [task, project].filter(Boolean), ids: { taskId: task?.id, projectId: project?.id }, details: [['Task', task?.name], ['Project', task?.project || project?.name]] };
}
const TIME_TARGET = { taskId: text('Id of the task, from find_tasks'), projectId: text('Id of the project, when there is no task'), description: text('What was done, only what the person said') };

const RESULT = {
  type: 'object',
  properties: {
    title: text('What is measured'), kind: text('NUMERIC counts from start to target, PERCENT and MANUAL go to 100, DONE is yes or no, STEPS is a checklist, PROJECT follows the tasks of a project', RESULT_KINDS.filter((kind) => kind !== 'TASKS')),
    start: number('Value at the beginning, for NUMERIC'), target: number('Value to reach, for NUMERIC'), unit: text('Unit, for NUMERIC, such as members'), steps: list('Titles of the steps, for STEPS'), projectId: text('Id of the project, for PROJECT')
  },
  required: ['title', 'kind']
};

export const MODULE_ACTIONS = [
  // ─── Leave ────────────────────────────────────────────────────────────────
  {
    name: 'request_leave', title: 'Leave request', label: 'Asking for leave', area: 'leave',
    description: 'Asks for leave or a day of working from home for the person who asks, never for somebody else. It goes to the approver. When the days or the kind are not clear, ask first.',
    parameters: input({ kind: text('Kind of leave, by its name from get_my_leave'), from: text('First day, YYYY-MM-DD'), to: text('Last day, YYYY-MM-DD. The same day when left out'), part: text('Whole day when left out', ['FULL', 'MORNING', 'AFTERNOON']), reason: text('The reason, only when the person gave one') }, ['kind', 'from']),
    async prepare(wanted, context) {
      const { rows } = await query('SELECT id, name FROM public.leave_categories WHERE is_active ORDER BY name');
      const category = byName(rows, required(wanted.kind, 'kind', 100), 'kind of leave');
      const wish = await prepareLeave({ query }, context.user, { categoryId: category.id, startsOn: wanted.from, endsOn: wanted.to, part: wanted.part, reason: wanted.reason });
      return {
        key: [category.id, wish.startsOn, wish.endsOn, wish.part], confirm: inventedDate(wish.startsOn, context), asServer: true,
        card: { title: category.name, details: details([['From', wish.startsOn], ['To', wish.endsOn], ['Part of the day', wish.part !== 'FULL' && say(wish.part)], ['Working days', wish.days]]) },
        async run() {
          const leave = await applyForLeave(by(context), { categoryId: category.id, startsOn: wish.startsOn, endsOn: wish.endsOn, part: wish.part, reason: wish.reason });
          return { type: 'leave', id: leave.id, link: page('/leave', 'Open leave') };
        }
      };
    }
  },
  {
    name: 'withdraw_leave', title: 'Leave withdrawn', label: 'Withdrawing the leave', area: 'leave',
    description: 'Takes back a leave request of this person. Leave that is approved already needs a decision again. Needs the id from get_my_leave.',
    parameters: input({ leaveId: text('Id of the leave'), reason: text('The reason, when the person gave one') }, ['leaveId']),
    async prepare(wanted, context) {
      const leave = (await listLeaves(context.user, { who: 'me' })).find(({ id }) => id === wanted.leaveId);
      if (!leave) throw toolError('This person has no such leave. Look it up with get_my_leave.');
      return {
        key: [leave.id], confirm: 'This takes your leave back.', asServer: true, card: { title: leave.category.name, details: details([['From', leave.startsOn], ['To', leave.endsOn], ['State', say(leave.status)]]) },
        async run() { await withdrawLeave(by(context), leave.id, { reason: wanted.reason }); return { type: 'leave', id: leave.id, link: page('/leave', 'Open leave') }; }
      };
    }
  },

  // ─── Time ─────────────────────────────────────────────────────────────────
  {
    name: 'start_timer', title: 'Timer started', label: 'Starting the timer', area: 'time',
    description: 'Starts the timer of this person, for a task, a project or neither. Only one timer can run.',
    parameters: input(TIME_TARGET),
    async prepare(wanted, context) {
      const target = await timeTarget(wanted, context);
      const description = optional(wanted.description, 'description', 1000);
      return {
        key: [target.ids], about: target.about, asServer: true, card: { title: target.task?.name || target.project?.name || description || 'Timer', details: details([...target.details, ['Description', description]]) },
        async run() { const timer = await startTimer(by(context), { ...target.ids, description }); return { type: 'time_entry', id: timer.id, link: page('/time', 'Open time') }; }
      };
    }
  },
  {
    name: 'change_timer', title: 'Timer changed', label: 'Changing the timer', area: 'time',
    description: 'Pauses, resumes or stops the running timer of this person. Stopping saves the time as an entry.',
    parameters: input({ step: text('What to do', ['pause', 'resume', 'stop']) }, ['step']),
    async prepare(wanted, context) {
      const step = oneOf(required(wanted.step, 'step', 10), ['pause', 'resume', 'stop'], 'step');
      const timer = await getTimer(context.user);
      if (!timer) throw toolError('This person has no timer.');
      return {
        key: [step, timer.id], asServer: true, card: { title: timer.taskTitle || timer.projectName || timer.description || 'Timer', details: [['Timer', { pause: 'Paused', resume: 'Running again', stop: 'Stopped' }[step]]] },
        async run() { await changeTimer(by(context), step); return { type: 'time_entry', id: timer.id, link: page('/time', 'Open time') }; }
      };
    }
  },
  {
    name: 'log_time', title: 'Time entry', label: 'Writing down the time', area: 'time',
    description: 'Writes down time this person worked, up to today. Use the exact time they said, never an estimate of yours.',
    parameters: input({ ...TIME_TARGET, date: text('YYYY-MM-DD. Today when left out'), minutes: number('Minutes, such as 90 for an hour and a half') }, ['minutes']),
    async prepare(wanted, context) {
      const minutes = Number(wanted.minutes);
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) throw toolError('minutes has to be a whole number from 1 to 1440.');
      const today = await workspaceToday();
      const date = day(wanted.date, 'date') || today;
      const target = await timeTarget(wanted, context);
      const description = optional(wanted.description, 'description', 1000);
      return {
        key: [target.ids, date, minutes, description], about: target.about, confirm: date === today ? null : inventedDate(date, context), asServer: true,
        card: { title: `${inHours(minutes * 60)} on ${date}`, details: details([...target.details, ['Description', description]]) },
        async run() { return { type: 'time_entry', id: await saveEntry(by(context), null, { ...target.ids, workDate: date, seconds: minutes * 60, description }), link: page('/time', 'Open time') }; }
      };
    }
  },
  {
    name: 'submit_timesheet', title: 'Timesheet sent', label: 'Sending the timesheet', area: 'time',
    description: 'Sends a week of this person for approval. Afterwards the week is closed for changes.',
    parameters: input({ week: text('Any day of the week, YYYY-MM-DD'), note: text('A note for the approver, only when the person gave one') }, ['week']),
    async prepare(wanted, context) {
      const week = await getWeek(context.user, { week: day(required(wanted.week, 'week', 10), 'week') });
      const seconds = week.entries.reduce((sum, entry) => sum + entry.seconds, 0);
      if (!seconds) throw toolError(`There is no time in the week of ${week.weekStart}.`);
      return {
        key: [week.weekStart], confirm: 'Afterwards you cannot change this week any more, unless you open it again.', asServer: true, card: { title: `Week of ${week.weekStart}`, details: [['Recorded', inHours(seconds)], ['Entries', week.entries.length]] },
        async run() { const saved = await submitWeek(by(context), { week: week.weekStart, note: wanted.note }); return { type: 'timesheet', id: saved.sheet.id, link: page('/time', 'Open time') }; }
      };
    }
  },

  // ─── Requests ─────────────────────────────────────────────────────────────
  {
    name: 'create_request', title: 'New request', label: 'Creating the request', area: 'requests',
    description: 'Asks for something that somebody has to approve, such as money, equipment, access to a project or another department. For leave use request_leave.',
    parameters: input({
      kind: text('Kind of request, by its name from find_requests'), title: text('Short title'), description: text('What is needed and why, only what the person said'), priority: text('Medium when left out', PRIORITY), neededBy: text('YYYY-MM-DD, when the person said it'),
      projectId: text('Id of the project'), departmentId: text('Id of the department')
    }, ['kind', 'title']),
    async prepare(wanted, context) {
      const category = byName((await listCategories()).filter(({ isActive, kind }) => isActive && ['GENERAL', 'PROJECT_ACCESS', 'DEPARTMENT_TRANSFER'].includes(kind)), required(wanted.kind, 'kind', 100), 'kind of request');
      const [title, description] = [required(wanted.title, 'title', 200), optional(wanted.description, 'description', 8000) || ''];
      const [project, department] = [await findProject(wanted.projectId, context), await findDepartment(wanted.departmentId, context)];
      const priority = oneOf(wanted.priority, PRIORITY, 'priority') || 'MEDIUM';
      const neededBy = day(wanted.neededBy, 'neededBy');
      return {
        key: [category.id, title.toLowerCase()], about: [project, department].filter(Boolean), confirm: neededBy && inventedDay(neededBy, context), sendsText: true, asServer: true,
        card: { title, text: description, details: details([['Kind', category.name], ['Priority', say(priority)], ['Needed by', neededBy], ['Project', project?.name], ['Department', department?.name]]) },
        async run() {
          const request = await createRequest(by(context), { categoryId: category.id, title, description, priority, dueOn: neededBy, projectId: project?.id, departmentId: department?.id });
          return { type: 'request', id: request.id, link: page(requestLink(request.id), 'Open request') };
        }
      };
    }
  },
  {
    name: 'decide_request', title: 'Decision about a request', label: 'Deciding about the request', area: 'requests',
    description: 'Approves or rejects a request that waits for this person, or asks for changes. Needs the id from find_requests. Nobody can approve their own request.',
    parameters: input({ requestId: text('Id of the request'), decision: text('The decision', ['APPROVE', 'REJECT', 'REQUEST_CHANGES']), note: text('What the requester reads. Needed unless it is approved') }, ['requestId', 'decision']),
    async prepare(wanted, context) {
      const decision = oneOf(required(wanted.decision, 'decision', 20), ['APPROVE', 'REJECT', 'REQUEST_CHANGES'], 'decision');
      const note = optional(wanted.note, 'note', 2000) || '';
      if (decision !== 'APPROVE' && !note) throw toolError('Ask the person for the reason first. The requester reads it.');
      const request = await getRequest(context.user, wanted.requestId);
      if (!request.canDecide) throw toolError(request.isMine ? 'This is an own request of this person. Somebody else has to decide it.' : 'This request does not wait for a decision of this person.');
      return {
        key: [request.id, decision, request.stageId], confirm: 'A decision tells the person who asked, and it cannot be taken back.', asServer: true,
        card: { title: `${request.reference} ${request.title}`, text: note, details: details([['Decision', { APPROVE: 'Approve', REJECT: 'Reject', REQUEST_CHANGES: 'Ask for changes' }[decision]], ['Asked by', request.requester.full_name], ['Kind', request.category.name]]) },
        async run() { await decide(by(context), request.id, { stageId: request.stageId, decision, note }); return { type: 'request', id: request.id, link: page(requestLink(request.id), 'Open request') }; }
      };
    }
  },
  {
    name: 'cancel_request', title: 'Request cancelled', label: 'Cancelling the request', area: 'requests',
    description: 'Cancels an open request of this person. Needs the id from find_requests.',
    parameters: input({ requestId: text('Id of the request') }, ['requestId']),
    async prepare(wanted, context) {
      const request = await getRequest(context.user, wanted.requestId);
      if (!request.isMine) throw toolError('Only the person who made the request can cancel it.');
      return {
        key: [request.id], confirm: 'This cancels your request.', asServer: true, card: { title: `${request.reference} ${request.title}`, details: [['Kind', request.category.name]] },
        async run() { await cancelRequest(by(context), request.id); return { type: 'request', id: request.id, link: page(requestLink(request.id), 'Open request') }; }
      };
    }
  },

  // ─── Goals ────────────────────────────────────────────────────────────────
  {
    name: 'create_goal', title: 'New goal', label: 'Creating the goal', area: 'goals',
    description: 'Creates a goal (objective) with its key results. Ask for the target date and for how it is measured when the person did not say it. Members can set goals for themselves; other levels need the right role.',
    parameters: input({
      title: text('The objective'), description: text('What it is about'), level: text('For whom. INDIVIDUAL when it is for one person', LEVELS), targetDate: text('YYYY-MM-DD'), startDate: text('YYYY-MM-DD. Today when left out'), priority: text('Medium when left out', PRIORITY),
      ownerId: text('Id of the person who looks after it. The person who asks when left out'), departmentId: text('Id of the department'), projectId: text('Id of the project'), keyResults: { type: 'array', items: RESULT, description: 'How it is measured' }
    }, ['title', 'level', 'targetDate']),
    async prepare(wanted, context) {
      const owner = isEmpty(wanted.ownerId) || wanted.ownerId === context.user.id ? null : await findPerson(wanted.ownerId, context);
      const [department, project] = [await findDepartment(wanted.departmentId, context), await findProject(wanted.projectId, context)];
      const results = Array.isArray(wanted.keyResults) ? wanted.keyResults : [];
      const values = {
        title: wanted.title, description: wanted.description, level: wanted.level, priority: wanted.priority, startsOn: day(wanted.startDate, 'startDate') || await workspaceToday(), targetOn: day(required(wanted.targetDate, 'targetDate', 10), 'targetDate'),
        ownerId: owner?.id, departmentId: department?.id, projectId: project?.id, results
      };
      const goal = await readGoal(context.user, values);
      return {
        key: [goal.title.toLowerCase(), goal.level, goal.targetOn], about: [owner, department, project].filter(Boolean), sendsText: true, asServer: true,
        confirm: ['ORGANIZATION', 'DEPARTMENT'].includes(goal.level) ? 'Everybody it concerns sees this goal.' : inventedDay(goal.targetOn, context),
        card: { title: goal.title, details: details([['Level', say(goal.level)], ['Looked after by', owner?.name], ['Department', department?.name], ['Project', project?.name], ['From', goal.startsOn], ['Target date', goal.targetOn], ...results.map((result, index) => [`Key result ${index + 1}`, [result?.title, result?.kind === 'NUMERIC' && `${result.start || 0} to ${result.target} ${result.unit || ''}`.trim()].filter(Boolean).join(': ')])]) },
        async run() { const saved = await saveGoal(by(context), null, values); return { type: 'goal', id: saved.id, link: page(goalLink(saved.id), 'Open goal') }; }
      };
    }
  },
  {
    name: 'add_key_result', title: 'New key result', label: 'Adding the key result', area: 'goals',
    description: 'Adds a key result to a goal. Needs the id from find_goals.',
    parameters: input({ goalId: text('Id of the goal'), ...RESULT.properties }, ['goalId', 'title', 'kind']),
    async prepare(wanted, context) {
      const goal = await getGoal(context.user, wanted.goalId);
      const title = required(wanted.title, 'title', 200);
      return {
        key: [goal.id, title.toLowerCase()], about: [{ id: goal.id, name: goal.title }], sendsText: true, asServer: true, card: { title, details: details([['Goal', goal.title], ['Kind', say(String(wanted.kind))], ['Target', wanted.target && `${wanted.target} ${wanted.unit || ''}`.trim()]]) },
        async run() { await addResult(by(context), goal.id, { ...wanted, title }); return { type: 'goal', id: goal.id, link: page(goalLink(goal.id), 'Open goal') }; }
      };
    }
  },
  {
    name: 'update_key_result', title: 'Progress of a goal', label: 'Updating the key result', area: 'goals',
    description: 'Updates the value of a key result, or marks steps as finished. Pass value for the new total or add for the difference. Needs the ids from find_goals. A key result that follows tasks cannot be changed by hand.',
    parameters: input({ goalId: text('Id of the goal'), resultId: text('Id of the key result'), value: number('The new value. For DONE 1 means finished'), add: number('Add this to the value instead'), finishedSteps: { type: 'array', items: { type: 'integer' }, description: 'Numbers of the steps that are finished now, from get_goal' }, note: text('A note, when the person gave one') }, ['goalId', 'resultId']),
    async prepare(wanted, context) {
      const goal = await getGoal(context.user, wanted.goalId);
      const result = goal.results.find(({ id }) => id === wanted.resultId);
      if (!result) throw toolError('This goal has no such key result. Look it up with find_goals.');
      const done = [...result.steps.flatMap(({ isDone }, index) => (isDone ? [index] : [])), ...(Array.isArray(wanted.finishedSteps) ? wanted.finishedSteps.map((position) => Number(position) - 1) : [])];
      const change = { value: isEmpty(wanted.add) ? wanted.value : result.current + Number(wanted.add), done: [...new Set(done)], note: wanted.note };
      const { before, after, goalProgress } = planResultUpdate(goal, result.id, change);
      return {
        key: [result.id, after.value], about: [{ id: goal.id, name: `${goal.title} ${result.title}` }], asServer: true, card: { title: `${goal.title}: ${result.title}`, details: [['Before', before.value], ['Now', after.value], ['Progress of the goal', `${goalProgress}%`]] },
        async run() { await updateResult(by(context), goal.id, result.id, change); return { type: 'goal', id: goal.id, link: page(goalLink(goal.id), 'Open goal') }; }
      };
    }
  },
  {
    name: 'check_in_goal', title: 'Check-in', label: 'Saving the check-in', area: 'goals',
    description: 'Writes a check-in for a goal: how sure the person is, what was achieved, what blocks, risks and next steps. Only what the person said.',
    parameters: input({ goalId: text('Id of the goal'), confidence: text('How sure they are to reach it', CONFIDENCE), achievements: text('What was achieved'), blockers: text('What blocks'), risks: text('Risks'), nextSteps: text('Next steps') }, ['goalId', 'confidence']),
    async prepare(wanted, context) {
      const goal = await getGoal(context.user, wanted.goalId);
      const confidence = oneOf(required(wanted.confidence, 'confidence', 10), CONFIDENCE, 'confidence');
      const { achievements, blockers, risks, nextSteps } = wanted;
      return {
        key: [goal.id, confidence, achievements, blockers], about: [{ id: goal.id, name: goal.title }], sendsText: true, asServer: true, card: { title: goal.title, details: details([['Confidence', say(confidence)], ['Achieved', achievements], ['Blocked by', blockers], ['Risks', risks], ['Next steps', nextSteps]]) },
        async run() { await checkIn(by(context), goal.id, { confidence, achievements, blockers, risks, nextSteps }); return { type: 'goal', id: goal.id, link: page(goalLink(goal.id), 'Open goal') }; }
      };
    }
  },

  // ─── Knowledge ────────────────────────────────────────────────────────────
  {
    name: 'draft_article', title: 'Draft of an article', label: 'Saving the draft', area: 'knowledge',
    description: 'Saves a new article as a private draft of this person. It is not published: the person reads it and publishes it on the page. Write the whole text in Markdown from what the person said or what tools returned, and mark what is missing.',
    parameters: input({ space: text('Name of a space from find_articles where the person may write'), title: text('Title'), body: text('The text in Markdown, without the title'), category: text('Guide when left out', CATEGORIES), tags: list('Up to 6 short tags') }, ['space', 'title', 'body']),
    async prepare(wanted, context) {
      const space = byName((await listSpaces(context.user)).filter(({ canEdit }) => canEdit), required(wanted.space, 'space', 200), 'space where this person may write');
      const [title, body] = [required(wanted.title, 'title', 200), required(wanted.body, 'body', 50_000)];
      const category = oneOf(wanted.category, CATEGORIES, 'category') || 'GUIDE';
      return {
        key: [space.id, title.toLowerCase()], asServer: true, card: { title, details: [['Space', space.name], ['Kind', say(category)], ['State', 'Draft, only you see it'], ['Length', `${body.split(/\s+/).length} words`]] },
        async run() { const article = await createArticle(by(context), { spaceId: space.id, title, body, category, tags: Array.isArray(wanted.tags) ? wanted.tags.slice(0, 6) : [] }); return { type: 'article', id: article.id, link: page(articleLink(article.id), 'Open draft') }; }
      };
    }
  },

  // ─── Meetings ─────────────────────────────────────────────────────────────
  {
    name: 'add_meeting_item', title: 'Entry in a meeting', label: 'Adding it to the meeting', area: 'meetings',
    description: 'Adds a decision, an action item, a question or a point for the agenda to a meeting. Everybody in the meeting sees it. Needs the id from find_meetings.',
    parameters: input({ meetingId: text('Id of the meeting'), kind: text('What it is', ITEM_KINDS), text: text('The text'), personId: text('Id of the person who looks after an action item'), dueOn: text('YYYY-MM-DD, for an action item') }, ['meetingId', 'kind', 'text']),
    async prepare(wanted, context) {
      const room = await getRoom(context.user, wanted.meetingId);
      const kind = oneOf(required(wanted.kind, 'kind', 20), ITEM_KINDS, 'kind');
      const body = required(wanted.text, 'text', 1000);
      const person = isEmpty(wanted.personId) ? null : await findPerson(wanted.personId, context);
      const dueOn = day(wanted.dueOn, 'dueOn');
      return {
        key: [room.meeting.id, kind, body.toLowerCase()], about: [{ id: room.meeting.id, name: room.meeting.title }, ...(person ? [person] : [])], confirm: dueOn && inventedDay(dueOn, context), sendsText: true, asServer: true,
        card: { title: room.meeting.title, text: body, details: details([['Kind', say(kind)], ['Person', person?.name], ['Until', dueOn]]) },
        async run() { const saved = await addItem(by(context), room.meeting.id, { kind, body, ownerId: person?.id, dueOn }); return { type: 'meeting', id: saved.meeting.id, link: page(meetingLink(saved.meeting.id), 'Open meeting') }; }
      };
    }
  },

  // ─── Incidents ────────────────────────────────────────────────────────────
  {
    name: 'report_incident', title: 'New incident', label: 'Reporting the incident', area: 'incidents',
    description: 'Reports an incident: the app or a service does not work, a deployment failed, or something about security. The Founder and Admins are told. For a single mistake in the app use create_bug_report.',
    parameters: input({ title: text('Short title'), description: text('What happened, only what the person said'), type: text('Kind', INCIDENT_TYPES), severity: text('P0 nobody can work, P1 major problem, P2 limited, P3 small', SEVERITIES), service: text('Which part of the app or which service'), impact: text('Who is affected and how') }, ['title', 'type', 'severity']),
    async prepare(wanted, context) {
      const title = required(wanted.title, 'title', 200);
      const [type, severity] = [oneOf(required(wanted.type, 'type', 20), INCIDENT_TYPES, 'type'), oneOf(required(wanted.severity, 'severity', 2), SEVERITIES, 'severity')];
      const { description, service, impact } = wanted;
      return {
        key: [title.toLowerCase()], sendsText: true, asServer: true, card: { title, text: description, details: details([['Severity', severity], ['Kind', say(type)], ['Service', service], ['Affected', impact]]) },
        async run() { const incident = await reportIncident(by(context), { title, type, severity, description, service, impact }); return { type: 'incident', id: incident.id, link: page(incidentLink(incident.id), 'Open incident') }; }
      };
    }
  },
  {
    name: 'update_incident', title: 'Incident changed', label: 'Changing the incident', area: 'incidents',
    description: 'Moves an incident to another status, gives it to a person or adds a note. An own idea about the cause is a guess: set isGuess. Needs the id from find_incidents. RESOLVED needs how it was resolved, in the words of the person.',
    parameters: input({ incidentId: text('Id of the incident'), status: text('New status', INCIDENT_STATUS.slice(1)), personId: text('Id of the person who looks after it from now on'), note: text('A note for the timeline'), isGuess: { type: 'boolean', description: 'The note is a guess about the cause, not a fact' }, resolution: text('How it was resolved') }, ['incidentId']),
    async prepare(wanted, context) {
      const incident = await getIncident(context.user, wanted.incidentId);
      const status = oneOf(wanted.status, INCIDENT_STATUS.slice(1), 'status');
      const person = isEmpty(wanted.personId) ? null : await findPerson(wanted.personId, context);
      const [note, resolution] = [optional(wanted.note, 'note', 4000), optional(wanted.resolution, 'resolution', 8000)];
      if (!status && !person && !note) throw toolError('Say what changes: the status, the person or a note.');
      if (status === 'RESOLVED' && !resolution && !incident.resolution) throw toolError('Ask the person how it was resolved first.');
      return {
        key: [incident.id, status, person?.id, note], about: [{ id: incident.id, name: `${incident.reference} ${incident.title}` }, ...(person ? [person] : [])], sendsText: true, asServer: true,
        confirm: ['RESOLVED', 'CLOSED'].includes(status) ? 'This tells everybody that the problem is over.' : null,
        card: { title: `${incident.reference} ${incident.title}`, text: note || '', details: details([['Status', status && `${say(incident.status)} to ${say(status)}`], ['Looked after by', person?.name], ['How it was resolved', resolution], ['The note is', note && wanted.isGuess === true && 'a guess']]) },
        async run() {
          if (person) await changeIncident(by(context), incident.id, { ownerId: person.id });
          if (note && (!status || wanted.isGuess === true)) await addIncidentUpdate(by(context), incident.id, wanted.isGuess === true ? { kind: 'HYPOTHESIS', body: note, origin: 'AI' } : { kind: 'NOTE', body: note });
          if (status) await setIncidentStatus(by(context), incident.id, { status, resolution, note: wanted.isGuess === true ? '' : note });
          return { type: 'incident', id: incident.id, link: page(incidentLink(incident.id), 'Open incident') };
        }
      };
    }
  },

  // ─── Recognition ──────────────────────────────────────────────────────────
  {
    name: 'send_kudos', title: 'Recognition', label: 'Preparing the recognition', area: 'recognition',
    description: 'Prepares a recognition (kudos) for one or more people. The person reads the text and sends it with the card. Name only what the person said they did. Needs ids from find_people.',
    parameters: input({ personIds: list('Ids of the people'), message: text('The text, warm and concrete'), kind: text('Kudos when left out', KUDOS_KINDS), isPrivate: { type: 'boolean', description: 'Only the people themselves read it' }, projectId: text('Id of the project it is about') }, ['personIds', 'message']),
    async prepare(wanted, context) {
      const people = await findPeople(idsOf(wanted.personIds, 'personIds'), context);
      if (!people.length) throw toolError('Say who it is for.');
      const message = required(wanted.message, 'message', 1000);
      const kind = oneOf(wanted.kind, KUDOS_KINDS, 'kind') || 'KUDOS';
      const project = await findProject(wanted.projectId, context);
      const visibility = wanted.isPrivate === true ? 'PRIVATE' : 'TEAM';
      return {
        key: [people.map(({ id }) => id).sort(), kind], about: people, sendsText: true, asServer: true, confirm: visibility === 'TEAM' ? 'Please read the text. Everybody in the workspace sees it.' : 'Please read the text before it is sent.',
        card: { title: people.map(({ name }) => name).join(', '), text: message, details: details([['Kind', say(kind)], ['Who sees it', visibility === 'TEAM' ? 'Everybody' : 'Only them'], ['Project', project?.name]]) },
        async run() { return { type: 'kudos', id: await sendKudos(by(context), { personIds: people.map(({ id }) => id), message, kind, visibility, projectId: project?.id }), link: page('/recognition?box=sent', 'Open recognition') }; }
      };
    }
  },

  // ─── Automations ──────────────────────────────────────────────────────────
  {
    name: 'draft_automation', title: 'Draft of an automation', label: 'Preparing the automation', area: 'automation',
    description: 'Saves an automation as a draft that does nothing yet. Everybody can have personal automations. Call get_automation_parts with the trigger first and use only what it returns. Afterwards explain in words what it will do, and offer to switch it on.',
    parameters: input({ definition: text('The automation as JSON text, in the shape that get_automation_parts returns') }, ['definition']),
    async prepare(wanted, context) {
      let definition;
      try { definition = JSON.parse(required(wanted.definition, 'definition', 20_000)); } catch (err) { if (err.isForModel) throw err; throw toolError('The definition is not valid JSON.'); }
      if (!definition || typeof definition !== 'object' || Array.isArray(definition)) throw toolError('The definition has to be one JSON object.');
      const { workflow, problems, explanation } = await checkInput(context.user, definition);
      if (problems.length) throw toolError(`This does not work yet: ${problems.slice(0, 8).join(' ')} Correct it and call this again.`);
      return {
        key: [workflow.name.toLowerCase(), workflow.trigger], asServer: true, card: { title: workflow.name, details: [...inLines(explanation), ['State', 'Draft, switched off']] },
        async run() { const saved = await saveWorkflow(by(context), null, workflow); return { type: 'workflow', id: saved.id, link: page(`/automation?edit=${saved.id}`, 'Open draft') }; }
      };
    }
  },
  {
    name: 'switch_automation', title: 'Automation switched', label: 'Switching the automation', area: 'automation',
    description: 'Switches an automation on, or pauses it. The person always confirms it on the card. It then runs with the rights of this person. Needs the id from find_automations or the draft.',
    parameters: input({ automationId: text('Id of the automation'), isOn: { type: 'boolean', description: 'true switches it on, false pauses it' } }, ['automationId', 'isOn']),
    async prepare(wanted, context) {
      if (typeof wanted.isOn !== 'boolean') throw toolError('isOn has to be true or false.');
      const workflow = await getWorkflow(context.user, wanted.automationId);
      const { problems } = wanted.isOn ? await checkInput(context.user, workflow) : { problems: [] };
      if (problems.length) throw toolError(`It cannot be switched on yet: ${problems.join(' ')}`);
      if ((workflow.status === 'ACTIVE' && !(wanted.isOn && workflow.hasChanges)) === wanted.isOn) throw toolError(`It is ${wanted.isOn ? 'on' : 'off'} already.`);
      return {
        key: [workflow.id, wanted.isOn, workflow.revision], asServer: true, confirm: wanted.isOn ? 'From then on it runs by itself, with your rights.' : 'It stops reacting until it is switched on again.', card: { title: workflow.name, details: [...inLines(workflow.explanation), ['State', wanted.isOn ? 'Switch on' : 'Pause']] },
        async run() { await setStatus(by(context), workflow.id, wanted.isOn ? 'ACTIVE' : 'PAUSED'); return { type: 'workflow', id: workflow.id, link: page(`/automation?workflow=${workflow.id}`, 'Open automation') }; }
      };
    }
  }
];

/** "When: …" as a name and a value for the card. */
function inLines(explanation) {
  return explanation.split('\n').filter(Boolean).map((line) => { const [name, ...rest] = line.split(': '); return rest.length ? [name, rest.join(': ')] : ['Also', line]; });
}
