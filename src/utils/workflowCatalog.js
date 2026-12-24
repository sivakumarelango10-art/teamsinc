/** What an automation can react to, check and do. The builder, the server and the Copilot use the same list. */

const PRIORITY = [['LOW', 'Low'], ['MEDIUM', 'Medium'], ['HIGH', 'High'], ['URGENT', 'Urgent']];
const TASK_STATUS = [['TODO', 'To do'], ['IN_PROGRESS', 'In progress'], ['ON_HOLD', 'On hold'], ['BLOCKED', 'Blocked'], ['UNDER_REVIEW', 'In review'], ['COMPLETED', 'Completed'], ['CANCELLED', 'Cancelled']];
const PROJECT_STATUS = [['PLANNING', 'Planning'], ['ACTIVE', 'Active'], ['ON_HOLD', 'On hold'], ['COMPLETED', 'Completed'], ['CANCELLED', 'Cancelled']];
const HEALTH = [['ON_TRACK', 'On track'], ['AT_RISK', 'At risk'], ['OFF_TRACK', 'Off track'], ['CLOSED', 'Closed']];
const SEVERITY = [['LOW', 'Low'], ['MEDIUM', 'Medium'], ['HIGH', 'High'], ['CRITICAL', 'Critical']];
const LEVEL = [['P0', 'P0'], ['P1', 'P1'], ['P2', 'P2'], ['P3', 'P3']];
const INCIDENT_TYPE = [['DEPLOYMENT', 'Deployment'], ['AVAILABILITY', 'App not available'], ['PERFORMANCE', 'Slow'], ['INTEGRATION', 'Connection to another service'], ['SECURITY', 'Security'], ['OTHER', 'Something else']];
const ROLE = [['FOUNDER', 'Founder'], ['ADMIN', 'Admin'], ['FOUNDING_ADVISOR', 'Founding advisor'], ['MEMBER', 'Member']];

