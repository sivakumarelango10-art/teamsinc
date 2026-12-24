/** Preparation, shared notes and results of one meeting. Everybody who may see the meeting works on them; the organiser decides. */
import { mergeText } from '../../src/utils/textMerge.js';
import { query, readAs, transaction, writeAs } from '../db.js';
import { readChoice, readDay, readId, readIds, readList, readText } from '../utils/fields.js';
import { httpError } from '../utils/httpError.js';
import { readString, readStrings, writeJson } from './aiText.js';
import { getMeetingById } from './meetingService.js';
import { attachFiles, claimQueuedFiles, FILES_OF, isManager, notify, person, PRIORITIES, record } from './workspaceService.js';

export const ITEM_KINDS = ['AGENDA', 'PREPARATION', 'DISCUSSION', 'DECISION', 'ACTION', 'QUESTION'];
export const meetingLink = (id) => `/meetings/${id}`;
const mayOrganise = (user, meeting) => isManager(user) || meeting.creator?.id === user.id;

const SELECT_ITEMS = `SELECT i.id, i.kind, i.body, i.due_on::text AS "dueOn", i.is_done AS "isDone", i.origin, i.created_by AS "createdBy", ${person('o')} AS owner, i.task_id AS "taskId",
    CASE WHEN t.id IS NULL THEN NULL ELSE json_build_object('id', t.id, 'title', t.title, 'status', t.status, 'deadline', t.deadline::date::text) END AS task
  FROM public.meeting_items i LEFT JOIN public.profiles o ON o.id = i.owner_id LEFT JOIN public.tasks t ON t.id = i.task_id`;

export async function getRoom(user, id) {
  const meeting = await getMeetingById(readId(id, 'The meeting', { required: true }), user);
  const room = await readAs(user, async (run) => {
    const [found] = await run(
      `SELECT w.objectives, w.notes, w.notes_version AS "notesVersion", w.notes_updated_at AS "notesUpdatedAt", ${person('n')} AS "notesUpdatedBy", w.summary, w.summary_at AS "summaryAt", ${person('s')} AS "summaryBy",
         CASE WHEN x.id IS NULL THEN NULL ELSE json_build_object('id', x.id, 'name', x.name) END AS project,
         CASE WHEN m.id IS NULL THEN NULL ELSE json_build_object('id', m.id, 'title', m.title, 'startTime', m.start_time) END AS previous, ${FILES_OF('meeting', 'w.meeting_id')} AS files
       FROM public.meeting_workspaces w LEFT JOIN public.profiles n ON n.id = w.notes_updated_by LEFT JOIN public.profiles s ON s.id = w.summary_by LEFT JOIN public.projects x ON x.id = w.project_id LEFT JOIN public.meetings m ON m.id = w.previous_meeting_id
       WHERE w.meeting_id = $1`, [id]);
    const workspace = found || { objectives: '', notes: '', notesVersion: 0, summary: '', project: null, previous: null, files: [] };
    const items = await run(`${SELECT_ITEMS} WHERE i.meeting_id = $1 ORDER BY i.created_at`, [id]);
    const [openBefore, relatedTasks, invited] = [
      workspace.previous ? await run(`${SELECT_ITEMS} WHERE i.meeting_id = $1 AND i.kind IN ('ACTION', 'QUESTION') AND NOT i.is_done AND (t.id IS NULL OR t.status NOT IN ('COMPLETED', 'CANCELLED')) ORDER BY i.created_at`, [workspace.previous.id]) : [],
      workspace.project ? await run(`SELECT t.id, t.title, t.status, t.deadline::date::text AS deadline, ${person('p')} AS assignee FROM public.tasks t LEFT JOIN public.profiles p ON p.id = t.assigned_to WHERE t.project_id = $1 AND t.status NOT IN ('COMPLETED', 'CANCELLED') ORDER BY t.deadline LIMIT 15`, [workspace.project.id]) : [],
      await run(`SELECT ${person('p')} AS person, a.status FROM public.meeting_participants a JOIN public.profiles p ON p.id = a.profile_id WHERE a.meeting_id = $1 ORDER BY p.full_name`, [id])
    ];
    // Meetings with the same title or series, or simply the last ones before this one.
    const earlier = await run(
      `SELECT m.id, m.title, m.start_time AS "startTime" FROM public.meetings m, (SELECT start_time, series_id, title FROM public.meetings WHERE id = $1) this
       WHERE m.id <> $1 AND m.start_time < this.start_time AND m.status <> 'CANCELLED' ORDER BY (m.series_id IS NOT NULL AND m.series_id = this.series_id) DESC, (lower(m.title) = lower(this.title)) DESC, m.start_time DESC LIMIT 20`, [id]);
    return { ...workspace, items, openBefore, relatedTasks, invited, earlier };
  });
  return { meeting, ...room, canOrganise: mayOrganise(user, meeting), canCreateTasks: isManager(user) };
}

