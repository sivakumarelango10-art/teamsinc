/**
 * What the Copilot can look up in the modules around the tasks: leave, time, capacity, knowledge, goals, meetings, requests,
 * incidents, recognition and automations. Every tool calls the service of the page, so a person finds the same here as there.
 * `area` says when the AI gets a tool, see copilotAreas.js.
 */
import { ACTIONS, entityOf, EVERY, FIELDS, OPERATORS, PEOPLE_OF, TRIGGERS, WORDS_OF } from '../../src/utils/workflowCatalog.js';
import { ROLE_REFS } from '../../src/utils/workflowRules.js';
import { addDays } from '../utils/workdays.js';
import { getCapacity, suggestPeople } from './capacityService.js';
import { departmentNamed, findTask, personNamed } from './copilotFinders.js';
import { day, flag, input, isEmpty, MANAGERS, oneOf, text, toolError } from './copilotInput.js';
import { getGoal, listGoals } from './goalService.js';
import { getIncident, listIncidents, SEVERITIES } from './incidentService.js';
import { articleLink, getArticle, listArticles, listSpaces, searchKnowledge } from './knowledgeService.js';
import { getAvailability, getLeaveOverview, workspaceToday } from './leaveService.js';
import { getRoom } from './meetingRoomService.js';
import { listKudos } from './recognitionService.js';
import { getRequest, listCategories, listRequests } from './requestService.js';
import { listSurveys } from './surveyService.js';
import { getTimeReport, getTimer, getWeek } from './timeService.js';
import { getOptions, getRun, listRuns, listWorkflows } from './workflowService.js';

const MAX_ROWS = 25;
const MAX_TEXT = 6000;
const limited = (rows) => ({ shown: Math.min(rows.length, MAX_ROWS), hasMore: rows.length > MAX_ROWS, items: rows.slice(0, MAX_ROWS) });
const nameOf = (person) => person?.full_name || null;
const cut = (value, length = 300) => (value && value.length > length ? `${value.slice(0, length)}…` : value || '');
const hours = (seconds) => Math.round(seconds / 360) / 10;
const HERE = 'Part of the department name';