/** Fields of a condition by kind of record: key: [label, type, choices]. Types: text, number, flag, choice, person, department, project. */
export const FIELDS = {
  TASK: {
    title: ['Title', 'text'], status: ['Status', 'choice', TASK_STATUS], previousStatus: ['Status before', 'choice', TASK_STATUS], priority: ['Priority', 'choice', PRIORITY], isOverdue: ['Is overdue', 'flag'], daysLeft: ['Days until the deadline', 'number'],
    progress: ['Progress in percent', 'number'], person: ['Assigned person', 'person'], personIsActive: ['Assigned person is active', 'flag'], personIsAway: ['Assigned person is on leave today', 'flag'], department: ['Department', 'department'], project: ['Project', 'project']
  },
  PROJECT: {
    name: ['Name', 'text'], status: ['Status', 'choice', PROJECT_STATUS], previousStatus: ['Status before', 'choice', PROJECT_STATUS], health: ['Health', 'choice', HEALTH], priority: ['Priority', 'choice', PRIORITY], isOverdue: ['Is overdue', 'flag'], daysLeft: ['Days until the target date', 'number'],
    progress: ['Progress in percent', 'number'], openTasks: ['Open tasks', 'number'], overdueTasks: ['Overdue tasks', 'number'], owner: ['Owner', 'person'], department: ['Department', 'department'], project: ['Project', 'project']
  },
  PERSON: { name: ['Name', 'text'], role: ['Role', 'choice', ROLE], isActive: ['Is active', 'flag'], department: ['Department', 'department'], openTasks: ['Open tasks', 'number'], project: ['Project', 'project'] },
  MEETING: { title: ['Title', 'text'], department: ['Department', 'department'], isWeekly: ['Is the weekly meeting', 'flag'], attendance: ['Attendance in percent', 'number'], present: ['People present', 'number'], openActions: ['Open action items', 'number'], project: ['Project', 'project'] },
  REQUEST: { title: ['Title', 'text'], category: ['Kind of request', 'text'], priority: ['Priority', 'choice', PRIORITY], isOverdue: ['Is overdue', 'flag'], person: ['Requested by', 'person'], department: ['Department', 'department'], project: ['Project', 'project'] },
  BUG: { title: ['Title', 'text'], severity: ['Severity', 'choice', SEVERITY], person: ['Reported by', 'person'] },
  INCIDENT: { title: ['Title', 'text'], severity: ['Severity', 'choice', LEVEL], type: ['Kind', 'choice', INCIDENT_TYPE], service: ['Service', 'text'], isAutomatic: ['Found by TeamSinc', 'flag'] },
  ARTICLE: { title: ['Title', 'text'], space: ['Space', 'text'], category: ['Category', 'choice', [['GUIDE', 'Guide'], ['POLICY', 'Policy'], ['PROCESS', 'Process'], ['REFERENCE', 'Reference'], ['ONBOARDING', 'Onboarding'], ['OTHER', 'Other']]], isFirstVersion: ['Is the first version', 'flag'] },
  LEAVE: { category: ['Kind of leave', 'text'], days: ['Working days', 'number'], daysUntil: ['Days until it starts', 'number'], person: ['Person', 'person'], department: ['Department', 'department'], overlapsDeadline: ['A project of the person is due during the leave', 'flag'], overlapsImportantDeadline: ['A project with high priority is due during the leave', 'flag'] },
  TIMESHEET: { hours: ['Hours', 'number'], person: ['Person', 'person'], department: ['Department', 'department'] },
  GOAL: { title: ['Title', 'text'], progress: ['Progress in percent', 'number'], health: ['Health', 'choice', [['ON_TRACK', 'On track'], ['AT_RISK', 'At risk'], ['OFF_TRACK', 'Off track'], ['DONE', 'Reached']]], owner: ['Owner', 'person'], department: ['Department', 'department'], project: ['Project', 'project'] },
  EXPENSE: { title: ['Title', 'text'], category: ['Category', 'text'], amount: ['Amount', 'number'], currency: ['Currency, e.g. INR', 'text'], paidBy: ['Paid with', 'choice', [['PERSON', 'Own money'], ['COMPANY', 'Money of the company']]], person: ['Person', 'person'], department: ['Department', 'department'], project: ['Project', 'project'] },
  SCHEDULE: {}, HOOK: {}
};

/** The same for every start: when it runs, by the clock of the workspace. */
export const COMMON_FIELDS = { weekday: ['Day of the week now', 'choice', [['1', 'Monday'], ['2', 'Tuesday'], ['3', 'Wednesday'], ['4', 'Thursday'], ['5', 'Friday'], ['6', 'Saturday'], ['7', 'Sunday']]], hour: ['Hour of the day now (0 to 23)', 'number'] };

/** People an action can reach through the record, by kind of record. */
export const PEOPLE_OF = {
  TASK: { person: 'the assigned person', previousPerson: 'the person before', creator: 'who assigned it', manager: 'the department manager', projectOwner: 'the project owner' },
  PROJECT: { owner: 'the project owner', team: 'the project team', person: 'the added person' },
  PERSON: { person: 'the person', manager: 'the department manager', projectOwner: 'the project owner' },
  MEETING: { organiser: 'the organiser', invited: 'the invited people' },
  REQUEST: { person: 'who made the request', approvers: 'who has to decide', manager: 'the department manager' },
  BUG: { person: 'who reported it' },
  INCIDENT: { owner: 'who looks after it', person: 'who reported it' },
  ARTICLE: { owner: 'the author' },
  LEAVE: { person: 'the person', manager: 'the department manager' },
  TIMESHEET: { person: 'the person', manager: 'the department manager' },
  GOAL: { owner: 'the owner', manager: 'the department manager' },
  EXPENSE: { person: 'who spent the money', manager: 'the department manager', projectOwner: 'the project owner' },
  SCHEDULE: {}, HOOK: {}
};

