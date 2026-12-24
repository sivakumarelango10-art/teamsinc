/**
 * What an automation does. Every action runs with the rights of its owner: `prepare` reads and checks, `run(sql, client)` changes
 * data in one transaction together with the note that it is done. The checks and rules are the ones people and the Copilot use.
 * What must happen outside, such as an email, happens in `before` and can hand on a text: { output }.
 */
import { asText, fillWords, readPath } from '../../src/utils/workflowRules.js';
import { getProjectHealth, summarizeTasks } from '../../src/utils/projectMetrics.js';
import { readAs } from '../db.js';
import { httpError } from '../utils/httpError.js';
import { safeFetch } from '../utils/safeFetch.js';
import { addDays } from '../utils/workdays.js';
import { readString, writeJson, writeText } from './aiText.js';
import { ACTIONS as COPILOT_ACTIONS } from './copilotActionTools.js';
import { operate } from './connectorService.js';
import { planAddition } from './goalService.js';
import { insertIncident, incidentLink } from './incidentService.js';
import { insertRequest, requestLink } from './requestService.js';
import { sendMail } from './mailService.js';
import { callTool, findTool } from './mcpService.js';
import { atLocalTime } from './meetingService.js';
import { resolvePeople, resolvePerson } from './workflowFacts.js';
import { isManager, notify, record } from './workspaceService.js';

const names = (people) => people.map(({ name }) => name).join(', ');
/** Messages in the name of TeamSinc are a tool of those who lead. Everybody else reaches only themselves, or the department they manage. */
async function mayTell({ client, user, workflow }, people) {
  const others = people.filter(({ id }) => id !== user.id).map(({ id }) => id);
  if (isManager(user) || !others.length) return people;
  const { rows } = workflow.scope === 'DEPARTMENT' ? await client.query('SELECT user_id FROM public.department_members WHERE department_id = $1 AND user_id = ANY($2::uuid[])', [workflow.department_id, others]) : { rows: [] };
  if (rows.length < others.length) throw httpError(403, workflow.scope === 'DEPARTMENT' ? 'An automation of a department sends notifications only to people of this department.' : 'A personal automation sends notifications only to its owner. Use a private message for somebody else.');
  return people;
}
const need = (people) => { if (!people.length) throw httpError(409, 'Nobody with an active account fits the people of this action.'); return people; };
/** An action of the Copilot with the same checks. The automation was confirmed when it was switched on, so nothing is asked again. */
async function asCopilot(name, wanted, { user, timeZone }) {
  const action = COPILOT_ACTIONS.find((one) => one.name === name);
  if (action.roles && !action.roles.includes(user.role)) throw httpError(403, 'The owner of this automation may not do this any more.');
  return action.prepare(wanted, { user, timeZone, said: [], picked: [], isConfirmed: true, read: (run) => readAs(user, run) });
}
/** Hands over to a Copilot action and says in the timeline what was done. */
const through = async (name, wanted, context, detail) => {
  const plan = await asCopilot(name, wanted, context);
  return { detail, asServer: plan.asServer, run: async (sql, client) => { const saved = await plan.run(sql, client); if (!saved) throw httpError(403, 'The owner of this automation may not change this record.'); return saved; } };
};
const lines = (items) => items.map((item) => `- ${item}`).join('\n');

