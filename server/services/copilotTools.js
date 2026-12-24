import { query, readAs, sanitizeDbErrorMessage } from '../db.js';
import { actionsFor, performAction } from './copilotEngine.js';
import { openAreaTool } from './copilotAreas.js';
import { BUG_STATUS, day, findRow, flag, input, isEmpty, MANAGERS, oneOf, PRIORITY, PROJECT_STATUS, SEVERITY, TASK_STATUS, text } from './copilotInput.js';
import { MODULE_TOOLS } from './copilotModuleTools.js';
import { ORGANIZATION_TOOLS } from './copilotOrganization.js';
import { SERVICE_TOOLS } from './copilotServices.js';
import { DIAGNOSTIC_TOOLS } from './diagnosticTools.js';
import { SEARCH_KINDS, searchWorkspace } from './searchService.js';

const MAX_ROWS = 25;

/** Collects the conditions of a query and their values. */
function filters(first = []) {
  const values = [...first];
  const conditions = ['true'];
  return {
    values,
    add(value, condition) {
      if (isEmpty(value)) return;
      values.push(value);
      conditions.push(condition.replaceAll('?', `$${values.length}`));
    },
    when(isOn, condition) { if (isOn) conditions.push(condition); },
    get sql() { return conditions.join(' AND '); }
  };
}
const like = (value) => (value ? `%${String(value).slice(0, 100).replace(/[\\%_]/g, '\\$&')}%` : null);
const limited = (rows) => ({ shown: Math.min(rows.length, MAX_ROWS), hasMore: rows.length > MAX_ROWS, items: rows.slice(0, MAX_ROWS) });
const TODAY = '(now() AT TIME ZONE $1)::date';
const OPEN_TASK = "t.status NOT IN ('COMPLETED', 'CANCELLED')";