/** Words for the texts of an action, e.g. {{name}}. */
export const WORDS_OF = {
  TASK: ['name', 'person', 'status', 'priority', 'deadline', 'project', 'department', 'link'],
  PROJECT: ['name', 'owner', 'status', 'health', 'due', 'progress', 'openTasks', 'overdueTasks', 'person', 'milestone', 'link'],
  PERSON: ['name', 'role', 'department', 'project', 'link'],
  MEETING: ['name', 'start', 'organiser', 'attendance', 'present', 'openActions', 'link'],
  REQUEST: ['name', 'reference', 'category', 'person', 'priority', 'due', 'link'],
  BUG: ['name', 'severity', 'person', 'link'], INCIDENT: ['name', 'reference', 'severity', 'service', 'link'], ARTICLE: ['name', 'space', 'owner', 'link'],
  LEAVE: ['name', 'person', 'category', 'from', 'to', 'days', 'link'], TIMESHEET: ['name', 'person', 'week', 'hours', 'link'], GOAL: ['name', 'owner', 'progress', 'link'],
  EXPENSE: ['name', 'reference', 'person', 'amount', 'category', 'project', 'spentOn', 'link'], SCHEDULE: ['date'], HOOK: ['date']
};

/** key: [group, label, kind of record, settings]. Timed ones are found by the background work, all others by the database. */
export const TRIGGERS = {
  TASK_CREATED: ['Tasks', 'A task is created', 'TASK'], TASK_ASSIGNED: ['Tasks', 'A task is assigned', 'TASK'], TASK_UPDATED: ['Tasks', 'A task is changed', 'TASK'], TASK_OVERDUE: ['Tasks', 'A task becomes overdue', 'TASK'], TASK_COMPLETED: ['Tasks', 'A task is completed', 'TASK'],
  TASK_STATUS_CHANGED: ['Tasks', 'The status of a task changes', 'TASK'], TASK_UNASSIGNED: ['Tasks', 'A task is taken away from somebody', 'TASK'],
  PROJECT_CREATED: ['Projects', 'A project is created', 'PROJECT'], PROJECT_STATUS_CHANGED: ['Projects', 'The status of a project changes', 'PROJECT'], PROJECT_DUE_SOON: ['Projects', 'A project is due soon', 'PROJECT', { days: ['Days before the target date', 1, 60, 7] }],
  PROJECT_OVERDUE: ['Projects', 'A project becomes overdue', 'PROJECT'], MILESTONE_COMPLETED: ['Projects', 'A milestone is completed', 'PROJECT'], PROJECT_MEMBER_ADDED: ['Projects', 'Somebody joins a project team', 'PROJECT'],
  PERSON_JOINED: ['People', 'A person joins or is activated', 'PERSON'], PERSON_DEPARTMENT: ['People', 'A person joins a department', 'PERSON'], PERSON_INACTIVE: ['People', 'An account is deactivated', 'PERSON'], PERSON_PROJECT: ['People', 'A person is added to a project', 'PERSON'],
  MEETING_SCHEDULED: ['Meetings', 'A meeting is scheduled', 'MEETING'], MEETING_STARTED: ['Meetings', 'A meeting starts', 'MEETING'], MEETING_ENDED: ['Meetings', 'A meeting ends', 'MEETING'], MEETING_CANCELLED: ['Meetings', 'A meeting is cancelled', 'MEETING'], ATTENDANCE_CLOSED: ['Meetings', 'The attendance of a meeting closes', 'MEETING'],
  REQUEST_SUBMITTED: ['Approvals', 'A request is submitted', 'REQUEST'], REQUEST_APPROVED: ['Approvals', 'A request is approved', 'REQUEST'], REQUEST_REJECTED: ['Approvals', 'A request is rejected', 'REQUEST'], REQUEST_OVERDUE: ['Approvals', 'A decision is overdue', 'REQUEST'],
  BUG_CREATED: ['Other', 'A bug is reported', 'BUG'], INCIDENT_CREATED: ['Other', 'An incident is reported', 'INCIDENT'], ARTICLE_PUBLISHED: ['Other', 'An article is published', 'ARTICLE'], LEAVE_SUBMITTED: ['Other', 'Somebody asks for leave', 'LEAVE'],
  TIMESHEET_SUBMITTED: ['Other', 'A timesheet is submitted', 'TIMESHEET'], GOAL_PROGRESS: ['Other', 'The progress of a goal changes', 'GOAL'],
  EXPENSE_SUBMITTED: ['Expenses', 'An expense is submitted', 'EXPENSE'], EXPENSE_APPROVED: ['Expenses', 'An expense is approved', 'EXPENSE'], EXPENSE_REJECTED: ['Expenses', 'An expense is rejected', 'EXPENSE'], EXPENSE_REIMBURSED: ['Expenses', 'An expense is paid back', 'EXPENSE'],
  PROJECT_AT_RISK: ['Projects', 'A project is at risk', 'PROJECT'],
  SCHEDULE: ['Time', 'At a fixed time', 'SCHEDULE', 'schedule'], WEBHOOK: ['Other services', 'Another service calls an address', 'HOOK'],
  GMAIL_RECEIVED: ['Other services', 'An email arrives in my Gmail', 'HOOK', { query: ['Only emails that fit this Gmail search', 'text', 'from:name@example.com subject:invoice'] }],
  GITHUB_RUN_FAILED: ['Other services', 'A GitHub workflow run fails', 'HOOK', { repo: ['Repository', 'repo', 'owner/name'] }]
};
/** The connection a start needs, and what it hands on as {{data.…}}. */
export const TRIGGER_SERVICES = { GMAIL_RECEIVED: ['gmail', 'read'], GITHUB_RUN_FAILED: ['github', 'read'] };
export const TRIGGER_DATA = { GMAIL_RECEIVED: ['from', 'subject', 'text', 'link'], GITHUB_RUN_FAILED: ['name', 'title', 'branch', 'commit', 'link'] };
export const entityOf = (trigger) => TRIGGERS[trigger]?.[2];
export const EVERY = [['HOUR', 'Every few hours'], ['EVERYDAY', 'Every day'], ['DAY', 'Every working day'], ['WEEK', 'On chosen days of the week'], ['MONTH', 'Every month'], ['ONCE', 'Once']];

