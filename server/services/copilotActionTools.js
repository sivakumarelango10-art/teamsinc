/**
 * What the Copilot can do for a person. copilotEngine.js runs these and decides whether to ask first.
 *
 * `prepare(wanted, { user, timeZone, read, said, picked, isConfirmed })` checks the input and returns the plan:
 * - `key`: what makes it the same action when the question is sent again
 * - `about`: the people and things it changes, as { id, name, isNamed }, where `isNamed` is only known for people
 * - `confirm`: why it always needs a confirmation; `sendsText`: other people read what the AI wrote
 * - `card`: { title, details: [[name, value]], link } for the page, and `text` when other people will read it
 * - `run(sql, client)`: does it with the rights of the person and returns { type, id, link }, or nothing when no row was changed.
 *   With `asServer` it runs with the rights of the server, for services that check the person themselves
 *
 * There is deliberately no action for roles, accounts, deleting, settings, attendance or code.
 */
import { query } from '../db.js';
import { BUG_STATUS, day, findRow, input, isEmpty, isId, list, MANAGERS, oneOf, optional, PRIORITY, PROJECT_STATUS, required, SEVERITY, TASK_STATUS, text, toolError } from './copilotInput.js';
import { isClearlyNamed, saysADay } from './copilotNames.js';
import { resolveIssue } from './issueService.js';
import { atLocalTime, formatTime, getMeetingById, respondToInvitation, saveCancellation, saveMeetingChanges, saveNewMeeting, validateMeetingUrl } from './meetingService.js';

const MAX_PEOPLE = 50;
const ROLE_NAMES = { FOUNDER: 'Founder', ADMIN: 'Admin', FOUNDING_ADVISOR: 'Founding advisor', MEMBER: 'Member' };
const WORDS = { TODO: 'To do' };
const say = (value) => WORDS[value] || value.charAt(0) + value.slice(1).toLowerCase().replaceAll('_', ' ');
const details = (entries) => entries.filter(([, value]) => !isEmpty(value));
const today = (timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date());

const loadPeople = (read) => read((sql) => sql(
  `SELECT p.id, p.full_name AS name, p.role, p.is_active AS "isActive",
     (SELECT string_agg(d.name, ', ' ORDER BY d.name) FROM public.department_members m JOIN public.departments d ON d.id = m.department_id WHERE m.user_id = p.id) AS departments
   FROM public.profiles p`)).then((rows) => rows.map((row) => ({ ...row, detail: [ROLE_NAMES[row.role], row.departments].filter(Boolean).join(', ') })));

/** The active people with these ids. Refuses a name that fits several people. */
async function findPeople(ids, context) {
  const wanted = [...new Set(ids)];
  if (wanted.length > MAX_PEOPLE) throw toolError(`At most ${MAX_PEOPLE} people at once.`);
  const everyone = await loadPeople(context.read);
  const active = everyone.filter(({ isActive }) => isActive);
  return wanted.map((id) => {
    const person = everyone.find((other) => other.id === id);
    if (!person) throw toolError('There is no such person. Look up the id with find_people first.');
    if (!person.isActive) throw toolError(`The account of ${person.name} is deactivated.`);
    return { ...person, isNamed: isClearlyNamed(person, active, context) };
  });
}
const findPerson = async (id, context) => (await findPeople([required(id, 'personId', 36)], context))[0];
const idsOf = (value, name) => {
  if (isEmpty(value)) return [];
  if (!Array.isArray(value) || !value.every(isId)) throw toolError(`${name} has to be a list of ids from a find_ tool.`);
  return value;
};

const findDepartment = (id, { read }) => (isEmpty(id) ? null : findRow(read, 'SELECT id, name FROM public.departments WHERE id = $1', id, 'department'));
const findProject = (id, { read }) => (isEmpty(id) ? null : findRow(read, 'SELECT id, name FROM public.projects WHERE id = $1', id, 'project'));
const findTask = (id, { read }) => findRow(read,
  `SELECT t.id, t.title AS name, t.status, t.priority, t.deadline::text, t.assigned_to AS "personId", p.full_name AS person, d.name AS department, pr.name AS project
   FROM public.tasks t LEFT JOIN public.profiles p ON p.id = t.assigned_to LEFT JOIN public.departments d ON d.id = t.department_id LEFT JOIN public.projects pr ON pr.id = t.project_id WHERE t.id = $1`, id, 'task');