/** `context`: { config, loaded, client, user, timeZone, today, run, fill }. `client` only reads here. */
export const RUNNERS = {
  async notify(context) {
    const { config, loaded, client, fill } = context;
    const people = need(await mayTell(context, await resolvePeople(client, config.people, loaded)));
    return { detail: names(people), asServer: true, run: (_, db) => tell(db, { people, title: fill(config.title), message: fill(config.text), loaded }) };
  },
  async notify_manager({ config, loaded, client, fill }) {
    const people = await resolvePeople(client, 'ref:manager', loaded);
    if (!people.length) throw httpError(409, 'The department of this record has no manager. Choose one on the page Departments.');
    return { detail: names(people), asServer: true, run: (_, db) => tell(db, { people, title: loaded.words.name, message: fill(config.text), loaded }) };
  },
  async send_message(context) {
    const people = need((await resolvePeople(context.client, context.config.people, context.loaded)).filter(({ id }) => id !== context.user.id));
    return through('send_chat_message', { personIds: people.map(({ id }) => id), message: context.fill(context.config.text) }, context, names(people));
  },
  send_group_message: (context) => through('send_group_message', { groupId: context.config.groupId, message: context.fill(context.config.text) }, context, ''),
  async send_email({ config, loaded, client, run, step, fill }) {
    const people = need(await resolvePeople(client, config.people, loaded));
    // Sent before the note is saved. If the server stops in between, the same key keeps the email from going out twice.
    return { detail: names(people), before: () => sendMail({ to: people.map(({ email }) => email), subject: fill(config.title), text: fill(config.text), key: `workflow/${run.id}/${step}` }), asServer: true, run: async () => null };
  },
  async create_task(context) {
    const { config, loaded, client, today, fill } = context;
    const person = await resolvePerson(client, config.person, loaded);
    return through('create_task', { title: fill(config.title).slice(0, 200), description: config.text ? fill(config.text) : '', personId: person.id, deadline: addDays(today, config.days), priority: config.priority || 'MEDIUM', projectId: loaded.record.projectId, departmentId: loaded.record.departmentId }, context, `${fill(config.title)}, ${person.name}`);
  },
  async assign_task(context) {
    const person = await resolvePerson(context.client, context.config.person, context.loaded);
    if (person.id === context.loaded.facts.person) return { detail: `${person.name} has it already`, asServer: true, run: async () => null };
    return through('update_task', { taskId: context.loaded.record.taskId, personId: person.id }, context, person.name);
  },
  async set_task_status(context) {
    const { config, loaded } = context;
    if (loaded.facts.status === config.status) return { detail: 'It has this status already', asServer: true, run: async () => null };
    return through('change_task_status', { taskId: loaded.record.taskId, status: config.status }, context, '');
  },
  /** For a meeting the steps become its preparation, otherwise one task that holds the list. */
  async create_checklist(context) {
    const { config, loaded, client, today, fill, user } = context;
    const person = await resolvePerson(client, config.person, loaded);
    const steps = config.items.map(fill);
    if (loaded.record.meetingId) {
      return { detail: `${steps.length} steps for ${person.name}`, asServer: true, run: (_, db) => db.query("INSERT INTO public.meeting_items (meeting_id, kind, body, owner_id, created_by) SELECT $1, 'PREPARATION', step, $3, $4 FROM unnest($2::text[]) AS step", [loaded.record.meetingId, steps, person.id, user.id]) };
    }
    return through('create_task', { title: fill(config.title).slice(0, 200), description: lines(steps), personId: person.id, deadline: addDays(today, config.days), priority: 'MEDIUM', projectId: loaded.record.projectId, departmentId: loaded.record.departmentId }, context, `${fill(config.title)}, ${steps.length} steps for ${person.name}`);
  },
  async create_project(context) {
    const { config, loaded, client, today, fill } = context;
    const people = await resolvePeople(client, config.people, loaded);
    return through('create_project', { name: fill(config.title).slice(0, 120), description: config.text ? fill(config.text) : '', memberIds: people.map(({ id }) => id), dueDate: config.days ? addDays(today, config.days) : '', startDate: today }, context, fill(config.title));
  },
  async add_project_member(context) {
    const { config, loaded, client } = context;
    const projectId = config.projectId || loaded.record.projectId;
    if (!projectId) throw httpError(409, 'This record belongs to no project. Choose one in the action.');
    const person = await resolvePerson(client, config.person, loaded);
    return through('add_project_members', { projectId, personIds: [person.id] }, context, person.name);
  },
  async create_meeting(context) {
    const { config, loaded, client, today, fill } = context;
    const people = need(await resolvePeople(client, config.people, loaded));
    return through('create_meeting', { title: fill(config.title).slice(0, 200), agenda: config.text ? fill(config.text) : '', start: `${addDays(today, config.days)}T${config.time}`, minutes: config.minutes, link: config.link, audience: 'INVITED', personIds: people.map(({ id }) => id) }, context, `${fill(config.title)}, ${names(people)}`);
  },
  async create_request({ config, loaded, user, fill }) {
    const title = fill(config.title).slice(0, 200);
    return { detail: title, asServer: true, run: async (_, db) => { const { rows: [category] } = await db.query("SELECT id FROM public.request_categories WHERE key = 'other'"); const request = await insertRequest(db, user, { categoryId: category?.id, kind: 'GENERAL', title, description: fill(config.text), projectId: loaded.record.projectId, departmentId: loaded.record.departmentId }); return { link: requestLink(request.id) }; } };
  },
  async create_incident({ config, user, fill }) {
    const title = fill(config.title).slice(0, 200);
    return { detail: title, asServer: true, run: async (_, db) => ({ link: incidentLink(await insertIncident(db, user, { title, description: config.text ? fill(config.text) : '', type: config.type, severity: config.severity })) }) };
  },
  async update_goal({ config, user }) {
    const plan = await planAddition(user, ...config.goalResult.split(':'), config.add);
    return { detail: plan.title, asServer: true, run: (_, db) => plan.run(db) };
  },
  async create_report(context) {
    const { config, loaded, client, user, run, fill } = context;
    const people = need(await mayTell(context, await resolvePeople(client, config.people, loaded)));
    const title = fill(config.title);
    const body = await writeReport(context);
    return {
      detail: `${title}, ${names(people)}`, asServer: true,
      async run(_, db) {
        const { rows: [report] } = await db.query('INSERT INTO public.workflow_reports (run_id, title, body, recipient_ids) VALUES ($1, $2, $3, $4) RETURNING id', [run.id, title, body, people.map(({ id }) => id)]);
        const link = `/automation?report=${report.id}`;
        await notify(db, { to: people.map(({ id }) => id), kind: 'automation', type: 'WORKFLOW_REPORT', title, message: 'A new report is ready.', link, referenceId: report.id });
        await record(db, user, 'report.created', 'report', report.id, { people: people.length });
        return { link };
      }
    };
  },
  update_project: (context) => through('update_project', { projectId: projectOf(context), status: context.config.status }, context, ''),
  async create_milestone(context) {
    const { config, today, user, fill } = context;
    const title = fill(config.title).slice(0, 140);
    return { detail: title, run: async (sql) => { const [saved] = await sql('INSERT INTO public.project_milestones (project_id, title, due_date, created_by) VALUES ($1, $2, $3, $4) RETURNING id', [projectOf(context), title, addDays(today, config.days), user.id]); if (!saved) throw httpError(403, 'The owner of this automation may not change this project.'); return { link: `/projects?project=${projectOf(context)}` }; } };
  },
  async make_text({ config, fill }) {
    return onlyText(CHANGES[config.change](fill(config.text)));
  },
  async ask_ai({ config, user, fill }) {
    const [task, material] = [fill(config.task), fill(config.text).slice(0, 20_000)];
    if (!config.answers?.length) return { detail: 'The AI wrote a text', asServer: true, run: async () => null, before: async () => ({ output: (await writeText(user, { task, material, maxTokens: 1200 })).text }) };
    const choose = async () => {
      const { choice } = await writeJson(user, { maxTokens: 200, material, task: `${task}\n\nChoose exactly one of these answers: ${JSON.stringify(config.answers)}. The form is {"choice": "the answer"}.`, read: (value) => ({ choice: config.answers.find((one) => one.toLowerCase() === readString(value?.choice, 200).toLowerCase()) }) });
      if (!choice) throw httpError(502, 'The AI gave none of the allowed answers.');
      return { output: choice, detail: `The AI chose "${choice}"` };
    };
    return { detail: '', asServer: true, run: async () => null, before: choose };
  },
  async http_request({ config, run, step, fill }) {
    const text = config.method === 'POST' ? fill(config.text || '') : undefined;
    const isJson = text !== undefined && isJsonText(text);
    return {
      detail: `${config.method} ${new URL(config.link).host}`, asServer: true, run: async () => null,
      async before() {
        const response = await safeFetch(config.link, { method: config.method, body: text, maxBytes: 256_000, headers: { Accept: 'application/json, text/plain', ...(text !== undefined && { 'Content-Type': isJson ? 'application/json' : 'text/plain; charset=utf-8', 'Idempotency-Key': `${run.id}-${step}` }) } });
        const answer = await response.text();
        if (!response.ok) throw httpError(response.status === 429 || response.status >= 500 ? 503 : 409, `${new URL(config.link).host} answered with status ${response.status}.`);
        return { output: config.path ? asText(isJsonText(answer) ? readPath(JSON.parse(answer), config.path) : undefined) : answer };
      }
    };
  },

  // Through the connections of the owner. The key keeps a repeated step from doing it twice.
  gmail_send: (context) => outside(context, context.config.emails, 'gmail', 'send', mailOf(context)),
  gmail_draft: (context) => outside(context, context.fill(context.config.title), 'gmail', 'draft', mailOf(context)),
  calendar_event(context) {
    const { config, today, timeZone, fill } = context;
    const start = atLocalTime(`${addDays(today, config.days)}T${config.time}`, timeZone);
    const input = { title: fill(config.title).slice(0, 300), description: config.text ? fill(config.text) : '', start: start.toISOString(), end: new Date(start.getTime() + config.minutes * 60_000).toISOString(), timeZone, ...(config.emails && { people: config.emails }), withMeet: config.withMeet === 'YES' };
    return outside(context, input.title, 'calendar', 'createEvent', input, ({ meetLink, link }) => meetLink || link);
  },
  github_issue: (context) => outside(context, `${context.config.repo}: ${context.fill(context.config.title)}`, 'github', 'createIssue', { repo: context.config.repo, title: context.fill(context.config.title).slice(0, 250), text: context.config.text ? context.fill(context.config.text) : '' }, ({ link }) => link),
  async mcp_tool({ config, user, run, step, fill }) {
    const tool = await findTool(user, config.toolId);
    if (tool.needsConfirmation) throw httpError(409, `"${tool.title || tool.name}" needs a confirmation each time, so an automation cannot use it.`);
    // Filled in after reading the JSON, so a word can never add fields of its own.
    const input = fillDeep(JSON.parse(config.input), fill);
    return { detail: `${tool.title || tool.name} of ${tool.server}`, asServer: true, run: async () => null, async before() { const { text, isError } = await callTool(user, tool.id, input, { key: `workflow/${run.id}/${step}` }); if (isError) throw httpError(409, `${tool.server} reported a problem: ${text.slice(0, 200)}`); return { output: text }; } };
  }
};
const mailOf = ({ config, fill }) => ({ to: config.emails, subject: fill(config.title), text: fill(config.text) });
const outside = async ({ user, run, step }, detail, service, operation, input, outputOf) => ({
  detail, asServer: true, run: async () => null,
  async before() { const result = await operate(user, service, operation, input, { key: `workflow/${run.id}/${step}` }); return outputOf ? { output: outputOf(result) || '' } : undefined; }
});
const fillDeep = (value, fill) => (typeof value === 'string' ? fill(value) : Array.isArray(value) ? value.map((one) => fillDeep(one, fill)) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, fillDeep(one, fill)])) : value);
const projectOf = ({ config, loaded }) => { const id = config.projectId || loaded.record.projectId; if (!id) throw httpError(409, 'This record belongs to no project. Choose one in the action.'); return id; };
const onlyText = (output) => ({ detail: '', asServer: true, run: async () => null, before: async () => ({ output }) });
const isJsonText = (text) => { try { JSON.parse(text); return true; } catch { return false; } };
const CHANGES = {
  NONE: (text) => text, FIRST_LINE: (text) => text.split('\n').map((line) => line.trim()).find(Boolean) || '', SHORT: (text) => (text.length > 200 ? `${text.slice(0, 197)}...` : text),
  UPPER: (text) => text.toUpperCase(), LOWER: (text) => text.toLowerCase(), NUMBER: (text) => text.match(/-?\d+(?:\.\d+)?/)?.[0] || ''
};
const tell = (db, { people, title, message, loaded }) => notify(db, { to: people.map(({ id }) => id), kind: 'automation', type: 'WORKFLOW', title, message, link: loaded.path, referenceId: loaded.record.taskId || null });