/** `value` is what another service or an earlier step gave: text that may be a number. */
export const OPERATORS = {
  value: { is: 'is', is_not: 'is not', contains: 'contains', not_contains: 'does not contain', gt: 'is more than', lt: 'is less than', empty: 'is empty' },
  text: { is: 'is', is_not: 'is not', contains: 'contains', not_contains: 'does not contain' }, choice: { is: 'is', is_not: 'is not', in: 'is one of' }, number: { gt: 'is more than', gte: 'is at least', lt: 'is less than', lte: 'is at most', is: 'is' }, flag: { is: 'is' },
  person: { is: 'is', is_not: 'is not', empty: 'is empty' }, department: { is: 'is', is_not: 'is not', in: 'is one of', empty: 'is empty' }, project: { is: 'is', is_not: 'is not', in: 'is one of', empty: 'is empty' }
};

/**
 * What an action offers. `roles`: only these may use it, everybody else has it refused by the same rules on the pages.
 * `output`: later steps can use its result as {{s1.text}}. Fields: key: [label, type, options]. Types: line, words (texts with {{words}}), person, people, choice, number, time, link, group, department, project, goalResult, list,
 * emails (addresses, separated by commas), repo (owner/name), mcpTool. `integration`: 'email' is the sender of the workspace, [service, right] a connection of the owner.
 */