const requireMeeting = async (user, id) => getMeetingById(readId(id, 'The meeting', { required: true }), user);
async function requireOrganiser(user, id) {
  const meeting = await requireMeeting(user, id);
  if (!mayOrganise(user, meeting)) throw httpError(403, 'Only the organiser, the Founder and Admins can do this.');
  return meeting;
}
/** The row exists from the first change on. It is locked for the rest of the transaction. */
async function lockRoom(client, id) {
  await client.query('INSERT INTO public.meeting_workspaces (meeting_id) VALUES ($1) ON CONFLICT DO NOTHING', [id]);
  return (await client.query('SELECT * FROM public.meeting_workspaces WHERE meeting_id = $1 FOR UPDATE', [id])).rows[0];
}

/** Objectives, project and the meeting before this one. */
export async function saveFrame(user, id, input) {
  await requireOrganiser(user, id);
  const previousId = readId(input.previousMeetingId, 'The earlier meeting');
  if (previousId === id) throw httpError(400, 'A meeting cannot follow itself.');
  if (previousId) await requireMeeting(user, previousId);
  const [objectives, projectId] = [readText(input.objectives, 'The objectives'), readId(input.projectId, 'The project')];
  await transaction(async (client) => {
    await lockRoom(client, id);
    await client.query('UPDATE public.meeting_workspaces SET objectives = $2, project_id = $3, previous_meeting_id = $4 WHERE meeting_id = $1', [id, objectives, projectId, previousId]);
  });
  return getRoom(user, id);
}

/** Saves the notes. When somebody saved in between, both changes are joined. Returns the text everybody has now. */
export async function saveNotes(user, id, { base, text, version }) {
  await requireMeeting(user, id);
  if (typeof text !== 'string' || typeof base !== 'string') throw httpError(400, 'The notes are missing.');
  return transaction(async (client) => {
    const room = await lockRoom(client, id);
    const notes = room.notes_version === version ? text : mergeText(base, text, room.notes);
    if (notes.length > 100_000) throw httpError(400, 'The notes must not exceed 100,000 characters.');
    if (notes === room.notes) return { notes, version: room.notes_version };
    const { rows: [saved] } = await client.query('UPDATE public.meeting_workspaces SET notes = $2, notes_version = notes_version + 1, notes_updated_by = $3, notes_updated_at = now() WHERE meeting_id = $1 RETURNING notes_version', [id, notes, user.id]);
    return { notes, version: saved.notes_version };
  });
}

const readItem = (input) => ({ body: readText(input.body, 'The text', { required: true, max: 1000 }), ownerId: readId(input.ownerId, 'The person'), dueOn: readDay(input.dueOn, 'The day') });
export async function addItem(user, id, input) {
  await requireMeeting(user, id);
  const kind = readChoice(input.kind, ITEM_KINDS, 'The kind');
  const { body, ownerId, dueOn } = readItem(input);
  await query('INSERT INTO public.meeting_items (meeting_id, kind, body, owner_id, due_on, created_by) VALUES ($1, $2, $3, $4, $5, $6)', [id, kind, body, ownerId, dueOn, user.id]);
  return getRoom(user, id);
}
async function requireItem(client, meetingId, itemId) {
  const { rows: [item] } = await client.query('SELECT * FROM public.meeting_items WHERE id = $1 AND meeting_id = $2 FOR UPDATE', [readId(itemId, 'The entry', { required: true }), meetingId]);
  if (!item) throw httpError(404, 'This entry does not exist any more.');
  return item;
}
/** People change what they wrote or look after. The organiser changes everything. Anybody may tick something off. */
export async function changeItem(user, id, itemId, input) {
  const meeting = await requireMeeting(user, id);
  await transaction(async (client) => {
    const item = await requireItem(client, id, itemId);
    const onlyTicks = Object.keys(input).every((key) => key === 'isDone');
    if (!onlyTicks && !mayOrganise(user, meeting) && ![item.created_by, item.owner_id].includes(user.id)) throw httpError(403, 'You can change what you wrote. The organiser can change everything.');
    const next = onlyTicks ? { body: item.body, ownerId: item.owner_id, dueOn: item.due_on } : readItem({ body: item.body, ...input });
    await client.query('UPDATE public.meeting_items SET body = $2, owner_id = $3, due_on = $4, is_done = $5 WHERE id = $1', [itemId, next.body, next.ownerId, next.dueOn, input.isDone === undefined ? item.is_done : input.isDone === true]);
  });
  return getRoom(user, id);
}
export async function removeItem(user, id, itemId) {
  const meeting = await requireMeeting(user, id);
  await transaction(async (client) => {
    const item = await requireItem(client, id, itemId);
    if (!mayOrganise(user, meeting) && item.created_by !== user.id) throw httpError(403, 'You can remove what you wrote. The organiser can remove everything.');
    await client.query('DELETE FROM public.meeting_items WHERE id = $1', [itemId]);
  });
  return getRoom(user, id);
}