// `isNames`: returns nothing that other people could have written as an instruction to the AI.
const READ_TOOLS = [
  {
    name: 'get_overview', label: 'Workspace overview',
    description: 'Counts of tasks, bug reports, tickets, projects, people and coming meetings. Good for a briefing or a general question.',
    parameters: input(),
    run: (_, { read, timeZone }) => read(async (sql) => {
      const [tasks, others, meetings] = [
        await sql(`SELECT t.status, count(*)::int AS count, (count(*) FILTER (WHERE t.deadline < ${TODAY} AND ${OPEN_TASK}))::int AS overdue FROM public.tasks t GROUP BY 1`, [timeZone]),
        await sql(`SELECT (SELECT count(*)::int FROM public.bug_reports WHERE status IN ('OPEN', 'IN_PROGRESS')) AS "openBugs",
          (SELECT count(*)::int FROM public.bug_reports WHERE status IN ('OPEN', 'IN_PROGRESS') AND severity = 'CRITICAL') AS "criticalBugs",
          (SELECT count(*)::int FROM public.tickets WHERE status NOT IN ('RESOLVED', 'CLOSED', 'REJECTED')) AS "openTickets",
          (SELECT count(*)::int FROM public.projects WHERE status = 'ACTIVE') AS "activeProjects",
          (SELECT count(*)::int FROM public.profiles WHERE is_active) AS "activePeople",
          (SELECT count(*)::int FROM public.departments) AS departments`),
        await sql(`SELECT title, start_time AS starts FROM public.meetings WHERE status = 'SCHEDULED' AND end_time > now() ORDER BY start_time LIMIT 5`)
      ];
      return { tasks, ...others[0], nextMeetings: meetings };
    })
  },
  {
    name: 'search_workspace', label: 'Search',
    description: 'Finds anything by words: tasks, projects, people, departments, meetings, articles, requests, incidents, goals and time records. Gives ids and links. Good when it is not clear what kind of thing is meant.',
    parameters: input({ words: text('The words to look for'), kind: text('Only this kind', SEARCH_KINDS) }, ['words']),
    run: async (wanted, { user }) => ({ found: (await searchWorkspace(user, { q: wanted.words, kind: wanted.kind })).map(({ kind, hasMore, items }) => ({ kind, hasMore, items })) })
  },
  {
    name: 'find_tasks', label: 'Tasks',
    description: 'Tasks with status, priority, deadline, person, department, project and progress.',
    parameters: input({
      status: text('Only this status', TASK_STATUS), openOnly: flag('Leave out completed and cancelled tasks'), overdueOnly: flag('Only open tasks after their deadline'),
      priority: text('Only this priority', PRIORITY), person: text('Part of the name of the assigned person'), project: text('Part of the project name'),
      department: text('Part of the department name'), dueBefore: text('Only tasks due on or before this date, YYYY-MM-DD'), search: text('Words in the title or description')
    }),
    run: (wanted, { read, timeZone }) => read(async (sql) => {
      const where = filters([timeZone]);
      where.add(oneOf(wanted.status, TASK_STATUS, 'status'), 't.status = ?');
      where.add(oneOf(wanted.priority, PRIORITY, 'priority'), 't.priority = ?');
      where.add(like(wanted.person), 'p.full_name ILIKE ?');
      where.add(like(wanted.project), 'pr.name ILIKE ?');
      where.add(like(wanted.department), 'd.name ILIKE ?');
      where.add(day(wanted.dueBefore, 'dueBefore'), 't.deadline <= ?::date');
      where.add(like(wanted.search), '(t.title ILIKE ? OR t.description ILIKE ?)');
      where.when(wanted.openOnly || wanted.overdueOnly, OPEN_TASK);
      where.when(wanted.overdueOnly, `t.deadline < ${TODAY}`);
      return limited(await sql(
        `SELECT t.id, t.title, t.status, t.priority, t.deadline::text, t.progress_percentage AS progress, p.full_name AS person, d.name AS department, pr.name AS project,
           (t.deadline < ${TODAY} AND ${OPEN_TASK}) AS "isOverdue"
         FROM public.tasks t LEFT JOIN public.profiles p ON p.id = t.assigned_to LEFT JOIN public.departments d ON d.id = t.department_id LEFT JOIN public.projects pr ON pr.id = t.project_id
         WHERE ${where.sql} ORDER BY (${OPEN_TASK}) DESC, t.deadline NULLS LAST LIMIT ${MAX_ROWS + 1}`, where.values));
    })
  },
  {
    name: 'find_projects', label: 'Projects', isNames: true, // only the Founder and Admins write these texts
    description: 'Projects with status, dates, owner, open and overdue tasks and unfinished milestones.',
    parameters: input({ status: text('Only this status', PROJECT_STATUS), search: text('Part of the name or description') }),
    run: (wanted, { read, timeZone }) => read(async (sql) => {
      const where = filters([timeZone]);
      where.add(oneOf(wanted.status, PROJECT_STATUS, 'status'), 'pr.status = ?');
      where.add(like(wanted.search), '(pr.name ILIKE ? OR pr.description ILIKE ?)');
      return limited(await sql(
        `SELECT pr.id, pr.name, left(pr.description, 300) AS description, pr.status, pr.priority, pr.start_date::text AS "startDate", pr.due_date::text AS "dueDate", o.full_name AS owner,
           (SELECT count(*)::int FROM public.project_members m WHERE m.project_id = pr.id) AS members, count(t.id)::int AS tasks,
           (count(t.id) FILTER (WHERE t.status = 'COMPLETED'))::int AS "completedTasks", (count(t.id) FILTER (WHERE ${OPEN_TASK} AND t.deadline < ${TODAY}))::int AS "overdueTasks",
           (SELECT json_agg(json_build_object('title', s.title, 'status', s.status, 'due', s.due_date) ORDER BY s.sort_order) FROM public.project_milestones s WHERE s.project_id = pr.id AND s.status <> 'COMPLETED') AS "openMilestones"
         FROM public.projects pr LEFT JOIN public.profiles o ON o.id = pr.owner_id LEFT JOIN public.tasks t ON t.project_id = pr.id
         WHERE ${where.sql} GROUP BY pr.id, o.full_name ORDER BY pr.due_date NULLS LAST LIMIT ${MAX_ROWS + 1}`, where.values));
    })
  },
  {
    name: 'find_people', label: 'People', isNames: true,
    description: 'People in the workspace with role, departments and open tasks. Gives the ids that actions need. Always use it before writing to or assigning something to somebody.',
    parameters: input({ name: text('Part of the name'), department: text('Part of the department name') }),
    run: (wanted, { read, timeZone }) => read(async (sql) => {
      const where = filters([timeZone]);
      where.add(like(wanted.name), 'p.full_name ILIKE ?');
      where.add(like(wanted.department), 'EXISTS (SELECT 1 FROM public.department_members m JOIN public.departments d ON d.id = m.department_id WHERE m.user_id = p.id AND d.name ILIKE ?)');
      return limited(await sql(
        `SELECT p.id, p.full_name AS name, p.role, (SELECT string_agg(d.name, ', ' ORDER BY d.name) FROM public.department_members m JOIN public.departments d ON d.id = m.department_id WHERE m.user_id = p.id) AS departments,
           (count(t.id) FILTER (WHERE ${OPEN_TASK}))::int AS "openTasks", (count(t.id) FILTER (WHERE ${OPEN_TASK} AND t.deadline < ${TODAY}))::int AS "overdueTasks"
         FROM public.profiles p LEFT JOIN public.tasks t ON t.assigned_to = p.id WHERE p.is_active AND ${where.sql} GROUP BY p.id ORDER BY p.full_name LIMIT ${MAX_ROWS + 1}`, where.values));
    })
  },
  {
    name: 'find_departments', label: 'Departments', isNames: true,
    description: 'Departments with members, open and overdue tasks, and how many people are planned there on a day.',
    parameters: input({ date: text('Day of the daily plan, YYYY-MM-DD. Today when left out') }),
    run: (wanted, { read, timeZone }) => read(async (sql) => limited(await sql(
      `SELECT d.id, d.name, left(d.description, 200) AS description, (SELECT count(*)::int FROM public.department_members m WHERE m.department_id = d.id) AS members,
         (SELECT count(*)::int FROM public.tasks t WHERE t.department_id = d.id AND ${OPEN_TASK}) AS "openTasks",
         (SELECT count(*)::int FROM public.tasks t WHERE t.department_id = d.id AND ${OPEN_TASK} AND t.deadline < ${TODAY}) AS "overdueTasks",
         (SELECT string_agg(p.full_name, ', ' ORDER BY p.full_name) FROM public.daily_assignments a JOIN public.daily_plans dp ON dp.id = a.plan_id JOIN public.profiles p ON p.id = a.user_id
           WHERE a.department_id = d.id AND dp.plan_date = COALESCE($2::date, ${TODAY})) AS "plannedThatDay"
       FROM public.departments d ORDER BY d.name LIMIT ${MAX_ROWS + 1}`, [timeZone, day(wanted.date, 'date')])))
  },
  {
    name: 'find_meetings', label: 'Meetings',
    description: 'Meetings this person can see, with times, organiser, answers to the invitation and attendance.',
    parameters: input({ when: text('Coming meetings or past ones', ['coming', 'past']), search: text('Words in the title or agenda') }),
    run: (wanted, { read }) => read(async (sql) => {
      const isPast = oneOf(wanted.when, ['coming', 'past'], 'when') === 'past';
      const where = filters();
      where.add(like(wanted.search), '(m.title ILIKE ? OR m.agenda ILIKE ?)');
      where.when(true, isPast ? 'm.end_time <= now()' : 'm.end_time > now()');
      return limited(await sql(
        `SELECT m.id, m.title, m.start_time AS starts, m.end_time AS ends, m.status, m.meeting_type AS type, c.full_name AS organiser, left(m.agenda, 300) AS agenda,
           (SELECT json_object_agg(status, count) FROM (SELECT status, count(*)::int FROM public.meeting_participants WHERE meeting_id = m.id GROUP BY 1) a) AS invitations,
           (SELECT json_object_agg(status, count) FROM (SELECT status, count(*)::int FROM public.meeting_attendance WHERE meeting_id = m.id GROUP BY 1) a) AS attendance
         FROM public.meetings m LEFT JOIN public.profiles c ON c.id = m.created_by WHERE ${where.sql} ORDER BY m.start_time ${isPast ? 'DESC' : ''} LIMIT ${MAX_ROWS + 1}`, where.values));
    })
  },
  {
    name: 'find_tickets', label: 'Tickets',
    description: 'Support tickets from connected apps.',
    parameters: input({ status: text('Only this status', ['OPEN', 'TRIAGED', 'IN_PROGRESS', 'BLOCKED', 'RESOLVED', 'CLOSED', 'REJECTED']), priority: text('Only this priority', SEVERITY), openOnly: flag('Leave out solved, closed and rejected tickets'), search: text('Words in the title or description') }),
    run: (wanted, { read }) => read(async (sql) => {
      const where = filters();
      where.add(oneOf(wanted.status, ['OPEN', 'TRIAGED', 'IN_PROGRESS', 'BLOCKED', 'RESOLVED', 'CLOSED', 'REJECTED'], 'status'), 't.status = ?');
      where.add(oneOf(wanted.priority, SEVERITY, 'priority'), 't.priority = ?');
      where.add(like(wanted.search), '(t.title ILIKE ? OR t.description ILIKE ?)');
      where.when(wanted.openOnly, "t.status NOT IN ('RESOLVED', 'CLOSED', 'REJECTED')");
      return limited(await sql(
        `SELECT t.id, t.ticket_number AS number, t.title, left(t.description, 300) AS description, t.type, t.status, t.priority, t.source, t.module, p.full_name AS person, t.created_at AS created
         FROM public.tickets t LEFT JOIN public.profiles p ON p.id = t.assigned_to WHERE ${where.sql} ORDER BY t.created_at DESC LIMIT ${MAX_ROWS + 1}`, where.values));
    })
  },
  {
    name: 'find_bug_reports', label: 'Bug reports',
    description: 'Bug reports that people sent in the app.',
    parameters: input({ status: text('Only this status', BUG_STATUS), severity: text('Only this severity', SEVERITY), openOnly: flag('Only open reports and those in progress'), search: text('Words in the title or description') }),
    run: (wanted, { read }) => read(async (sql) => {
      const where = filters();
      where.add(oneOf(wanted.status, BUG_STATUS, 'status'), 'b.status = ?');
      where.add(oneOf(wanted.severity, SEVERITY, 'severity'), 'b.severity = ?');
      where.add(like(wanted.search), '(b.title ILIKE ? OR b.description ILIKE ?)');
      where.when(wanted.openOnly, "b.status IN ('OPEN', 'IN_PROGRESS')");
      return limited(await sql(
        `SELECT b.id, b.title, left(b.description, 400) AS description, left(b.steps_to_reproduce, 300) AS steps, b.severity, b.status, b.reporter_name AS reporter, p.full_name AS person, b.created_at AS created
         FROM public.bug_reports b LEFT JOIN public.profiles p ON p.id = b.assigned_to WHERE ${where.sql} ORDER BY b.created_at DESC LIMIT ${MAX_ROWS + 1}`, where.values));
    })
  },
  {
    name: 'get_task', label: 'Task',
    description: 'Everything about one task: description, who assigned it, project, dates. Needs the id from find_tasks.',
    parameters: input({ taskId: text('Id of the task') }, ['taskId']),
    run: ({ taskId }, { read }) => findRow(read,
      `SELECT t.id, t.title, left(t.description, 4000) AS description, t.status, t.priority, t.deadline::text, t.progress_percentage AS progress, p.full_name AS person, a.full_name AS "assignedBy",
         d.name AS department, pr.name AS project, t.created_at AS created, t.updated_at AS changed
       FROM public.tasks t LEFT JOIN public.profiles p ON p.id = t.assigned_to LEFT JOIN public.profiles a ON a.id = t.assigned_by LEFT JOIN public.departments d ON d.id = t.department_id LEFT JOIN public.projects pr ON pr.id = t.project_id
       WHERE t.id = $1`, taskId, 'task')
  },
  {
    name: 'get_project', label: 'Project',
    description: 'Team, departments and all milestones of one project. Needs the id from find_projects.',
    parameters: input({ projectId: text('Id of the project') }, ['projectId']),
    run: ({ projectId }, { read }) => findRow(read,
      `SELECT pr.id, pr.name, left(pr.description, 4000) AS description, pr.status, pr.start_date::text AS "startDate", pr.due_date::text AS "dueDate",
         (SELECT json_agg(json_build_object('name', p.full_name, 'role', m.member_role) ORDER BY p.full_name) FROM public.project_members m JOIN public.profiles p ON p.id = m.user_id WHERE m.project_id = pr.id) AS team,
         (SELECT string_agg(d.name, ', ' ORDER BY d.name) FROM public.project_departments x JOIN public.departments d ON d.id = x.department_id WHERE x.project_id = pr.id) AS departments,
         (SELECT json_agg(json_build_object('title', s.title, 'status', s.status, 'due', s.due_date) ORDER BY s.sort_order) FROM public.project_milestones s WHERE s.project_id = pr.id) AS milestones
       FROM public.projects pr WHERE pr.id = $1`, projectId, 'project')
  },
  {
    name: 'find_groups', label: 'Group chats', isNames: true,
    description: 'Group chats this person belongs to, with their ids. Not the messages in them.',
    parameters: input({ name: text('Part of the name') }),
    run: (wanted, { read, user }) => read(async (sql) => {
      const where = filters([user.id]);
      where.add(like(wanted.name), 'g.name ILIKE ?');
      return limited(await sql(
        `SELECT g.id, g.name, (SELECT count(*)::int FROM public.chat_group_members m WHERE m.group_id = g.id) AS members FROM public.chat_groups g
         WHERE EXISTS (SELECT 1 FROM public.chat_group_members m WHERE m.group_id = g.id AND m.user_id = $1) AND ${where.sql} ORDER BY g.last_message_at DESC LIMIT ${MAX_ROWS + 1}`, where.values));
    })
  },
  {
    name: 'get_attendance', label: 'Attendance',
    description: 'Attendance of the meetings and discussions of a day: how many were present, and who was not. Members see only themselves. Attendance itself can only be started in the Meeting Hub by the Founder.',
    parameters: input({ date: text('YYYY-MM-DD. Today when left out') }),
    run: (wanted, { read, timeZone }) => read(async (sql) => limited(await sql(
      `SELECT m.title, m.start_time AS starts, count(*)::int AS people, (count(*) FILTER (WHERE a.status = 'PRESENT'))::int AS present,
         string_agg(p.full_name, ', ' ORDER BY p.full_name) FILTER (WHERE a.status = 'PRESENT') AS "presentPeople",
         string_agg(p.full_name || ' (' || lower(a.status) || ')', ', ' ORDER BY p.full_name) FILTER (WHERE a.status <> 'PRESENT') AS others
       FROM public.meeting_attendance a JOIN public.meetings m ON m.id = a.meeting_id JOIN public.profiles p ON p.id = a.user_id
       WHERE (m.start_time AT TIME ZONE $1)::date = COALESCE($2::date, ${TODAY}) GROUP BY m.id ORDER BY m.start_time LIMIT ${MAX_ROWS + 1}`, [timeZone, day(wanted.date, 'date')])))
  },
  {
    name: 'find_notifications', label: 'Notifications',
    description: 'The latest notifications of this person, about tasks, projects and meetings.',
    parameters: input({ unreadOnly: flag('Only unread ones') }),
    run: (wanted, { read, user }) => read(async (sql) => limited(await sql(
      `SELECT * FROM (SELECT title, message, is_read AS "isRead", created_at AS created FROM public.collaboration_notifications WHERE recipient_id = $1
         UNION ALL SELECT title, message, is_read, created_at FROM public.meeting_notifications WHERE recipient_id = $1) n
       WHERE NOT ("isRead" AND $2) ORDER BY created DESC LIMIT ${MAX_ROWS + 1}`, [user.id, wanted.unreadOnly === true])))
  },
  {
    name: 'list_copilot_actions', label: 'What the Copilot did',
    description: 'What the Copilot did, prepared or failed to do lately. The Founder sees it for everybody, others for themselves.',
    parameters: input(),
    // The record is for the server only, so this is where it is decided who reads it.
    run: async (_, { user }) => limited((await query(
      `SELECT c.action, c.status, c.card->>'title' AS "what", c.failure, c.was_confirmed AS "wasConfirmed", p.full_name AS person, c.created_at AS at
       FROM public.copilot_actions c LEFT JOIN public.profiles p ON p.id = c.profile_id WHERE c.profile_id = $1 OR $2 ORDER BY c.created_at DESC LIMIT ${MAX_ROWS + 1}`, [user.id, user.role === 'FOUNDER'])).rows)
  }
];