const NEEDED = { isRequired: true };
const LEADERS = ['FOUNDER', 'ADMIN'];
export const ACTIONS = {
  notify: { label: 'Send a notification', fields: { people: ['To', 'people', NEEDED], title: ['Title', 'line', NEEDED], text: ['Text', 'words', NEEDED] } },
  send_message: { label: 'Send a private message', fields: { people: ['To', 'people', NEEDED], text: ['Message', 'words', NEEDED] } },
  send_group_message: { label: 'Send a group message', fields: { groupId: ['Group', 'group', NEEDED], text: ['Message', 'words', NEEDED] } },
  notify_manager: { label: 'Tell the department manager', fields: { text: ['Text', 'words', NEEDED] }, needs: 'manager' },
  send_email: { roles: LEADERS, label: 'Send an email', fields: { people: ['To', 'people', NEEDED], title: ['Subject', 'line', NEEDED], text: ['Text', 'words', NEEDED] }, integration: 'email' },
  create_task: { roles: LEADERS, label: 'Create a task', fields: { title: ['Title', 'line', NEEDED], text: ['Description', 'words'], person: ['Who does it', 'person', NEEDED], days: ['Due in days', 'number', { ...NEEDED, min: 0, max: 365, start: 3 }], priority: ['Priority', 'choice', { choices: PRIORITY, start: 'MEDIUM' }] } },
  assign_task: { roles: LEADERS, label: 'Give the task to somebody', fields: { person: ['To', 'person', NEEDED] }, entity: 'TASK' },
  set_task_status: { label: 'Change the status of the task', fields: { status: ['New status', 'choice', { ...NEEDED, choices: TASK_STATUS }] }, entity: 'TASK' },
  create_checklist: { roles: LEADERS, label: 'Create a checklist', fields: { title: ['Title', 'line', NEEDED], items: ['Steps, one in each line', 'list', NEEDED], person: ['Who does it', 'person', NEEDED], days: ['Due in days', 'number', { ...NEEDED, min: 0, max: 365, start: 3 }] } },
  create_project: { roles: LEADERS, label: 'Create a project', fields: { title: ['Name', 'line', NEEDED], text: ['Description', 'words'], people: ['Team', 'people'], days: ['Due in days', 'number', { min: 1, max: 730 }] } },
  add_project_member: { roles: LEADERS, label: 'Add somebody to a project', fields: { projectId: ['Project, empty for the project of the record', 'project'], person: ['Who', 'person', NEEDED] } },
  create_meeting: { roles: LEADERS, label: 'Schedule a meeting', fields: { title: ['Title', 'line', NEEDED], text: ['Agenda', 'words'], people: ['Invited', 'people', NEEDED], days: ['In days', 'number', { ...NEEDED, min: 1, max: 90, start: 1 }], time: ['Time', 'time', { ...NEEDED, start: '10:00' }], minutes: ['Minutes', 'number', { ...NEEDED, min: 5, max: 480, start: 30 }], link: ['Address of the video call', 'link', NEEDED] } },
  create_request: { label: 'Create an approval request', fields: { title: ['Title', 'line', NEEDED], text: ['What has to be decided', 'words', NEEDED] } },
  create_report: { label: 'Create a report', fields: { title: ['Title', 'line', NEEDED], departmentId: ['Department, empty for all', 'department'], projectId: ['Project, empty for all', 'project'], days: ['Days to look back', 'number', { ...NEEDED, min: 1, max: 92, start: 7 }], people: ['Who gets it', 'people', NEEDED] } },
  create_incident: { label: 'Report an incident', fields: { title: ['Title', 'line', NEEDED], text: ['Details', 'words'], type: ['Kind', 'choice', { ...NEEDED, choices: INCIDENT_TYPE, start: 'OTHER' }], severity: ['Severity', 'choice', { ...NEEDED, choices: LEVEL, start: 'P2' }] } },
  update_goal: { label: 'Update the progress of a goal', fields: { goalResult: ['Key result', 'goalResult', NEEDED], add: ['Add to the value', 'number', { ...NEEDED, min: -1000000, max: 1000000, start: 1 }] } },
  update_project: { roles: LEADERS, label: 'Change the status of a project', fields: { projectId: ['Project, empty for the project of the record', 'project'], status: ['New status', 'choice', { ...NEEDED, choices: PROJECT_STATUS }] } },
  create_milestone: { roles: LEADERS, label: 'Create a milestone', fields: { projectId: ['Project, empty for the project of the record', 'project'], title: ['Title', 'line', NEEDED], days: ['Due in days', 'number', { ...NEEDED, min: 0, max: 730, start: 14 }] } },
  make_text: { label: 'Change a text', output: true, fields: { text: ['Text', 'words', NEEDED], change: ['What to do with it', 'choice', { ...NEEDED, start: 'NONE', choices: [['NONE', 'Put it together as it is'], ['FIRST_LINE', 'Keep the first line'], ['SHORT', 'Shorten to 200 characters'], ['UPPER', 'Capital letters'], ['LOWER', 'Small letters'], ['NUMBER', 'Keep the first number']] }] } },
  ask_ai: { label: 'Ask the AI', output: true, fields: { task: ['What it has to do', 'words', NEEDED], text: ['Material', 'words', NEEDED], answers: ['Allowed answers, one in each line. Empty for free text', 'list'] } },
  http_request: { roles: LEADERS, label: 'Call another service', output: true, fields: { link: ['Address', 'link', NEEDED], method: ['Method', 'choice', { ...NEEDED, choices: [['GET', 'Read (GET)'], ['POST', 'Send (POST)']], start: 'POST' }], text: ['Text to send', 'words'], path: ['Part of the answer to keep, for example data.id', 'line'] } }
};