export async function addMeetingFiles(user, id, files) {
  await requireMeeting(user, id);
  await transaction(async (client) => { await lockRoom(client, id); await attachFiles(client, user, 'meeting', id, files); });
  return getRoom(user, id);
}
export async function removeMeetingFile(user, id, fileId) {
  const meeting = await requireMeeting(user, id);
  await transaction(async (client) => {
    const { rowCount } = await client.query("DELETE FROM public.workspace_files WHERE id = $1 AND entity_type = 'meeting' AND entity_id = $2 AND (owner_id = $3 OR $4)", [readId(fileId, 'The file', { required: true }), id, user.id, mayOrganise(user, meeting)]);
    if (!rowCount) throw httpError(404, 'This file does not exist or is not yours.');
    await claimQueuedFiles(client, user);
  });
  return getRoom(user, id);
}

/** Who is invited by name. Answers of people who stay are kept. */
export async function setParticipants(user, id, personIds) {
  const meeting = await requireOrganiser(user, id);
  const ids = readIds(personIds, 'The people', { max: 500, required: meeting.visibility.startsWith('INVITED') });
  await transaction(async (client) => {
    await client.query('DELETE FROM public.meeting_participants WHERE meeting_id = $1 AND NOT profile_id = ANY($2::uuid[])', [id, ids]);
    const { rows } = await client.query('INSERT INTO public.meeting_participants (meeting_id, profile_id) SELECT $1, p.id FROM public.profiles p WHERE p.id = ANY($2::uuid[]) AND p.is_active ON CONFLICT DO NOTHING RETURNING profile_id', [id, ids]);
    await notify(client, { to: rows.map(({ profile_id: to }) => to), from: user.id, kind: 'meetings', type: 'MEETING_INVITATION', title: 'You are invited to a meeting', message: `${user.full_name} invited you to "${meeting.title}".`, link: meetingLink(id), referenceId: id });
    await record(client, user, 'meeting.participants_changed', 'meeting', id, { people: ids.length });
  });
  return getRoom(user, id);
}

// ---------------------------------------------------------------------------
// After the meeting
// ---------------------------------------------------------------------------
const REVIEW = `The material is what people wrote down for one meeting. Prepare what follows from it. JSON:
{"summary": string (at most 8 short sentences or bullet points), "decisions": [string], "tasks": [{"title": string, "description": string, "person": string or null, "deadline": "YYYY-MM-DD" or null, "priority": "LOW"|"MEDIUM"|"HIGH"|"URGENT"}], "questions": [string], "followUp": string (a short message to the participants)}
A decision is something the material says was decided, not a proposal. "person" is the name written in the material next to that work, otherwise null. "deadline" only if the material gives a day; work out words like "Friday" from the date of the meeting. Leave out what the material lists as decided, planned or open already under "Already recorded". Never say who attended or was absent: the notes do not show that.`;

/** Proposals from the notes. Nothing is saved. */
export async function reviewMeeting(user, id) {
  const { meeting, objectives, notes, items } = await getRoom(user, id);
  const of = (kind) => items.filter((item) => item.kind === kind).map(({ body, owner, dueOn }) => `- ${body}${owner ? ` (${owner.full_name})` : ''}${dueOn ? `, by ${dueOn}` : ''}`).join('\n');
  if (`${notes}${of('DISCUSSION')}`.trim().length < 20) throw httpError(409, 'There is not enough written down yet. Add notes or discussion points first.');
  const material = [`Meeting: ${meeting.title}`, `Date: ${new Date(meeting.startTime).toISOString().slice(0, 10)}`, objectives && `Objectives:\n${objectives}`, meeting.agenda && `Agenda:\n${meeting.agenda}`, of('AGENDA'), `Discussion points:\n${of('DISCUSSION')}`, `Notes:\n${notes.slice(0, 50_000)}`,
    `Already recorded:\nDecisions:\n${of('DECISION')}\nActions:\n${of('ACTION')}\nQuestions:\n${of('QUESTION')}`].filter(Boolean).join('\n\n');
  const proposal = await writeJson(user, {
    task: REVIEW, material, maxTokens: 4000,
    read: (value) => ({
      summary: readString(value.summary, 6000), decisions: readStrings(value.decisions, { length: 1000 }), questions: readStrings(value.questions, { length: 1000 }), followUp: readString(value.followUp, 3000),
      tasks: (Array.isArray(value.tasks) ? value.tasks : []).slice(0, 20).map((task) => ({
        title: readString(task?.title, 200), description: readString(task?.description, 2000), person: readString(task?.person, 120),
        deadline: /^\d{4}-\d{2}-\d{2}$/.test(task?.deadline) && !Number.isNaN(Date.parse(task.deadline)) ? task.deadline : null, priority: PRIORITIES.includes(task?.priority) ? task.priority : 'MEDIUM'
      })).filter(({ title }) => title)
    })
  });
  // A name becomes a person only when it fits exactly one. Everything else is left to the organiser.
  const { rows: people } = await query('SELECT id, full_name FROM public.profiles WHERE is_active');
  const find = (name) => {
    const wanted = name.trim().toLowerCase();
    const matches = wanted ? people.filter(({ full_name: full }) => full.toLowerCase() === wanted || full.toLowerCase().split(/\s+/)[0] === wanted) : [];
    return matches.length === 1 ? matches[0].id : null;
  };
  return { ...proposal, tasks: proposal.tasks.map((task) => ({ ...task, personId: find(task.person) })) };
}