const deadlineOf = (value, timeZone) => {
  const deadline = day(value, 'deadline');
  if (deadline && deadline < today(timeZone)) throw toolError(`The deadline ${deadline} is in the past. Today is ${today(timeZone)}.`);
  return deadline;
};
/** An AI likes to fill in a deadline that nobody gave. */
const inventedDay = (deadline, { said }) => (deadline && !saysADay(said) ? `You did not say when it is due. ${deadline} is a suggestion.` : null);

/** Someone outside the department can get the task, but the person should notice. */
const outsideDepartment = async (person, department, { read }) => {
  if (!person || !department) return null;
  const [found] = await read((sql) => sql('SELECT 1 FROM public.department_members WHERE user_id = $1 AND department_id = $2', [person.id, department.id]));
  return found ? null : `${person.name} is not in the department ${department.name}.`;
};
const taskLink = (id) => ({ kind: 'task', id });
const taskDetails = ({ person, department, project, deadline, priority, status }) => details([
  ['Person', person], ['Department', department], ['Project', project], ['Deadline', deadline], ['Priority', priority && say(priority)], ['Status', status && say(status)]]);

const chatWith = (personId) => ({ kind: 'page', to: `/chat?dm=${personId}`, label: 'Open chat' });
const MESSAGE = text('The message, exactly as it should be read. No greeting or signature unless asked for');

/** One private message. The conversation is created with it when the two never wrote to each other. */
async function sendMessage(sql, user, person, content) {
  const pair = [user.id, person.id].sort(); // the order the database stores them in
  await sql(`INSERT INTO public.direct_conversations (participant_one_id, participant_two_id, last_message_preview)
    SELECT $1, $2, '' WHERE NOT EXISTS (SELECT 1 FROM public.direct_conversations WHERE participant_one_id = $1 AND participant_two_id = $2) ON CONFLICT DO NOTHING`, pair);
  const [message] = await sql(
    `INSERT INTO public.direct_messages (conversation_id, sender_id, recipient_id, content)
     SELECT id, $3, $4, $5 FROM public.direct_conversations WHERE participant_one_id = $1 AND participant_two_id = $2 RETURNING id`, [...pair, user.id, person.id, content]);
  return message;
}