Object.assign(ACTIONS, {
  gmail_send: { label: 'Send an email from my Gmail', fields: { emails: ['To these addresses', 'emails', NEEDED], title: ['Subject', 'line', NEEDED], text: ['Text', 'words', NEEDED] }, integration: ['gmail', 'write'] },
  gmail_draft: { label: 'Save a draft in my Gmail', fields: { emails: ['To these addresses', 'emails'], title: ['Subject', 'line', NEEDED], text: ['Text', 'words', NEEDED] }, integration: ['gmail', 'write'] },
  calendar_event: { label: 'Create an event in my Google Calendar', output: true, fields: { title: ['Title', 'line', NEEDED], text: ['Description', 'words'], days: ['In days', 'number', { ...NEEDED, min: 0, max: 365, start: 1 }], time: ['Time', 'time', { ...NEEDED, start: '10:00' }], minutes: ['Length in minutes', 'number', { ...NEEDED, min: 5, max: 1440, start: 30 }], emails: ['Invite these addresses', 'emails'], withMeet: ['Google Meet link', 'choice', { ...NEEDED, choices: [['NO', 'No'], ['YES', 'Yes']], start: 'NO' }] }, integration: ['calendar', 'write'] },
  github_issue: { label: 'Create an issue on GitHub', output: true, fields: { repo: ['Repository, as owner/name', 'repo', NEEDED], title: ['Title', 'line', NEEDED], text: ['Text', 'words'] }, integration: ['github', 'write'] },
  mcp_tool: { label: 'Use a tool of an MCP server', output: true, fields: { toolId: ['Tool', 'mcpTool', NEEDED], input: ['Input as JSON', 'words', { ...NEEDED, start: '{}' }] } }
});

/** How the library of the studio sorts them. */
export const ACTION_GROUPS = {
  Messages: ['notify', 'send_message', 'send_group_message', 'notify_manager', 'send_email'], Tasks: ['create_task', 'assign_task', 'set_task_status', 'create_checklist'], 'Projects and goals': ['create_project', 'update_project', 'add_project_member', 'create_milestone', 'update_goal'],
  'Meetings and operations': ['create_meeting', 'create_request', 'create_incident', 'create_report'], 'Text and AI': ['ask_ai', 'make_text'], 'Google, GitHub and MCP': ['gmail_send', 'gmail_draft', 'calendar_event', 'github_issue', 'mcp_tool'], 'Other services': ['http_request']
};

