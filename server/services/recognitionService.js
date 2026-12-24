/** Recognition and suggestions. Nobody is ranked: figures are sums of the team, never of a person. */
import { query, readAs, transaction } from '../db.js';
import { readChoice, readId, readIds, readLimit, readText } from '../utils/fields.js';
import { httpError } from '../utils/httpError.js';
import { workspaceToday } from './leaveService.js';
import { idsWithRole, isInProject, isLeader, isManager, notify, person, record } from './workspaceService.js';

export const KUDOS_KINDS = ['KUDOS', 'APPRECIATION', 'PROJECT', 'COLLABORATION', 'INNOVATION', 'PROBLEM_SOLVING', 'MENTORSHIP'];
const VISIBILITY = ['TEAM', 'DEPARTMENT', 'PRIVATE'];
const DAILY_LIMIT = 30;

const SELECT_KUDOS = `SELECT k.id, k.kind, k.message, k.visibility, k.created_at AS "createdAt", ${person('s')} AS sender, CASE WHEN x.id IS NULL THEN NULL ELSE json_build_object('id', x.id, 'name', x.name) END AS project,
    (SELECT json_agg(json_build_object('id', p.id, 'full_name', p.full_name, 'avatar_url', p.avatar_url, 'isHidden', r.is_hidden) ORDER BY p.full_name) FROM public.kudos_recipients r JOIN public.profiles p ON p.id = r.profile_id WHERE r.kudos_id = k.id) AS recipients
  FROM public.kudos k LEFT JOIN public.profiles s ON s.id = k.sender_id LEFT JOIN public.projects x ON x.id = k.project_id`;

/** box: 'all' that the person may see, 'received' or 'sent'. */
export async function listKudos(user, { box, kind, department, before, limit = 40 } = {}) {
  const values = [];
  const where = ['true'];
  const add = (value, condition) => { if (value) { values.push(value); where.push(condition.replaceAll('?', `$${values.length}`)); } };
  const view = readChoice(box, ['all', 'received', 'sent'], 'The list', 'all');
  if (view === 'received') add(user.id, 'EXISTS (SELECT 1 FROM public.kudos_recipients r WHERE r.kudos_id = k.id AND r.profile_id = ?)');
  if (view === 'sent') add(user.id, 'k.sender_id = ?');
  add(kind && readChoice(kind, KUDOS_KINDS, 'The kind'), 'k.kind = ?');
  add(readId(department, 'The department'), 'EXISTS (SELECT 1 FROM public.kudos_recipients r JOIN public.department_members m ON m.user_id = r.profile_id WHERE r.kudos_id = k.id AND m.department_id = ?)');
  if (before) add(Number.isNaN(Date.parse(before)) ? null : before, 'k.created_at < ?');
  const count = readLimit(limit, 40, 100);
  const rows = await readAs(user, (run) => run(`${SELECT_KUDOS} WHERE ${where.join(' AND ')} ORDER BY k.created_at DESC LIMIT ${count + 1}`, values));
  return { kudos: rows.slice(0, count), hasMore: rows.length > count };
}

export async function sendKudos(user, input) {
  const [kind, visibility] = [readChoice(input.kind, KUDOS_KINDS, 'The kind', 'KUDOS'), readChoice(input.visibility, VISIBILITY, 'Who can see it', 'TEAM')];
  const message = readText(input.message, 'The message', { required: true, max: 1000 });
  const [ids, projectId] = [readIds(input.personIds, 'The people', { required: true, max: 20 }), readId(input.projectId, 'The project')];
  if (message.length < 3) throw httpError(400, 'Write what the person did.');
  if (ids.includes(user.id)) throw httpError(400, 'You cannot send a recognition to yourself.');
  return transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('kudos:' || $1))", [user.id]);
    const { rows: [{ sent }] } = await client.query("SELECT count(*)::int AS sent FROM public.kudos WHERE sender_id = $1 AND created_at > now() - interval '1 day'", [user.id]);
    if (sent >= DAILY_LIMIT) throw httpError(429, `You can send ${DAILY_LIMIT} recognitions a day.`);
    const { rows: people } = await client.query('SELECT id FROM public.profiles WHERE id = ANY($1::uuid[]) AND is_active', [ids]);
    if (people.length !== ids.length) throw httpError(400, 'One of the people does not have an active account.');
    if (projectId && !(await isInProject(client, user, projectId))) throw httpError(403, 'You can only name a project you belong to.');
    const { rows: [kudos] } = await client.query('INSERT INTO public.kudos (kind, message, visibility, project_id, sender_id) VALUES ($1, $2, $3, $4, $5) RETURNING id', [kind, message, visibility, projectId, user.id]);
    await client.query('INSERT INTO public.kudos_recipients (kudos_id, profile_id) SELECT $1, unnest($2::uuid[])', [kudos.id, ids]);
    await notify(client, { to: ids, from: user.id, kind: 'recognition', type: 'KUDOS_RECEIVED', title: `${user.full_name} recognised your work`, message, link: '/recognition?box=received', referenceId: kudos.id });
    return kudos.id;
  });
}
/** A recipient decides whether others see the recognition. */
export async function hideKudos(user, id, isHidden) {
  const { rowCount } = await query('UPDATE public.kudos_recipients SET is_hidden = $3 WHERE kudos_id = $1 AND profile_id = $2', [readId(id, 'The recognition', { required: true }), user.id, isHidden === true]);
  if (!rowCount) throw httpError(404, 'This recognition was not sent to you.');
}
export async function removeKudos(user, id) {
  const kudosId = readId(id, 'The recognition', { required: true });
  await transaction(async (client) => {
    const { rows: [kudos] } = await client.query("DELETE FROM public.kudos WHERE id = $1 AND (sender_id = $2 OR ($3 AND visibility = 'TEAM')) RETURNING sender_id", [kudosId, user.id, isManager(user)]);
    if (!kudos) throw httpError(404, 'This recognition does not exist or is not yours.');
    if (kudos.sender_id !== user.id) await record(client, user, 'kudos.removed', 'kudos', kudosId);
  });
}