const localTime = (value, name, timeZone) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}Z`))) throw toolError(`${name} has to look like 2026-01-31T16:00, in the time zone of the person.`);
  return atLocalTime(value, timeZone);
};
const minutesOf = (value) => {
  const minutes = Number(value ?? 30);
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 720) throw toolError('minutes has to be between 5 and 720.');
  return minutes;
};
const upcoming = (date) => {
  if (date <= new Date()) throw toolError('This time is in the past.');
  return date;
};
const MEETING_LINK = { kind: 'page', to: '/meetings', label: 'Open Meeting Hub' };
const findMeeting = (id, { user, read }) => {
  if (!isId(id)) throw toolError('There is no such meeting. Look up the id with find_meetings first.');
  return read((sql) => getMeetingById(id, user, async (...args) => ({ rows: await sql(...args) })));
};
const projectLink = (id) => ({ kind: 'page', to: `/projects?project=${id}`, label: 'Open project' });
const projectFields = (wanted) => {
  const [start, due] = [day(wanted.startDate, 'startDate'), day(wanted.dueDate, 'dueDate')];
  return { name: optional(wanted.name, 'name', 120), description: optional(wanted.description, 'description', 4000), status: oneOf(wanted.status, PROJECT_STATUS, 'status'), priority: oneOf(wanted.priority, PRIORITY, 'priority'), start_date: start, due_date: due };
};
const given = (values) => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null));
const bugLink = (role) => ({ kind: 'page', to: { FOUNDER: '/founder/bugs', ADMIN: '/admin/bugs', MEMBER: '/member/bugs' }[role], label: 'Open bug reports' });

const PROJECT_INPUT = {
  description: text('What it is about'), status: text('Status', PROJECT_STATUS), priority: text('Priority', PRIORITY), startDate: text('YYYY-MM-DD'), dueDate: text('YYYY-MM-DD')
};

export const ACTIONS = [
  // ─── Messages ─────────────────────────────────────────────────────────────
  {
    name: 'send_chat_message', title: 'Message', label: 'Sending the message',
    description: 'Sends a private chat message from this person to one or more people. Needs their ids from find_people.',
    parameters: input({ personIds: list('Ids of the people who get it'), message: MESSAGE }, ['personIds', 'message']),
    async prepare(wanted, context) {
      const { user } = context;
      const ids = idsOf(wanted.personIds, 'personIds');
      if (!ids.length) throw toolError('personIds is missing.');
      if (ids.includes(user.id)) throw toolError('A person cannot write to themselves.');
      const content = required(wanted.message, 'message', 4000);
      const people = await findPeople(ids, context);
      const names = people.map(({ name }) => name).join(', ');
      return {
        key: people.map(({ id }) => id).sort(), about: people, sendsText: true, messageTo: people[0].id,
        confirm: people.length > 1 && `This goes to ${people.length} people.`,
        card: { title: people.length > 1 ? `To ${people.length} people` : `To ${names}`, details: details([['To', people.length > 1 ? names : people[0].detail]]), text: content, link: people.length === 1 ? chatWith(people[0].id) : null },
        async run(sql) {
          let first;
          for (const person of people) {
            const message = await sendMessage(sql, user, person, content);
            if (!message) return null; // everything is undone
            first ||= message;
          }
          return { type: 'direct_message', id: first.id };
        }
      };
    }
  },
  {
    name: 'send_group_message', title: 'Group message', label: 'Sending the group message',
    description: 'Sends a message to a group chat of this person. Needs the id from find_groups. Always asks for a confirmation.',
    parameters: input({ groupId: text('Id of the group'), message: MESSAGE }, ['groupId', 'message']),
    async prepare(wanted, { read, user }) {
      const content = required(wanted.message, 'message', 4000);
      const group = await findRow(read, 'SELECT g.id, g.name, (SELECT count(*)::int FROM public.chat_group_members m WHERE m.group_id = g.id) AS members FROM public.chat_groups g WHERE g.id = $1', wanted.groupId, 'group');
      return {
        key: [group.id], about: [group], sendsText: true, messageTo: group.id, confirm: `Everybody in this group reads it (${group.members}).`,
        card: { title: `To the group ${group.name}`, details: [], text: content, link: { kind: 'page', to: `/chat?group=${group.id}`, label: 'Open chat' } },
        async run(sql) {
          const [message] = await sql("INSERT INTO public.messages (content, sender_id, sender_name, sender_email, sender_role, channel, group_id) VALUES ($1, $2, $3, $4, $5, 'group', $6) RETURNING id",
            [content, user.id, user.full_name, user.email, user.role, group.id]);
          return message && { type: 'message', id: message.id };
        }
      };
    }
  },

  // ─── Tasks ────────────────────────────────────────────────────────────────
  {
    name: 'create_task', title: 'New task', label: 'Creating the task', roles: MANAGERS,
    description: 'Creates a task and assigns it to a person in one step; the app notifies them. Needs the id of the person from find_people. When the person who asks did not say a deadline, do not call this: ask for the deadline first.',
    parameters: input({
      title: text('Short title'), description: text('What has to be done, only what the person said'), personId: text('Id of the person who does it'), deadline: text('YYYY-MM-DD'),
      priority: text('Priority. Medium when left out', PRIORITY), departmentId: text('Id of the department'), projectId: text('Id of the project')
    }, ['title', 'personId', 'deadline']),
    async prepare(wanted, context) {
      const title = required(wanted.title, 'title', 200);
      const description = optional(wanted.description, 'description', 4000) || '';
      const deadline = deadlineOf(required(wanted.deadline, 'deadline', 10), context.timeZone);
      const priority = oneOf(wanted.priority, PRIORITY, 'priority') || 'MEDIUM';
      const person = await findPerson(wanted.personId, context);
      const [department, project] = [await findDepartment(wanted.departmentId, context), await findProject(wanted.projectId, context)];
      return {
        key: [person.id, title.toLowerCase()], about: [person], sendsText: true, confirm: inventedDay(deadline, context) || await outsideDepartment(person, department, context),
        card: { title, details: taskDetails({ person: person.name, department: department?.name, project: project?.name, deadline, priority, status: 'TODO' }) },
        async run(sql) {
          const [task] = await sql(
            "INSERT INTO public.tasks (title, description, status, priority, deadline, assigned_to, assigned_by, department_id, project_id) VALUES ($1, $2, 'TODO', $3, $4, $5, $6, $7, $8) RETURNING id",
            [title, description, priority, deadline, person.id, context.user.id, department?.id || null, project?.id || null]);
          return task && { type: 'task', id: task.id, link: taskLink(task.id) };
        }
      };
    }
  },
  {
    name: 'update_task', title: 'Changed task', label: 'Changing the task', roles: MANAGERS,
    description: 'Changes a task: assigns it to another person, moves it to a department or project, or changes title, description, deadline or priority. Pass only what changes. Needs the id from find_tasks.',
    parameters: input({
      taskId: text('Id of the task'), personId: text('Id of the person who does it from now on'), departmentId: text('Id of the department'), projectId: text('Id of the project'),
      title: text('New title'), description: text('New description, replaces the old one'), deadline: text('YYYY-MM-DD'), priority: text('Priority', PRIORITY)
    }, ['taskId']),
    async prepare(wanted, context) {
      const task = await findTask(wanted.taskId, context);
      const person = isEmpty(wanted.personId) ? null : await findPerson(wanted.personId, context);
      const [department, project] = [await findDepartment(wanted.departmentId, context), await findProject(wanted.projectId, context)];
      const changes = given({
        title: optional(wanted.title, 'title', 200), description: optional(wanted.description, 'description', 4000), deadline: deadlineOf(wanted.deadline, context.timeZone),
        priority: oneOf(wanted.priority, PRIORITY, 'priority'), assigned_to: person?.id ?? null, department_id: department?.id ?? null, project_id: project?.id ?? null
      });
      const names = Object.keys(changes);
      if (!names.length) throw toolError('Say what to change.');
      return {
        key: [task.id, changes], about: [task, ...(person ? [person] : [])], sendsText: Boolean(changes.title || changes.description), confirm: inventedDay(changes.deadline, context) || await outsideDepartment(person, department, context),
        card: {
          title: changes.title || task.name, link: taskLink(task.id),
          details: details([['Person', person && `${person.name} (before: ${task.person})`], ['Department', department?.name], ['Project', project?.name], ['Deadline', changes.deadline && `${changes.deadline} (before: ${task.deadline})`],
            ['Priority', changes.priority && say(changes.priority)], ['Title', changes.title && `before: ${task.name}`], ['Description', changes.description && 'replaced']])
        },
        async run(sql) {
          const [saved] = await sql(`UPDATE public.tasks SET ${names.map((name, index) => `${name} = $${index + 2}`).join(', ')} WHERE id = $1 RETURNING id`, [task.id, ...Object.values(changes)]);
          return saved && { type: 'task', id: saved.id };
        }
      };
    }
  },
  {
    name: 'change_task_status', title: 'Task status', label: 'Changing the status',
    description: 'Changes the status of a task. Members can do this for their own tasks. Needs the id from find_tasks.',
    parameters: input({ taskId: text('Id of the task'), status: text('New status', TASK_STATUS) }, ['taskId', 'status']),
    async prepare(wanted, context) {
      const { user } = context;
      const status = oneOf(required(wanted.status, 'status', 20), TASK_STATUS, 'status');
      const task = await findTask(wanted.taskId, context);
      if (!MANAGERS.includes(user.role) && task.personId !== user.id) throw toolError('Only the assigned person, the Founder and Admins can change the status of this task.');
      if (task.status === status) throw toolError(`The task already has the status ${say(status)}.`);
      return {
        key: [task.id, status], about: [task],
        card: { title: task.name, details: [['Status', `${say(status)} (before: ${say(task.status)})`]], link: taskLink(task.id) },
        async run(sql) {
          const [saved] = await sql('UPDATE public.tasks SET status = $2 WHERE id = $1 RETURNING id', [task.id, status]);
          return saved && { type: 'task', id: saved.id };
        }
      };
    }
  },

  // ─── Projects ─────────────────────────────────────────────────────────────
  {
    name: 'create_project', title: 'New project', label: 'Creating the project', roles: MANAGERS,
    description: 'Creates a project with its departments and team. This person becomes its owner.',
    parameters: input({ name: text('Name'), ...PROJECT_INPUT, memberIds: list('Ids of the people on the team'), departmentIds: list('Ids of the departments') }, ['name']),
    async prepare(wanted, context) {
      const project = { ...given(projectFields(wanted)), name: required(wanted.name, 'name', 120) };
      if (project.name.length < 2) throw toolError('The name needs at least 2 characters.');
      if (project.start_date && project.due_date && project.due_date < project.start_date) throw toolError('The project cannot end before it starts.');
      const people = await findPeople(idsOf(wanted.memberIds, 'memberIds'), context);
      const departments = await Promise.all(idsOf(wanted.departmentIds, 'departmentIds').map((id) => findDepartment(id, context)));
      return {
        key: [project.name.toLowerCase()], about: people, sendsText: true, confirm: people.length > 1 && `${people.length} people get access to the project and its chat.`,
        card: { title: project.name, details: details([['Team', people.map(({ name }) => name).join(', ')], ['Departments', departments.map(({ name }) => name).join(', ')], ['Status', say(project.status || 'PLANNING')], ['Due', project.due_date]]) },
        async run(sql) {
          const [{ id }] = await sql('SELECT public.save_project(NULL, $1, $2::uuid[], $3::uuid[]) AS id', [JSON.stringify(project), departments.map((one) => one.id), people.map((one) => one.id)]);
          return { type: 'project', id, link: projectLink(id) };
        }
      };
    }
  },
  {
    name: 'update_project', title: 'Changed project', label: 'Changing the project', roles: MANAGERS,
    description: 'Changes name, description, status, priority or dates of a project. Pass only what changes. Needs the id from find_projects.',
    parameters: input({ projectId: text('Id of the project'), name: text('New name'), ...PROJECT_INPUT }, ['projectId']),
    async prepare(wanted, context) {
      const project = await findRow(context.read, 'SELECT id, name, start_date::text AS start, due_date::text AS due FROM public.projects WHERE id = $1', wanted.projectId, 'project');
      const changes = given(projectFields(wanted));
      const names = Object.keys(changes);
      if (!names.length) throw toolError('Say what to change.');
      if (changes.name?.length < 2) throw toolError('The name needs at least 2 characters.');
      const [start, due] = [changes.start_date || project.start, changes.due_date || project.due];
      if (start && due && due < start) throw toolError('The project cannot end before it starts.');
      return {
        key: [project.id, changes], about: [project], sendsText: Boolean(changes.name || changes.description),
        card: { title: project.name, details: details([['New name', changes.name], ['Status', changes.status && say(changes.status)], ['Priority', changes.priority && say(changes.priority)], ['Start', changes.start_date], ['Due', changes.due_date], ['Description', changes.description && 'replaced']]), link: projectLink(project.id) },
        async run(sql) {
          const [saved] = await sql(`UPDATE public.projects SET ${names.map((name, index) => `${name} = $${index + 2}`).join(', ')} WHERE id = $1 RETURNING id`, [project.id, ...Object.values(changes)]);
          return saved && { type: 'project', id: saved.id };
        }
      };
    }
  },
  {
    name: 'add_project_members', title: 'Project team', label: 'Adding people to the project', roles: MANAGERS,
    description: 'Adds people to the team and the chat of a project. Always asks for a confirmation. Needs ids from find_projects and find_people.',
    parameters: input({ projectId: text('Id of the project'), personIds: list('Ids of the people') }, ['projectId', 'personIds']),
    async prepare(wanted, context) {
      const project = await findRow(context.read, 'SELECT id, name FROM public.projects WHERE id = $1', wanted.projectId, 'project');
      const ids = idsOf(wanted.personIds, 'personIds');
      if (!ids.length) throw toolError('personIds is missing.');
      const people = await findPeople(ids, context);
      const [{ known }] = await context.read((sql) => sql('SELECT count(*)::int AS known FROM public.project_members WHERE project_id = $1 AND user_id = ANY($2::uuid[])', [project.id, people.map(({ id }) => id)]));
      if (known === people.length) throw toolError('They are already on the team.');
      return {
        key: [project.id, ...people.map(({ id }) => id).sort()], about: [project, ...people], confirm: 'This gives access to the project and its chat.',
        card: { title: project.name, details: [['Added', people.map(({ name }) => name).join(', ')]], link: projectLink(project.id) },
        async run(sql) {
          const added = await sql("INSERT INTO public.project_members (project_id, user_id, member_role) SELECT $1, id, 'CONTRIBUTOR' FROM unnest($2::uuid[]) AS id ON CONFLICT (project_id, user_id) DO NOTHING RETURNING id", [project.id, people.map(({ id }) => id)]);
          if (!added.length) throw toolError('They are already on the team.');
          return { type: 'project', id: project.id };
        }
      };
    }
  },

  // ─── Meetings ─────────────────────────────────────────────────────────────
  {
    name: 'create_meeting', title: 'New meeting', label: 'Scheduling the meeting', roles: MANAGERS,
    description: 'Schedules a meeting and notifies everybody who can see it. Needs an https link to the call: ask for it when it was not given.',
    parameters: input({
      title: text('Title'), agenda: text('Agenda'), start: text('Local time of this person, 2026-01-31T16:00'), minutes: { type: 'integer', description: 'Length, 30 when left out' }, link: text('https address of the video call'),
      audience: text('Who sees it', ['EVERYBODY', 'LEADERSHIP', 'DEPARTMENT', 'INVITED']), personIds: list('Ids of the invited people'), departmentId: text('Id of the department, for DEPARTMENT')
    }, ['title', 'start', 'link', 'audience']),
    async prepare(wanted, context) {
      const { user, timeZone } = context;
      const title = required(wanted.title, 'title', 200);
      const start = upcoming(localTime(wanted.start, 'start', timeZone));
      const end = new Date(start.getTime() + minutesOf(wanted.minutes) * 60_000);
      const link = validateMeetingUrl(wanted.link);
      if (!link.valid) throw toolError(link.error);
      const audience = oneOf(required(wanted.audience, 'audience', 20), ['EVERYBODY', 'LEADERSHIP', 'DEPARTMENT', 'INVITED'], 'audience');
      const people = await findPeople(idsOf(wanted.personIds, 'personIds'), context);
      const department = audience === 'DEPARTMENT' ? await findDepartment(required(wanted.departmentId, 'departmentId', 36), context) : null;
      if (audience === 'INVITED' && !people.length) throw toolError('Say who is invited.');
      const meeting = {
        title, agenda: optional(wanted.agenda, 'agenda', 4000) || '', startTime: start.toISOString(), endTime: end.toISOString(), timezone: timeZone, meetingLink: link.url, meetingType: 'GENERAL',
        visibility: { EVERYBODY: 'ALL', LEADERSHIP: 'LEADERSHIP', DEPARTMENT: 'DEPARTMENT', INVITED: 'INVITED' }[audience], departmentId: department?.id, participantIds: people.map(({ id }) => id)
      };
      return {
        key: [title.toLowerCase(), meeting.startTime], about: people, sendsText: true, confirm: (audience !== 'INVITED' || people.length > 1) && 'Several people are notified.',
        card: { title, details: details([['Starts', formatTime(meeting)], ['Length', `${(end - start) / 60_000} minutes`], ['For', department?.name || say(audience)], ['Invited', people.map(({ name }) => name).join(', ')], ['Link', link.url]]), link: MEETING_LINK },
        run: async (_, client) => ({ type: 'meeting', id: await saveNewMeeting(client, meeting, user) })
      };
    }
  },
  {
    name: 'change_meeting', title: 'Changed meeting', label: 'Changing the meeting', roles: MANAGERS,
    description: 'Moves a meeting or changes its title, agenda or link. Everybody who sees it is notified, so it always asks for a confirmation. Needs the id from find_meetings.',
    parameters: input({ meetingId: text('Id of the meeting'), start: text('New local start, 2026-01-31T16:00'), minutes: { type: 'integer', description: 'New length' }, title: text('New title'), agenda: text('New agenda'), link: text('New https address') }, ['meetingId']),
    async prepare(wanted, context) {
      const { user, timeZone } = context;
      const meeting = await findMeeting(wanted.meetingId, context);
      if (meeting.status !== 'SCHEDULED') throw toolError('This meeting is over or was cancelled.');
      const start = isEmpty(wanted.start) ? new Date(meeting.startTime) : upcoming(localTime(wanted.start, 'start', timeZone));
      const minutes = isEmpty(wanted.minutes) ? (new Date(meeting.endTime) - new Date(meeting.startTime)) / 60_000 : minutesOf(wanted.minutes);
      const isMoved = !isEmpty(wanted.start) || !isEmpty(wanted.minutes);
      const changes = given({
        title: optional(wanted.title, 'title', 200), agenda: optional(wanted.agenda, 'agenda', 4000), meetingLink: optional(wanted.link, 'link', 2000),
        startTime: isMoved ? start.toISOString() : null, endTime: isMoved ? new Date(start.getTime() + minutes * 60_000).toISOString() : null
      });
      if (!Object.keys(changes).length) throw toolError('Say what to change.');
      if (changes.meetingLink && !validateMeetingUrl(changes.meetingLink).valid) throw toolError(validateMeetingUrl(changes.meetingLink).error);
      return {
        key: [meeting.id, changes], about: [{ id: meeting.id, name: meeting.title }], confirm: 'Everybody who sees this meeting is notified.',
        card: { title: meeting.title, details: details([['Starts', isMoved && `${formatTime({ startTime: changes.startTime, timezone: timeZone })} (before: ${formatTime({ startTime: meeting.startTime, timezone: timeZone })})`], ['Length', isMoved && `${minutes} minutes`], ['New title', changes.title], ['Agenda', changes.agenda && 'replaced'], ['Link', changes.meetingLink]]), link: MEETING_LINK },
        async run(_, client) {
          await saveMeetingChanges(client, meeting, changes, user);
          return { type: 'meeting', id: meeting.id };
        }
      };
    }
  },
  {
    name: 'cancel_meeting', title: 'Cancelled meeting', label: 'Cancelling the meeting', roles: MANAGERS,
    description: 'Cancels a meeting for everybody. Always asks for a confirmation. Needs the id from find_meetings.',
    parameters: input({ meetingId: text('Id of the meeting'), reason: text('Reason that everybody reads') }, ['meetingId']),
    async prepare(wanted, context) {
      const meeting = await findMeeting(wanted.meetingId, context);
      if (meeting.status !== 'SCHEDULED') throw toolError('This meeting is over or was already cancelled.');
      const reason = optional(wanted.reason, 'reason', 500);
      return {
        key: [meeting.id], about: [{ id: meeting.id, name: meeting.title }], confirm: 'This cancels the meeting for everybody and cannot be undone.',
        card: { title: meeting.title, details: details([['Starts', formatTime({ startTime: meeting.startTime, timezone: context.timeZone })], ['Reason', reason]]), link: MEETING_LINK },
        async run(_, client) {
          await saveCancellation(client, meeting, reason, context.user);
          return { type: 'meeting', id: meeting.id };
        }
      };
    }
  },
  {
    name: 'answer_invitation', title: 'Answer to an invitation', label: 'Answering the invitation',
    description: 'Accepts or declines a meeting for this person. Needs the id from find_meetings.',
    parameters: input({ meetingId: text('Id of the meeting'), answer: text('Answer', ['ACCEPTED', 'DECLINED', 'TENTATIVE']) }, ['meetingId', 'answer']),
    async prepare(wanted, context) {
      const answer = oneOf(required(wanted.answer, 'answer', 20), ['ACCEPTED', 'DECLINED', 'TENTATIVE'], 'answer');
      const meeting = await findMeeting(wanted.meetingId, context);
      return {
        key: [meeting.id, answer], about: [{ id: meeting.id, name: meeting.title }], asServer: true,
        card: { title: meeting.title, details: [['Answer', say(answer)], ['Starts', formatTime({ startTime: meeting.startTime, timezone: context.timeZone })]], link: MEETING_LINK },
        async run(_, client) {
          await respondToInvitation(meeting.id, context.user, answer, (...args) => client.query(...args));
          return { type: 'meeting', id: meeting.id };
        }
      };
    }
  },

  // ─── Bug reports ──────────────────────────────────────────────────────────
  {
    name: 'create_bug_report', title: 'Bug report', label: 'Sending the bug report', roles: [...MANAGERS, 'MEMBER'],
    description: 'Sends a bug report about the app, in the name of this person.',
    parameters: input({ title: text('Short title'), description: text('What happens and what should happen'), steps: text('Steps to reproduce'), severity: text('Severity. Medium when left out', SEVERITY) }, ['title', 'description']),
    async prepare(wanted, { user }) {
      const title = required(wanted.title, 'title', 200);
      const description = required(wanted.description, 'description', 4000);
      const steps = optional(wanted.steps, 'steps', 4000);
      const severity = oneOf(wanted.severity, SEVERITY, 'severity') || 'MEDIUM';
      return {
        key: [title.toLowerCase()], sendsText: true, card: { title, details: [['Severity', say(severity)], ['Status', 'Open']], link: bugLink(user.role) },
        async run(sql) {
          const [bug] = await sql('INSERT INTO public.bug_reports (title, description, steps_to_reproduce, severity, reported_by, reporter_name, reporter_email) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id', [title, description, steps, severity, user.id, user.full_name, user.email]);
          return bug && { type: 'bug_report', id: bug.id };
        }
      };
    }
  },
  {
    name: 'update_bug_report', title: 'Bug report', label: 'Changing the bug report', roles: MANAGERS,
    description: 'Changes the status or severity of a bug report. Needs the id from find_bug_reports.',
    parameters: input({ bugId: text('Id of the bug report'), status: text('New status', BUG_STATUS), severity: text('New severity', SEVERITY) }, ['bugId']),
    async prepare(wanted, { read, user }) {
      const bug = await findRow(read, 'SELECT id, title AS name, status, severity FROM public.bug_reports WHERE id = $1', wanted.bugId, 'bug report');
      const changes = given({ status: oneOf(wanted.status, BUG_STATUS, 'status'), severity: oneOf(wanted.severity, SEVERITY, 'severity') });
      const names = Object.keys(changes).filter((name) => changes[name] !== bug[name]);
      if (!names.length) throw toolError('The bug report is already like this.');
      return {
        key: [bug.id, changes], about: [bug], card: { title: bug.name, details: names.map((name) => [say(name.toUpperCase()), `${say(changes[name])} (before: ${say(bug[name])})`]), link: bugLink(user.role) },
        async run(sql) {
          const [saved] = await sql(`UPDATE public.bug_reports SET ${names.map((name, index) => `${name} = $${index + 2}`).join(', ')}, updated_at = now() WHERE id = $1 RETURNING id`, [bug.id, ...names.map((name) => changes[name])]);
          return saved && { type: 'bug_report', id: saved.id };
        }
      };
    }
  },
  {
    name: 'assign_bug_report', title: 'Task for a bug', label: 'Creating a task for the bug', roles: MANAGERS,
    description: 'Gives a bug report to a person: creates a task for the fix and links both. Needs ids from find_bug_reports and find_people, and a deadline.',
    parameters: input({ bugId: text('Id of the bug report'), personId: text('Id of the person who fixes it'), deadline: text('YYYY-MM-DD'), priority: text('Priority. High when left out', PRIORITY) }, ['bugId', 'personId', 'deadline']),
    async prepare(wanted, context) {
      const bug = await findRow(context.read, 'SELECT id, title AS name, description, steps_to_reproduce AS steps, reporter_name AS reporter, converted_task_id AS "taskId" FROM public.bug_reports WHERE id = $1', wanted.bugId, 'bug report');
      if (bug.taskId) throw toolError('This bug report already has a task. Change that task instead.');
      const deadline = deadlineOf(required(wanted.deadline, 'deadline', 10), context.timeZone);
      const priority = oneOf(wanted.priority, PRIORITY, 'priority') || 'HIGH';
      const person = await findPerson(wanted.personId, context);
      const title = `Fix: ${bug.name}`.slice(0, 200);
      const description = [bug.description, bug.steps && `Steps to reproduce:\n${bug.steps}`, `Reported by: ${bug.reporter}`].filter(Boolean).join('\n\n');
      return {
        key: [bug.id], about: [bug, person], confirm: inventedDay(deadline, context), card: { title, details: taskDetails({ person: person.name, deadline, priority, status: 'TODO' }) },
        async run(sql) {
          const [task] = await sql("INSERT INTO public.tasks (title, description, status, priority, deadline, assigned_to, assigned_by) VALUES ($1, $2, 'TODO', $3, $4, $5, $6) RETURNING id", [title, description, priority, deadline, person.id, context.user.id]);
          const [linked] = task ? await sql("UPDATE public.bug_reports SET converted_task_id = $2, assigned_to = $3, status = 'IN_PROGRESS', updated_at = now() WHERE id = $1 AND converted_task_id IS NULL RETURNING id", [bug.id, task.id, person.id]) : [];
          return linked && { type: 'task', id: task.id, link: taskLink(task.id) };
        }
      };
    }
  },
  {
    name: 'mark_problem_solved', title: 'Solved problem', label: 'Marking the problem as solved', roles: MANAGERS,
    description: 'Marks a recorded problem of the app as solved. It opens again by itself when it happens again. Always asks for a confirmation. Needs an id from list_problems.',
    parameters: input({ problemId: text('Id of the problem') }, ['problemId']),
    async prepare({ problemId }, { user }) {
      const { rows: [problem] } = isId(problemId) ? await query('SELECT id, source, message FROM public.system_issues WHERE id = $1 AND resolved_at IS NULL', [problemId]) : { rows: [] };
      if (!problem) throw toolError('There is no such open problem. Look it up with list_problems first.');
      return {
        key: [problem.id], confirm: 'Only do this when the cause is fixed.', asServer: true, card: { title: problem.message, details: [['Where', problem.source]] },
        async run(_, client) {
          await resolveIssue(problem.id, user.id, (...args) => client.query(...args));
          return { type: 'system_issue', id: problem.id };
        }
      };
    }
  }
];