export const EMPTY_WORKFLOW = {
  name: '', description: '', scope: 'WORKSPACE', departmentId: '', trigger: 'TASK_OVERDUE', triggerConfig: {}, start: [], steps: [], settings: { hourlyLimit: 20, maxRetries: 2, tells: 'FAILURE' }
};
/** Templates are lists. The builder turns them into steps. `isPersonal`: useful for everybody, not only for leaders. */
const template = (key, name, description, trigger, actions, more = {}) => ({ key, name, description, trigger, actions: actions.map(([type, config]) => ({ type, config })), ...more });
const only = (...rules) => ({ match: 'ALL', groups: [{ match: 'ALL', rules: rules.map(([field, operator, value]) => ({ field, operator, value })) }] });
export const TEMPLATES = [
  template('overdue-task', 'Overdue task', 'Reminds the person and tells the department manager when an important task is late.', 'TASK_OVERDUE', [['notify', { people: ['ref:person'], title: 'Your task is overdue', text: '"{{name}}" was due on {{deadline}}. Finish it or ask for a new date.' }], ['notify_manager', { text: '"{{name}}" of {{person}} is overdue since {{deadline}}.' }]], { conditions: only(['priority', 'in', ['HIGH', 'URGENT']]) }),
  template('new-member', 'New member', 'Gives a new person a checklist for the first week.', 'PERSON_JOINED', [['create_checklist', { title: 'First week: {{name}}', items: ['Complete your profile', 'Read the onboarding articles', 'Say hello in the team chat', 'Plan the first week with your manager'], person: 'ref:person', days: 7 }], ['notify', { people: ['role:ADMIN'], title: '{{name}} is new', text: 'A checklist for the first week was created for {{name}}.' }]]),
  template('project-deadline', 'Project deadline', 'Tells the owner and the team a week before the target date.', 'PROJECT_DUE_SOON', [['notify', { people: ['ref:owner', 'ref:team'], title: '{{name}} is due soon', text: '{{name}} is due on {{due}}. {{openTasks}} tasks are open.' }]], { triggerConfig: { days: 7 }, conditions: only(['openTasks', 'gt', 0]) }),
  template('weekly-report', 'Weekly report', 'Sends the figures of the last seven days every Monday morning.', 'SCHEDULE', [['create_report', { title: 'Week until {{date}}', departmentId: '', projectId: '', days: 7, people: ['role:FOUNDER', 'role:ADMIN'] }]], { triggerConfig: { every: 'WEEK', weekdays: [1], time: '09:00' } }),
  template('meeting-follow-up', 'After a meeting', 'Reminds the organiser to write down the results.', 'MEETING_ENDED', [['notify', { people: ['ref:organiser'], title: 'Write down the results', text: '"{{name}}" is over. Add decisions and action items while everybody remembers them.' }]]),
  template('bug-assignment', 'New bug', 'Creates a task for a serious bug.', 'BUG_CREATED', [['create_task', { title: 'Fix: {{name}}', text: 'Reported by {{person}}. {{link}}', person: '', days: 2, priority: 'URGENT' }]], { conditions: only(['severity', 'in', ['HIGH', 'CRITICAL']]) }),
  template('leave-notice', 'Leave near a deadline', 'Tells the department manager when a leave overlaps the target date of a project.', 'LEAVE_SUBMITTED', [['notify_manager', { text: '{{person}} asks for {{category}} from {{from}} to {{to}}. A project of {{person}} is due in that time.' }]], { conditions: only(['overlapsDeadline', 'is', true]) }),
  template('project-health', 'Project in trouble', 'Tells the owner and the Founder when a project passes its target date.', 'PROJECT_OVERDUE', [['notify', { people: ['ref:owner', 'role:FOUNDER'], title: '{{name}} is overdue', text: '{{name}} was due on {{due}}. Progress {{progress}}%, {{overdueTasks}} overdue tasks.' }]]),
  template('pending-approval', 'Decision is late', 'Reminds the people who have to decide about a request.', 'REQUEST_OVERDUE', [['send_message', { people: ['ref:approvers'], text: 'Please decide about {{reference}} "{{name}}" of {{person}}: {{link}}' }]]),
  template('large-expense', 'Large expense', 'Tells the Founder about an expense above an amount that you choose.', 'EXPENSE_SUBMITTED', [['notify', { people: ['role:FOUNDER'], title: 'Large expense: {{name}}', text: '{{person}} sent {{reference}} for {{amount}}. {{link}}' }]], { conditions: only(['amount', 'gt', 10000]) }),
  template('expense-approved', 'Expense approved', 'Tells the department manager about money that was spent.', 'EXPENSE_APPROVED', [['notify_manager', { text: '{{reference}} "{{name}}" of {{person}} was approved: {{amount}} for {{category}}. {{link}}' }]]),
  template('my-overdue', 'My overdue tasks', 'Reminds you when one of your tasks is late.', 'TASK_OVERDUE', [['notify', { people: ['me'], title: 'Overdue: {{name}}', text: '"{{name}}" was due on {{deadline}}.' }]], { isPersonal: true, conditions: only(['person', 'is', 'me']) }),
  template('my-new-tasks', 'New task for me', 'Explains a new task in simple words when you get one.', 'TASK_ASSIGNED', [['ask_ai', { task: 'Explain this task in three short sentences and name a first step.', text: '{{name}}, priority {{priority}}, due {{deadline}}, project {{project}}', answers: [] }], ['notify', { people: ['me'], title: 'New task: {{name}}', text: '{{s1.text}}' }]], { isPersonal: true, conditions: only(['person', 'is', 'me']) }),
  template('my-week', 'My week', 'Sends you the figures of your tasks every Friday.', 'SCHEDULE', [['create_report', { title: 'My week until {{date}}', departmentId: '', projectId: '', days: 7, people: ['me'] }]], { isPersonal: true, triggerConfig: { every: 'WEEK', weekdays: [5], time: '16:00' } }),
  template('gmail-to-task', 'Email to task', 'Creates a task for every email that fits a search in your Gmail.', 'GMAIL_RECEIVED', [['create_task', { title: '{{data.subject}}', text: 'From {{data.from}}: {{data.text}}', person: 'me', days: 2, priority: 'MEDIUM' }]], { triggerConfig: { query: 'label:todo' } }),
  template('gmail-summary', 'Email in short', 'Lets the AI sum up emails that fit a search, and tells you.', 'GMAIL_RECEIVED', [['ask_ai', { task: 'Sum up this email in two short sentences and say whether an answer is needed.', text: '{{data.subject}}: {{data.text}}', answers: [] }], ['notify', { people: ['me'], title: 'Email: {{data.subject}}', text: '{{s1.text}}' }]], { isPersonal: true, triggerConfig: { query: 'is:important' } }),
  template('github-failure', 'Failed workflow run', 'Tells you when a workflow run on GitHub fails.', 'GITHUB_RUN_FAILED', [['notify', { people: ['me'], title: '{{data.name}} failed', text: '{{data.title}} on {{data.branch}}. {{data.link}}' }]], { isPersonal: true, triggerConfig: { repo: '' } }),
  template('follow-up-event', 'Time for the follow-up', 'Puts half an hour into your Google Calendar on the day after a meeting.', 'MEETING_ENDED', [['calendar_event', { title: 'Follow-up: {{name}}', text: 'Open action items: {{openActions}}. {{link}}', days: 1, time: '09:30', minutes: 30, emails: '', withMeet: 'NO' }]], { isPersonal: true }),
  template('my-requests', 'Decision about my request', 'Tells a group as soon as your request is approved.', 'REQUEST_APPROVED', [['send_group_message', { groupId: '', text: 'My request {{reference}} "{{name}}" is approved.' }]], { isPersonal: true, conditions: only(['person', 'is', 'me']) }),
  template('critical-bug', 'Critical bug with approval', 'Asks a leader first, then creates the task. If nobody approves, the reporter is told.', 'BUG_CREATED', [['create_task', { title: 'Fix: {{name}}', text: 'Reported by {{person}}. {{link}}', person: '', days: 1, priority: 'URGENT' }]], { conditions: only(['severity', 'is', 'CRITICAL']), needsApproval: true, otherwise: [{ type: 'notify', config: { people: ['ref:person'], title: 'Thank you for the report', text: '"{{name}}" is on the list.' } }] })
];