const TOOLS = [...READ_TOOLS, ...MODULE_TOOLS, ...ORGANIZATION_TOOLS, ...SERVICE_TOOLS, ...DIAGNOSTIC_TOOLS.map((tool) => ({ ...tool, roles: MANAGERS }))];

export const toolsFor = (role) => [...TOOLS.filter(({ roles }) => !roles || roles.includes(role)), ...actionsFor(role).map((action) => ({ ...action, isAction: true }))];

/**
 * Runs one tool for the person: { output, step, card, choices }. A failure is told to the model and shown to the person.
 * `context` is described in copilotEngine.js.
 */
export async function runTool(name, wanted, context) {
  const { user, timeZone } = context;
  const tool = [...toolsFor(user.role), openAreaTool(context.state.areas)].find((candidate) => candidate.name === name);
  const step = { tool: name, label: tool?.label || name, isOk: false };
  if (!tool) return { output: { error: 'This tool does not exist or is not allowed for this role.' }, step };
  if (!wanted || typeof wanted !== 'object') return { output: { error: 'The input could not be read as JSON.' }, step };
  if (tool.isAction) {
    const { hasFailed, ...result } = await performAction(tool, wanted, context);
    return { ...result, step: { ...step, isOk: !hasFailed, isAction: true } };
  }
  try {
    const output = await tool.run(wanted, { user, timeZone, read: (run) => readAs(user, run) });
    return { output, step: { ...step, isOk: true }, readsTexts: !tool.isNames };
  } catch (err) {
    if (err.isForModel || err.statusCode < 500) return { output: { error: err.message }, step };
    console.error(`[Copilot] ${name} failed:`, sanitizeDbErrorMessage(err));
    return { output: { error: 'This lookup failed on the server, so nothing is known about it.' }, step };
  }
}