/** What the team reached in one month, from what is recorded anyway. */
export async function getHighlights(user, month) {
  const today = await workspaceToday();
  const first = month ? `${readMonth(month)}-01` : `${today.slice(0, 7)}-01`;
  const range = [first];
  const inMonth = (column) => `${column} >= $1::date AND ${column} < $1::date + interval '1 month'`;
  return readAs(user, async (run) => ({
    month: first.slice(0, 7),
    projects: await run(`SELECT id, name, updated_at AS at FROM public.projects WHERE status = 'COMPLETED' AND ${inMonth('updated_at')} ORDER BY updated_at DESC LIMIT 20`, range),
    milestones: await run(`SELECT m.id, m.title, x.name AS project, m.updated_at AS at FROM public.project_milestones m JOIN public.projects x ON x.id = m.project_id WHERE m.status = 'COMPLETED' AND ${inMonth('m.updated_at')} ORDER BY m.updated_at DESC LIMIT 20`, range),
    goals: await run(`SELECT id, title, closed_at AS at FROM public.goals WHERE status = 'COMPLETED' AND ${inMonth('closed_at')} ORDER BY closed_at DESC LIMIT 20`, range),
    welcomed: await run(`SELECT ${person('p')} AS person, p.created_at AS at FROM public.profiles p WHERE p.is_active AND ${inMonth('p.created_at')} ORDER BY p.created_at DESC LIMIT 20`, range),
    // In alphabetical order, so this does not become a ranking.
    departments: await run(`SELECT d.id, d.name, count(DISTINCT k.id)::int AS count FROM public.departments d JOIN public.department_members m ON m.department_id = d.id JOIN public.kudos_recipients r ON r.profile_id = m.user_id JOIN public.kudos k ON k.id = r.kudos_id
      WHERE k.visibility = 'TEAM' AND ${inMonth('k.created_at')} GROUP BY d.id, d.name ORDER BY d.name`, range),
    kinds: await run(`SELECT k.kind, count(*)::int AS count FROM public.kudos k WHERE k.visibility = 'TEAM' AND ${inMonth('k.created_at')} GROUP BY k.kind ORDER BY k.kind`, range)
  }));
}
function readMonth(value) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) throw httpError(400, 'The month is not valid.');
  return value;
}

// ---------------------------------------------------------------------------
// Suggestions
// ---------------------------------------------------------------------------
const SUGGESTION_STATUS = ['NEW', 'DISCUSSING', 'PLANNED', 'DONE', 'DECLINED'];
export async function listSuggestions(user, { month, status } = {}) {
  const values = [user.id];
  const where = ['true'];
  if (month) { values.push(`${readMonth(month)}-01`); where.push(`s.month = $${values.length}`); }
  if (status) { values.push(readChoice(status, SUGGESTION_STATUS, 'The status')); where.push(`s.status = $${values.length}`); }
  return readAs(user, (run) => run(
    `SELECT s.id, s.body, s.audience, s.is_anonymous AS "isAnonymous", to_char(s.month, 'YYYY-MM') AS month, s.status, s.reply, ${person('a')} AS author, ${person('b')} AS "replyBy",
       (SELECT count(*)::int FROM public.suggestion_votes v WHERE v.suggestion_id = s.id) AS votes, EXISTS (SELECT 1 FROM public.suggestion_votes v WHERE v.suggestion_id = s.id AND v.profile_id = $1) AS "hasMyVote",
       COALESCE((SELECT json_agg(json_build_object('id', c.id, 'body', c.body, 'at', c.created_at, 'author', ${person('w')}) ORDER BY c.id) FROM public.suggestion_comments c LEFT JOIN public.profiles w ON w.id = c.author_id WHERE c.suggestion_id = s.id), '[]') AS comments
     FROM public.suggestions s LEFT JOIN public.profiles a ON a.id = s.author_id LEFT JOIN public.profiles b ON b.id = s.reply_by WHERE ${where.join(' AND ')} ORDER BY s.month DESC, s.id LIMIT 200`, values));
}