/** A task with the rights of the person: row security refuses it for those who may not create tasks. */
export async function createTask(client, user, { title, description = '', personId, deadline, priority = 'MEDIUM', projectId = null, departmentId = null }) {
  const values = [readText(title, 'The title', { required: true, max: 200 }), readText(description, 'The description'), readChoice(priority, PRIORITIES, 'The priority'), readDay(deadline, 'The deadline', { required: true }), readId(personId, 'The person', { required: true }), user.id, projectId, departmentId];
  const { rows: [assignee] } = await client.query('SELECT 1 FROM public.profiles WHERE id = $1 AND is_active', [personId]);
  if (!assignee) throw httpError(400, `Choose who does "${values[0]}".`);
  try {
    const [task] = await writeAs(client, user, (run) => run(
      "INSERT INTO public.tasks (title, description, status, priority, deadline, assigned_to, assigned_by, project_id, department_id) VALUES ($1, $2, 'TODO', $3, $4, $5, $6, $7, $8) RETURNING id", values));
    return task.id;
  } catch (err) {
    if (err.code === '42501') throw httpError(403, 'Only the Founder and Admins can create tasks.');
    throw err;
  }
}

/** Saves what the organiser kept from the proposals: all of it, or nothing. */
export async function acceptReview(user, id, input) {
  await requireOrganiser(user, id);
  const summary = readText(input.summary, 'The summary', { max: 10_000 });
  const lists = ['decisions', 'questions'].map((name) => readList(input[name], `The ${name}`, { max: 30 }).map((item) => readText(item, 'An entry', { required: true, max: 1000 })));
  const tasks = readList(input.tasks, 'The tasks', { max: 20 });
  await transaction(async (client) => {
    const room = await lockRoom(client, id);
    if (summary) await client.query('UPDATE public.meeting_workspaces SET summary = $2, summary_by = $3, summary_at = now() WHERE meeting_id = $1', [id, summary, user.id]);
    const add = (kind, body, owner = null, due = null, taskId = null) => client.query("INSERT INTO public.meeting_items (meeting_id, kind, body, owner_id, due_on, task_id, origin, created_by) VALUES ($1, $2, $3, $4, $5, $6, 'AI', $7)", [id, kind, body, owner, due, taskId, user.id]);
    for (const body of lists[0]) await add('DECISION', body);
    for (const body of lists[1]) await add('QUESTION', body);
    for (const task of tasks) {
      const taskId = await createTask(client, user, { ...task, projectId: room.project_id });
      await add('ACTION', readText(task.title, 'The title', { max: 200 }), task.personId, task.deadline, taskId);
    }
    await record(client, user, 'meeting.follow_up', 'meeting', id, { tasks: tasks.length, decisions: lists[0].length });
  });
  return getRoom(user, id);
}

/** Turns one action item into a task and keeps both connected. */
export async function makeTask(user, id, itemId, input) {
  await requireMeeting(user, id);
  await transaction(async (client) => {
    const room = await lockRoom(client, id);
    const item = await requireItem(client, id, itemId);
    if (item.kind !== 'ACTION') throw httpError(400, 'Only an action item can become a task.');
    if (item.task_id) throw httpError(409, 'This action item is a task already.');
    const taskId = await createTask(client, user, { title: item.body.slice(0, 200), description: `From the meeting ${meetingLink(id)}`, ...input, projectId: room.project_id });
    await client.query('UPDATE public.meeting_items SET task_id = $2, owner_id = $3, due_on = $4 WHERE id = $1', [itemId, taskId, input.personId, input.deadline]);
  });
  return getRoom(user, id);
}