export const MODULE_TOOLS = [
  // ─── Leave ────────────────────────────────────────────────────────────────
  {
    name: 'get_my_leave', label: 'Your leave', area: 'leave',
    description: 'Leave of this person in a year: their requests with the state of the approval, the days that are left, and the kinds of leave that exist.',
    parameters: input({ year: text('Year, such as 2026. This year when left out') }),
    run: async (wanted, { user }) => {
      const { year, balances, categories, mine, holidays } = await getLeaveOverview(user, { year: wanted.year });
      return {
        year, kinds: categories.filter(({ isActive }) => isActive).map(({ id, name, description, needsDocument, allowsHalfDay }) => ({ name, description, needsDocument, allowsHalfDay, daysLeft: balances.find(({ categoryId }) => categoryId === id)?.remaining ?? 'no limit is set' })),
        requests: mine.slice(0, MAX_ROWS).map(({ id, category, startsOn, endsOn, part, days, status }) => ({ leaveId: id, kind: category.name, from: startsOn, to: endsOn, part, days, status })), holidays: holidays.map(({ day: date, name }) => ({ day: date, name }))
      };
    }
  },
  {
    name: 'find_availability', label: 'Who is available', area: 'leave', isNames: true,
    description: 'Who is away, out of office or works from home in a period, and public holidays. Reasons and kinds of leave are private and never shown.',
    parameters: input({ from: text('First day, YYYY-MM-DD. Today when left out'), to: text('Last day, YYYY-MM-DD. The same day when left out'), department: text(HERE) }),
    async run(wanted, context) {
      const from = day(wanted.from, 'from') || await workspaceToday();
      const department = await departmentNamed(wanted.department, context);
      const { people, away, holidays } = await getAvailability(context.user, { from, to: day(wanted.to, 'to') || from, departmentId: department?.id });
      const names = new Map(people.map(({ id, full_name: name }) => [id, name]));
      const absent = new Set(away.filter(({ effect }) => effect !== 'REMOTE').map(({ profileId }) => profileId));
      return { from, to: wanted.to || from, department: department?.name, notAvailable: away.map(({ profileId, startsOn, endsOn, part, effect }) => ({ person: names.get(profileId), from: startsOn, to: endsOn, part, how: effect })), availableAllTheTime: people.filter(({ id }) => !absent.has(id)).map(({ full_name: name }) => name), holidays };
    }
  },

  // ─── Time ─────────────────────────────────────────────────────────────────
  {
    name: 'get_timesheet', label: 'Timesheet', area: 'time',
    description: 'Recorded time of one week: entries, total, whether the week was sent for approval, and the timer that runs. Without a person it is the own time of the person who asks.',
    parameters: input({ week: text('Any day of the week, YYYY-MM-DD. This week when left out'), person: text('Part of the name of another person') }),
    async run(wanted, context) {
      const person = await personNamed(wanted.person, context);
      const week = await getWeek(context.user, { week: day(wanted.week, 'week'), person: person?.id });
      const timer = week.isMine ? await getTimer(context.user) : null;
      return {
        person: nameOf(week.person), from: week.weekStart, to: week.weekEnd, state: week.sheet?.status || 'NOT_SENT', totalHours: hours(week.entries.reduce((sum, { seconds }) => sum + seconds, 0)),
        entries: week.entries.slice(0, 60).map(({ workDate, seconds, taskTitle, projectName, description, isBillable }) => ({ day: workDate, hours: hours(seconds), task: taskTitle, project: projectName, description: cut(description), isBillable })),
        ...(timer && { timer: { state: timer.timer, task: timer.taskTitle, project: timer.projectName, since: timer.runningSince } }),
        note: week.isMine ? undefined : 'Only entries that the person who asks may see are listed.'
      };
    }
  },
  {
    name: 'get_time_report', label: 'Time report', area: 'time',
    description: 'Recorded hours of a period by project, person and task, with the estimate of the tasks. Good for a weekly report.',
    parameters: input({ from: text('First day, YYYY-MM-DD'), to: text('Last day, YYYY-MM-DD'), person: text('Part of the name of a person'), department: text(HERE) }, ['from', 'to']),
    async run(wanted, context) {
      const [person, department] = [await personNamed(wanted.person, context), await departmentNamed(wanted.department, context)];
      const report = await getTimeReport(context.user, { from: wanted.from, to: wanted.to, person: person?.id, department: department?.id });
      return {
        totalHours: hours(report.totals.seconds), billableHours: hours(report.totals.billableSeconds), projects: report.projects.slice(0, MAX_ROWS).map(({ name, seconds }) => ({ project: name || 'Without a project', hours: hours(seconds) })),
        people: report.people.slice(0, MAX_ROWS).map(({ person: who, seconds }) => ({ person: nameOf(who), hours: hours(seconds) })),
        tasks: report.tasks.slice(0, MAX_ROWS).map((task) => ({ task: task.title, status: task.status, project: task.projectName, hours: hours(task.seconds), hoursOfTheWholeTask: hours(task.totalSeconds), estimatedHours: task.estimatedHours }))
      };
    }
  },

  // ─── Capacity ─────────────────────────────────────────────────────────────
  {
    name: 'get_workload', label: 'Workload', area: 'capacity', isNames: true,
    description: 'Planned and available hours of people for each week, who is overloaded, planned hours of projects and conflicts such as a deadline during leave. Answers who has too much or too little and which project is overallocated.',
    parameters: input({ department: text(HERE), from: text('A day in the first week, YYYY-MM-DD. This week when left out'), weeks: { type: 'integer', description: 'How many weeks, 1 to 8. 4 when left out' } }),
    async run(wanted, context) {
      const department = await departmentNamed(wanted.department, context);
      const { periods, people, projects, conflicts } = await getCapacity(context.user, { from: day(wanted.from, 'from'), count: Math.min(8, Number(wanted.weeks) || 4), department: department?.id });
      return {
        weeks: periods.map(({ from }) => from), department: department?.name,
        people: people.slice(0, 40).map((person) => ({
          name: person.full_name, departments: person.departments.map(({ name }) => name), openTasks: person.openTasks, tasksWithoutEstimate: person.withoutEstimate,
          weeks: person.periods.map(({ from, available, planned, remaining, load, state }) => ({ from, availableHours: available, plannedHours: planned, freeHours: remaining, loadPercent: load, state }))
        })),
        projects: projects.slice(0, MAX_ROWS).map(({ name, periods: planned, people: team, overloaded }) => ({ name, plannedHoursPerWeek: planned, people: team.map(nameOf), overloadedPeople: overloaded })),
        conflicts: conflicts.slice(0, MAX_ROWS).map(({ type, person, day: date, task, hours: planned, available }) => ({ type, person, day: date, task, plannedHours: planned, availableHours: available })),
        note: 'Worked out from recorded schedules, leave, estimates and reservations. A task without an estimate counts zero hours, so say so when there are any.'
      };
    }
  },
  {
    name: 'suggest_people', label: 'People with time', area: 'capacity', isNames: true,
    description: 'People with the most free hours until a deadline, for a task or a number of hours. A suggestion only: it does not know skills. Assign with update_task when asked.',
    parameters: input({ taskId: text('Id of the task, from find_tasks'), hours: { type: 'number', description: 'Hours the work takes, when known' }, until: text('Deadline, YYYY-MM-DD'), department: text(HERE) }),
    async run(wanted, context) {
      const task = isEmpty(wanted.taskId) ? null : await findTask(wanted.taskId, context);
      const department = await departmentNamed(wanted.department || task?.department, context);
      const today = await workspaceToday();
      const deadline = day(wanted.until, 'until') || task?.deadline?.slice(0, 10);
      const until = deadline && deadline >= today ? deadline : addDays(today, 13);
      const people = await suggestPeople(context.user, { hours: wanted.hours, until, department: department?.id });
      return { until, department: department?.name, task: task?.name, people: people.slice(0, 10), note: 'Free hours after leave, holidays, estimated tasks and reservations.' };
    }
  },

  // ─── Knowledge ────────────────────────────────────────────────────────────
  {
    name: 'search_knowledge', label: 'Knowledge base', area: 'knowledge',
    description: 'Finds published articles that answer a question about how things are done here: guides, policies, processes. Returns the fitting parts and the link of each article. Answer only from these parts, and link the article.',
    parameters: input({ question: text('The question or the key words') }, ['question']),
    run: async (wanted, { user }) => {
      const found = await searchKnowledge(user, wanted.question);
      return found.length ? { articles: found.map(({ id, title, space, isOutdated, publishedAt, link, parts }) => ({ articleId: id, title, space, link, publishedAt, isOutdated, parts })) } : { articles: [], note: 'No article that this person may read fits. Say so instead of guessing.' };
    }
  },
  {
    name: 'get_article', label: 'Article', area: 'knowledge',
    description: 'The whole text of an article, for a summary or a detailed question. Needs the id from search_knowledge or find_articles.',
    parameters: input({ articleId: text('Id of the article') }, ['articleId']),
    run: async (wanted, { user }) => {
      const article = await getArticle(user, wanted.articleId);
      return { title: article.title, space: article.spaceName, version: article.version, owner: nameOf(article.owner), publishedAt: article.publishedAt, reviewDueOn: article.reviewDueOn, isOutdated: article.isOutdated, link: articleLink(article.id), text: cut(article.body, 12_000), isShortened: article.body.length > 12_000 };
    }
  },
  {
    name: 'find_articles', label: 'Articles', area: 'knowledge',
    description: 'Lists articles: all, the outdated ones that should be checked again, or own drafts. Also names the spaces and whether this person may write there.',
    parameters: input({ list: text('Which list. All when left out', ['all', 'outdated', 'drafts', 'favourites']), search: text('Words in the title or text') }),
    run: async (wanted, { user }) => ({
      ...limited((await listArticles(user, { box: wanted.list || 'all', search: wanted.search, limit: MAX_ROWS + 1 })).map(({ id, title, spaceName, category, owner, reviewDueOn, isOutdated }) => ({ articleId: id, title, space: spaceName, category, owner: nameOf(owner), reviewDueOn, isOutdated, link: articleLink(id) }))),
      spaces: (await listSpaces(user)).map(({ name, canEdit }) => ({ name, mayWrite: canEdit }))
    })
  },

  // ─── Goals ────────────────────────────────────────────────────────────────
  {
    name: 'find_goals', label: 'Goals', area: 'goals',
    description: 'Goals (OKRs) with progress, health and why, and their key results. Use atRiskOnly for goals that need attention.',
    parameters: input({ level: text('Only this level', ['ORGANIZATION', 'DEPARTMENT', 'TEAM', 'INDIVIDUAL']), status: text('Active when left out', ['ACTIVE', 'COMPLETED', 'CLOSED', 'CANCELLED']), mineOnly: flag('Only goals this person looks after'), atRiskOnly: flag('Only goals that are at risk or overdue'), department: text(HERE), search: text('Words in the title') }),
    async run(wanted, context) {
      const department = await departmentNamed(wanted.department, context);
      const goals = await listGoals(context.user, { status: wanted.status || 'ACTIVE', level: wanted.level, owner: wanted.mineOnly === true ? 'me' : undefined, department: department?.id, search: wanted.search });
      return limited(goals.filter(({ health }) => !wanted.atRiskOnly || ['AT_RISK', 'OFF_TRACK'].includes(health.state)).map((goal) => ({
        goalId: goal.id, title: goal.title, level: goal.level, owner: nameOf(goal.owner), department: goal.department?.name, project: goal.project?.name, from: goal.startsOn, to: goal.targetOn, status: goal.status, progressPercent: goal.progress, health: goal.health,
        keyResults: goal.results.map(({ id, title, kind, value, progress }) => ({ resultId: id, title, kind, value, progressPercent: progress }))
      })));
    }
  },
  {
    name: 'get_goal', label: 'Goal', area: 'goals',
    description: 'One goal with its key results, steps, latest updates and check-ins. Needs the id from find_goals.',
    parameters: input({ goalId: text('Id of the goal') }, ['goalId']),
    run: async (wanted, { user }) => {
      const goal = await getGoal(user, wanted.goalId);
      return {
        title: goal.title, description: cut(goal.description, 1500), level: goal.level, owner: nameOf(goal.owner), from: goal.startsOn, to: goal.targetOn, status: goal.status, progressPercent: goal.progress, health: goal.health, mayChange: goal.canManage,
        keyResults: goal.results.map(({ id, title, kind, value, progress, steps }) => ({ resultId: id, title, kind, value, progressPercent: progress, ...(steps?.length && { steps: steps.map(({ title: step, isDone }, index) => ({ number: index + 1, step, isDone })) }) })),
        updates: goal.updates.slice(0, 10).map(({ before, after, note, at, author }) => ({ before, after, note, at, by: nameOf(author) })),
        checkins: goal.checkins.slice(0, 3).map(({ progress, confidence, achievements, blockers, risks, nextSteps, at }) => ({ progress, confidence, achievements, blockers, risks, nextSteps, at }))
      };
    }
  },

  // ─── Meetings ─────────────────────────────────────────────────────────────
  {
    name: 'get_meeting_notes', label: 'Meeting notes', area: 'meetings',
    description: 'Shared notes, objectives, agenda, decisions, action items and open questions of a meeting, and what is still open from the one before. For summaries, decisions and follow-ups. Needs the id from find_meetings.',
    parameters: input({ meetingId: text('Id of the meeting') }, ['meetingId']),
    run: async (wanted, { user }) => {
      const room = await getRoom(user, wanted.meetingId);
      const items = (rows) => rows.map(({ kind, body, owner, dueOn, isDone, task }) => ({ kind, text: body, person: nameOf(owner), dueOn, isDone, task: task?.title }));
      return {
        title: room.meeting.title, starts: room.meeting.startTime, objectives: room.objectives, notes: cut(room.notes, 12_000), summary: cut(room.summary, MAX_TEXT), items: items(room.items), openFromTheMeetingBefore: items(room.openBefore), invited: room.invited.map(({ person }) => nameOf(person)), link: `/meetings/${wanted.meetingId}`,
        ...(!room.notes && !room.items.length && { note: 'Nothing was written down in this meeting. Say so and do not guess what was discussed.' })
      };
    }
  },

  // ─── Requests ─────────────────────────────────────────────────────────────
  {
    name: 'find_requests', label: 'Requests', area: 'requests',
    description: 'Requests in the Approval Centre: "inbox" waits for the decision of this person, "mine" are their own, "overdue" are late. Also names the kinds of request that exist.',
    parameters: input({ list: text('Which list. inbox when left out', ['inbox', 'mine', 'approved', 'rejected', 'overdue', 'recent', 'all']), search: text('Title, person or number such as REQ-0004') }),
    run: async (wanted, { user }) => ({
      ...limited((await listRequests(user, { box: oneOf(wanted.list, ['inbox', 'mine', 'approved', 'rejected', 'overdue', 'recent', 'all'], 'list') || 'inbox', search: wanted.search, limit: MAX_ROWS + 1 })).map((row) => ({
        requestId: row.id, number: row.reference, title: row.title, kind: row.category.name, by: nameOf(row.requester), priority: row.priority, status: row.status, waitsFor: nameOf(row.approver) || row.approverRole, decideBy: row.dueAt, isOverdue: row.isOverdue, thisPersonMayDecide: row.canDecide
      }))),
      kinds: (await listCategories()).filter(({ isActive, kind }) => isActive && ['GENERAL', 'PROJECT_ACCESS', 'DEPARTMENT_TRANSFER'].includes(kind)).map(({ name, description }) => ({ name, description }))
    })
  },
  {
    name: 'get_request', label: 'Request', area: 'requests',
    description: 'One request with its text, every step of the approval, who decides now and what was written. Explains why a request still waits. Needs the id from find_requests.',
    parameters: input({ requestId: text('Id of the request') }, ['requestId']),
    run: async (wanted, { user }) => {
      const request = await getRequest(user, wanted.requestId);
      return {
        number: request.reference, title: request.title, kind: request.category.name, by: nameOf(request.requester), description: cut(request.description, 3000), status: request.status, submittedAt: request.submittedAt, decideBy: request.dueAt, isOverdue: request.isOverdue, thisPersonMayDecide: request.canDecide,
        steps: request.stages.map(({ position, status, approver, approverRole, decidedBy, decidedAt, note }) => ({ step: position + 1, status, decides: nameOf(approver) || approverRole, decidedBy: nameOf(decidedBy), decidedAt, note })), comments: request.comments.slice(-10).map(({ author, body, at }) => ({ by: nameOf(author), text: cut(body), at }))
      };
    }
  },

  // ─── Incidents ────────────────────────────────────────────────────────────
  {
    name: 'find_incidents', label: 'Incidents', area: 'incidents',
    description: 'Incidents: problems with the app, a deployment, a service or security, with severity (P0 is the worst), status and owner.',
    parameters: input({ openOnly: flag('Leave out resolved and closed ones'), severity: text('Only this severity', SEVERITIES), search: text('Title, service or number such as INC-3') }),
    run: async (wanted, { user }) => limited((await listIncidents(user, { state: wanted.openOnly === true ? 'open' : undefined, severity: wanted.severity, search: wanted.search, limit: MAX_ROWS + 1 })).map((row) => ({
      incidentId: row.id, number: row.reference, title: row.title, severity: row.severity, type: row.type, status: row.status, service: row.service, owner: nameOf(row.owner), detectedAt: row.detectedAt, resolvedAt: row.resolvedAt })))
  },
  {
    name: 'get_incident', label: 'Incident', area: 'incidents',
    description: 'One incident with its timeline, impact, cause, resolution and related incidents. For a summary or an analysis. A HYPOTHESIS in the timeline is only a guess. Needs the id from find_incidents.',
    parameters: input({ incidentId: text('Id of the incident') }, ['incidentId']),
    run: async (wanted, { user }) => {
      const found = await getIncident(user, wanted.incidentId);
      return {
        number: found.reference, title: found.title, severity: found.severity, type: found.type, status: found.status, service: found.service, impact: cut(found.impact, 1500), description: cut(found.description, 3000), owner: nameOf(found.owner), reportedBy: nameOf(found.reporter), detectedAt: found.detectedAt, resolvedAt: found.resolvedAt,
        rootCause: found.rootCause || 'not written down', resolution: found.resolution || 'none yet', deployment: found.deployment, mayChange: found.canManage,
        timeline: found.updates.slice(-30).map(({ at, kind, body, status, origin, author }) => ({ at, kind, status, text: cut(body, 800), by: origin === 'AI' ? 'proposed by an AI' : nameOf(author) || 'the app' })), related: found.related.map(({ reference, title, status }) => ({ number: reference, title, status }))
      };
    }
  },

  // ─── Recognition ──────────────────────────────────────────────────────────
  {
    name: 'find_recognition', label: 'Recognition', area: 'recognition',
    description: 'Recognitions (kudos) that this person may read, and open surveys with whether they answered. There are no rankings, so never make one.',
    parameters: input({ list: text('All when left out', ['all', 'received', 'sent']), department: text(HERE) }),
    async run(wanted, context) {
      const department = await departmentNamed(wanted.department, context);
      const { kudos, hasMore } = await listKudos(context.user, { box: wanted.list, department: department?.id, limit: MAX_ROWS });
      return {
        hasMore, items: kudos.map(({ kind, message, sender, recipients, project, createdAt }) => ({ kind, message: cut(message), from: nameOf(sender), to: (recipients || []).map(nameOf), project: project?.name, at: createdAt })),
        openSurveys: (await listSurveys(context.user)).filter(({ isOpen }) => isOpen).map(({ title, closesOn, hasAnswered }) => ({ title, closesOn, hasAnswered }))
      };
    }
  },

  // ─── Automations ──────────────────────────────────────────────────────────
  {
    name: 'find_automations', label: 'Automations', area: 'automation', roles: MANAGERS,
    description: 'Automations with what they do in words, whether they are on, and how often they ran and failed in 30 days.',
    parameters: input({ search: text('Part of the name') }),
    run: async (wanted, { user }) => limited((await listWorkflows(user, { search: wanted.search })).map(({ id, name, status, explanation, pausedReason, owner, runs }) => ({ automationId: id, name, status, does: explanation, pausedReason, owner: nameOf(owner), runsIn30Days: runs })))
  },
  {
    name: 'find_automation_runs', label: 'Runs of automations', area: 'automation', roles: MANAGERS,
    description: 'The latest runs of automations with their result. Use status FAILED to find what went wrong.',
    parameters: input({ automationId: text('Only this automation'), status: text('Only this result', ['QUEUED', 'RUNNING', 'WAITING', 'SUCCEEDED', 'SKIPPED', 'FAILED', 'CANCELLED']) }),
    run: async (wanted, { user }) => limited((await listRuns(user, { workflow: wanted.automationId, status: wanted.status, limit: MAX_ROWS + 1 })).map(({ id, status, subject, error, attempts, createdAt, workflow }) => ({ runId: id, automation: workflow.name, about: subject, status, error, attempts, at: createdAt })))
  },
  {
    name: 'get_automation_run', label: 'Run of an automation', area: 'automation', roles: MANAGERS,
    description: 'Every step of one run with its result, to explain what happened and why it failed. Needs the id from find_automation_runs.',
    parameters: input({ runId: text('Id of the run') }, ['runId']),
    run: async (wanted, { user }) => {
      const run = await getRun(user, wanted.runId);
      return { automation: run.workflow.name, about: run.subject, status: run.status, error: run.error, attempts: run.attempts, triesAgainAt: run.status === 'QUEUED' ? run.tryAt : null, steps: run.steps.map(({ kind, status, title, detail, at }) => ({ kind, status, title, detail, at })) };
    }
  },
  {
    name: 'get_automation_parts', label: 'Parts of an automation', area: 'automation', roles: MANAGERS, isNames: true,
    description: 'What an automation can be made of. Without a trigger it lists all triggers. With a trigger it returns the fields to check, the people it can reach, the words for texts and all actions with their settings. Always call it with the trigger before draft_automation.',
    parameters: input({ trigger: text('Key of a trigger', Object.keys(TRIGGERS)) }),
    async run(wanted, { user }) {
      if (isEmpty(wanted.trigger)) return { triggers: Object.entries(TRIGGERS).map(([key, [group, label]]) => ({ key, group, label })) };
      const entity = entityOf(wanted.trigger);
      if (!entity) throw toolError('There is no such trigger. Call this without a trigger to see all.');
      const options = await getOptions(user);
      const settings = TRIGGERS[wanted.trigger][3];
      return {
        trigger: wanted.trigger,
        triggerConfig: settings === 'schedule' ? { every: EVERY.map(([key]) => key), weekday: '1 (Monday) to 7, for WEEK', day: '1 to 28, for MONTH', time: 'HH:MM' } : settings ? Object.fromEntries(Object.entries(settings).map(([key, [label, min, max, start]]) => [key, `${label}, ${min} to ${max}, usually ${start}`])) : {},
        fields: Object.entries(FIELDS[entity]).map(([key, [label, type, choices]]) => ({ field: key, label, type, operators: Object.keys(OPERATORS[type]), ...(choices && { values: choices.map(([value]) => value) }) })),
        people: { ...Object.fromEntries(Object.entries(PEOPLE_OF[entity]).map(([key, label]) => [`ref:${key}`, label])), ...ROLE_REFS, '<id from find_people>': 'one person', note: 'A role fits only where a list of people is asked for' },
        words: WORDS_OF[entity].map((word) => `{{${word}}}`),
        actions: Object.entries(ACTIONS).filter(([, action]) => (!action.entity || action.entity === entity) && (action.integration !== 'email' || options.canSendMail)).map(([type, { label, fields }]) => ({ type, label, config: Object.fromEntries(Object.entries(fields).map(([key, [name, kind, more]]) => [key, `${name}: ${kind}${more?.isRequired ? ', required' : ''}${more?.choices ? `, one of ${more.choices.map(([value]) => value).join(', ')}` : ''}`])) })),
        departments: options.departments, projects: options.projects.slice(0, 60), groups: options.groups.slice(0, 40), goalResults: options.goalResults.slice(0, 40),
        shape: '{"name","description","trigger","triggerConfig":{},"conditions":{"match":"ALL|ANY","groups":[{"match":"ALL|ANY","rules":[{"field","operator","value"}]}]},"actions":[{"type","config":{}}],"settings":{"needsApproval":false,"hourlyLimit":20,"maxRetries":2,"tells":"FAILURE"}}'
      };
    }
  }
];