/** An anonymous suggestion is stored without the person, without the time, and nobody is told at the moment it is written. */
export async function addSuggestion(user, input) {
  const body = readText(input.body, 'The suggestion', { required: true, max: 3000 });
  if (body.length < 5) throw httpError(400, 'Please write a little more.');
  const audience = readChoice(input.audience, ['ALL', 'LEADERS'], 'Who can read it', 'ALL');
  const isAnonymous = input.isAnonymous === true;
  const month = `${(await workspaceToday()).slice(0, 7)}-01`;
  await transaction(async (client) => {
    const { rows: [suggestion] } = await client.query(
      `INSERT INTO public.suggestions (body, audience, is_anonymous, author_id, month, visible_from) VALUES ($1, $2, $3, $4, $5, now() + CASE WHEN $3 THEN interval '2 hours' + random() * interval '22 hours' ELSE interval '0' END) RETURNING id`,
      [body, audience, isAnonymous, isAnonymous ? null : user.id, month]);
    if (!isAnonymous) await notify(client, { to: await idsWithRole(client, ['FOUNDER', 'ADMIN']), from: user.id, kind: 'recognition', type: 'SUGGESTION', title: 'New suggestion', message: body, link: '/recognition?tab=suggestions', referenceId: suggestion.id });
  });
}
async function requireSuggestion(user, id) {
  const [found] = await readAs(user, (run) => run('SELECT id, author_id AS "authorId" FROM public.suggestions WHERE id = $1', [readId(id, 'The suggestion', { required: true })]));
  if (!found) throw httpError(404, 'This suggestion does not exist or you do not have access to it.');
  return found;
}
export async function voteForSuggestion(user, id, isFor) {
  await requireSuggestion(user, id);
  if (isFor) await query('INSERT INTO public.suggestion_votes (suggestion_id, profile_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, user.id]);
  else await query('DELETE FROM public.suggestion_votes WHERE suggestion_id = $1 AND profile_id = $2', [id, user.id]);
}
export async function commentOnSuggestion(user, id, body) {
  const suggestion = await requireSuggestion(user, id);
  const text = readText(body, 'The comment', { required: true, max: 2000 });
  await transaction(async (client) => {
    await client.query('INSERT INTO public.suggestion_comments (suggestion_id, author_id, body) VALUES ($1, $2, $3)', [id, user.id, text]);
    await notify(client, { to: [suggestion.authorId], from: user.id, kind: 'recognition', type: 'SUGGESTION_COMMENT', title: `${user.full_name} commented on your suggestion`, message: text, link: '/recognition?tab=suggestions', referenceId: id });
  });
}
export async function answerSuggestion(user, id, { status, reply }) {
  if (!isLeader(user)) throw httpError(403, 'Only the leadership decides about suggestions.');
  const suggestion = await requireSuggestion(user, id);
  const [next, text] = [readChoice(status, SUGGESTION_STATUS, 'The status'), readText(reply, 'The reply', { max: 2000 })];
  await transaction(async (client) => {
    await client.query('UPDATE public.suggestions SET status = $2, reply = $3, reply_by = $4 WHERE id = $1', [id, next, text, user.id]);
    await notify(client, { to: [suggestion.authorId], from: user.id, kind: 'recognition', type: 'SUGGESTION_ANSWER', title: 'There is an answer to your suggestion', message: text || `It is now: ${next.toLowerCase()}`, link: '/recognition?tab=suggestions', referenceId: id });
  });
}
export async function removeSuggestion(user, id) {
  const { authorId } = await requireSuggestion(user, id);
  if (authorId !== user.id && !isManager(user)) throw httpError(403, 'You can remove only your own suggestion.');
  await transaction(async (client) => {
    await client.query('DELETE FROM public.suggestions WHERE id = $1', [id]);
    if (authorId !== user.id) await record(client, user, 'suggestion.removed', 'suggestion', id);
  });
}