/** Figures of the last days as text. Only what the owner of the automation can see. */
async function writeReport({ config: { departmentId, projectId, days }, user, today }) {
  const { tasks, projects, scope } = await readAs(user, async (run) => {
    const where = `($1::uuid IS NULL OR t.department_id = $1 OR (t.department_id IS NULL AND EXISTS (SELECT 1 FROM public.department_members m WHERE m.department_id = $1 AND m.user_id = t.assigned_to))) AND ($2::uuid IS NULL OR t.project_id = $2)`;
    const filter = [departmentId || null, projectId || null];
    return {
      tasks: await run(`SELECT t.title, t.status, t.deadline::date::text AS deadline, t.created_at::date::text AS created, t.updated_at::date::text AS changed, p.full_name AS person FROM public.tasks t LEFT JOIN public.profiles p ON p.id = t.assigned_to WHERE ${where} ORDER BY t.deadline`, filter),
      projects: await run(`SELECT x.id, x.name, x.status, x.start_date::text, x.due_date::text, COALESCE((SELECT json_agg(json_build_object('status', t.status, 'deadline', t.deadline::date::text)) FROM public.tasks t WHERE t.project_id = x.id), '[]') AS tasks
        FROM public.projects x WHERE x.status NOT IN ('COMPLETED', 'CANCELLED') AND ($2::uuid IS NULL OR x.id = $2) AND ($1::uuid IS NULL OR EXISTS (SELECT 1 FROM public.project_departments d WHERE d.project_id = x.id AND d.department_id = $1)) ORDER BY x.name LIMIT 30`, filter),
      scope: await run('SELECT (SELECT name FROM public.departments WHERE id = $1::uuid) AS department, (SELECT name FROM public.projects WHERE id = $2::uuid) AS project', filter)
    };
  });
  const from = addDays(today, -days);
  const now = new Date(`${today}T12:00:00`);
  const summary = summarizeTasks(tasks, now);
  const done = tasks.filter(({ status, changed }) => status === 'COMPLETED' && changed >= from);
  const late = tasks.filter(({ status, deadline }) => !['COMPLETED', 'CANCELLED'].includes(status) && deadline < today);
  const some = (list, show) => (list.length ? `${lines(list.slice(0, 15).map(show))}${list.length > 15 ? `\n- and ${list.length - 15} more` : ''}` : 'None.');
  return [
    `For ${[scope[0].department, scope[0].project].filter(Boolean).join(', ') || 'all departments and projects'}, from ${from} to ${today}.`,
    '## Tasks', lines([`Completed in this time: ${done.length}`, `Created in this time: ${tasks.filter(({ created }) => created >= from).length}`, `Open now: ${summary.open}`, `Overdue now: ${summary.overdue}`]),
    '## Overdue', some(late, ({ title, person, deadline }) => `${title}, ${person || 'nobody'}, due ${deadline}`),
    '## Completed', some(done, ({ title, person }) => `${title}, ${person || 'nobody'}`),
    '## Projects', some(projects.map((project) => { const figures = summarizeTasks(project.tasks, now); return { ...project, figures, health: getProjectHealth(project, figures, now) }; }), ({ name, figures, health }) => `${name}: ${figures.progress}%, ${health.label.toLowerCase()}${health.reasons.length ? ` (${health.reasons.join(', ')})` : ''}`)
  ].join('\n\n');
}

export const fillWith = (words) => (text) => fillWords(text ?? '', words);
