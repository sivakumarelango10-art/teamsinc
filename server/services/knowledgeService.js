/** The knowledge base. Row security decides what a person can read (041); this file decides who may write. */
import { query, readAs, transaction, writeAs } from '../db.js';
import { readChoice, readDay, readId, readLimit, readList, readNumber, readText } from '../utils/fields.js';
import { httpError } from '../utils/httpError.js';
import { bestSections, compareTexts, findDuplicates, wordsOf } from '../utils/textSimilarity.js';
import { addDays } from '../utils/workdays.js';
import { readString, readStrings, writeJson, writeText } from './aiText.js';
import { workspaceToday } from './leaveService.js';
import { insertRequest, onDecision, resubmitRequestIn } from './requestService.js';
import { attachFiles, claimQueuedFiles, FILES_OF, historyOf, isManager, notify, person, record } from './workspaceService.js';

const ACCESS = ['WORKSPACE', 'DEPARTMENT', 'PROJECT', 'RESTRICTED'];
export const CATEGORIES = ['GUIDE', 'POLICY', 'PROCESS', 'REFERENCE', 'ONBOARDING', 'OTHER'];
const BOXES = ['all', 'favourites', 'recent', 'drafts', 'reviews', 'outdated', 'archived'];
const LINK = '/knowledge';
export const articleLink = (id) => `${LINK}?article=${id}`;
const NOT_FOUND = 'This article does not exist or you do not have access to it.';

// ---------------------------------------------------------------------------
// Spaces and folders
// ---------------------------------------------------------------------------
const SELECT_SPACES = `
  SELECT s.id, s.name, s.description, s.access, s.needs_approval AS "needsApproval", s.review_days AS "reviewDays", m.can_edit AS "canEdit", s.created_by = $1 AS "isMine",
     s.department_id AS "departmentId", d.name AS "departmentName", s.project_id AS "projectId", x.name AS "projectName",
     COALESCE((SELECT json_agg(json_build_object('id', f.id, 'name', f.name, 'parentId', f.parent_id) ORDER BY lower(f.name)) FROM public.kb_folders f WHERE f.space_id = s.id), '[]') AS folders,
     COALESCE((SELECT json_agg(json_build_object('profileId', sm.profile_id, 'canEdit', sm.can_edit)) FROM public.kb_space_members sm WHERE sm.space_id = s.id), '[]') AS members,
     (SELECT count(*)::int FROM public.kb_articles a WHERE a.space_id = s.id AND a.version > 0 AND NOT a.is_archived) AS articles
   FROM public.kb_spaces s JOIN public.get_my_spaces() m ON m.space_id = s.id LEFT JOIN public.departments d ON d.id = s.department_id LEFT JOIN public.projects x ON x.id = s.project_id
   ORDER BY s.name`;
export const listSpaces = (user) => readAs(user, (run) => run(SELECT_SPACES, [user.id]));

/** `read` runs with the rights of the person, in a transaction of the caller or in one of its own. */
const spaceRights = async (user, id, read = (run) => readAs(user, run)) => (await read((run) => run(SELECT_SPACES, [user.id]))).find((space) => space.id === id);
async function requireEditor(user, spaceId) {
  const space = await spaceRights(user, readId(spaceId, 'The space', { required: true }));
  if (!space) throw httpError(404, 'This space does not exist or you do not have access to it.');
  if (!space.canEdit) throw httpError(403, 'You can read this space, but not write in it.');
  return space;
}

/** Who may open a space for a department or project: the Founder, Admins, its manager or owner. */
async function requireSpaceMaker(client, user, { access, departmentId, projectId }) {
  if (isManager(user)) return;
  const owns = access === 'DEPARTMENT' ? await client.query('SELECT 1 FROM public.departments WHERE id = $1 AND manager_id = $2', [departmentId, user.id])
    : access === 'PROJECT' ? await client.query('SELECT 1 FROM public.projects WHERE id = $1 AND owner_id = $2', [projectId, user.id]) : { rows: [] };
  if (!owns.rows.length) throw httpError(403, 'The Founder and Admins create spaces. Managers can create one for their department, and owners one for their project.');
}

export const mayCreateSpace = async (user) => isManager(user) || (await query(
  'SELECT EXISTS (SELECT 1 FROM public.departments WHERE manager_id = $1) OR EXISTS (SELECT 1 FROM public.projects WHERE owner_id = $1) AS may', [user.id])).rows[0].may;

export async function saveSpace(user, id, input) {
  const current = id ? await requireEditor(user, id) : null;
  if (current && !(isManager(user) || current.isMine)) throw httpError(403, 'Only the Founder, Admins and the person who created the space can change it.');
  const access = readChoice(input.access, ACCESS, 'Who can read it');
  const values = {
    name: readText(input.name, 'The name', { required: true, max: 100 }), access,
    departmentId: access === 'DEPARTMENT' ? readId(input.departmentId, 'The department', { required: true }) : null,
    projectId: access === 'PROJECT' ? readId(input.projectId, 'The project', { required: true }) : null
  };
  if (values.name.length < 2) throw httpError(400, 'The name must have at least 2 characters.');
  const members = readList(input.members, 'The people', { max: 200 }).map(({ profileId, canEdit }) => ({ profileId: readId(profileId, 'The person', { required: true }), canEdit: Boolean(canEdit) }));
  return transaction(async (client) => {
    await requireSpaceMaker(client, user, values);
    const row = [values.name, readText(input.description, 'The description', { max: 500 }), access, values.departmentId, values.projectId, Boolean(input.needsApproval),
      readNumber(input.reviewDays, 'The days until an article is checked again', { min: 7, max: 1095, whole: true })];
    const { rows: [saved] } = current
      ? await client.query('UPDATE public.kb_spaces SET name = $1, description = $2, access = $3, department_id = $4, project_id = $5, needs_approval = $6, review_days = $7 WHERE id = $8 RETURNING id, created_by', [...row, id])
      : await client.query('INSERT INTO public.kb_spaces (name, description, access, department_id, project_id, needs_approval, review_days, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id, created_by', [...row, user.id]);
    await client.query('DELETE FROM public.kb_space_members WHERE space_id = $1', [saved.id]);
    // The person who created the space always keeps it.
    const all = new Map(members.map((member) => [member.profileId, member.canEdit]));
    if (saved.created_by) all.set(saved.created_by, true);
    await client.query('INSERT INTO public.kb_space_members (space_id, profile_id, can_edit) SELECT $1, p.id, w.edits FROM unnest($2::uuid[], $3::boolean[]) AS w(id, edits) JOIN public.profiles p ON p.id = w.id', [saved.id, [...all.keys()], [...all.values()]]);
    await record(client, user, current ? 'space.changed' : 'space.created', 'kb_space', saved.id, { name: values.name, access });
    return saved.id;
  });
}

export async function deleteSpace(user, id) {
  const space = await requireEditor(user, id);
  if (!(isManager(user) || space.isMine)) throw httpError(403, 'Only the Founder, Admins and the person who created the space can delete it.');
  await transaction(async (client) => {
    const { rows: [{ count }] } = await client.query('SELECT count(*)::int AS count FROM public.kb_articles WHERE space_id = $1', [id]);
    if (count) throw httpError(409, `This space still holds ${count} ${count === 1 ? 'article' : 'articles'}, drafts and archived ones included. Delete them first.`);
    await client.query('DELETE FROM public.kb_spaces WHERE id = $1', [id]);
    await record(client, user, 'space.deleted', 'kb_space', id, { name: space.name });
  });
}

export async function saveFolder(user, id, { spaceId, name, parentId }) {
  const space = await requireEditor(user, spaceId);
  const parent = readId(parentId, 'The folder above');
  if (parent && (parent === id || !space.folders.some((folder) => folder.id === parent))) throw httpError(400, 'Choose a folder of the same space.');
  // A folder inside itself would disappear from every list.
  for (let above = parent; above; above = space.folders.find((folder) => folder.id === above)?.parentId) if (above === id) throw httpError(400, 'A folder cannot be inside itself.');
  const title = readText(name, 'The name', { required: true, max: 100 });
  const { rows: [saved] } = id
    ? await query('UPDATE public.kb_folders SET name = $1, parent_id = $2 WHERE id = $3 AND space_id = $4 RETURNING id', [title, parent, readId(id, 'The folder'), spaceId])
    : await query('INSERT INTO public.kb_folders (name, parent_id, space_id) VALUES ($1, $2, $3) RETURNING id', [title, parent, spaceId]);
  if (!saved) throw httpError(404, 'This folder does not exist.');
  return saved.id;
}
/** Its articles stay in the space, without a folder. */
export async function deleteFolder(user, id) {
  const { rows: [folder] } = await query('SELECT space_id FROM public.kb_folders WHERE id = $1', [readId(id, 'The folder', { required: true })]);
  if (!folder) throw httpError(404, 'This folder does not exist.');
  await requireEditor(user, folder.space_id);
  await query('DELETE FROM public.kb_folders WHERE id = $1', [id]);
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------
const LISTED = `a.id, a.title, a.category, a.tags, a.version, a.is_archived AS "isArchived", a.published_at AS "publishedAt", a.space_id AS "spaceId", s.name AS "spaceName", a.folder_id AS "folderId", ${person('o')} AS owner,
  a.review_due_on::text AS "reviewDueOn", (a.review_due_on < CURRENT_DATE) IS TRUE AS "isOutdated", (fav.article_id IS NOT NULL) AS "isFavourite"`;
const LISTED_FROM = `FROM public.kb_articles a JOIN public.kb_spaces s ON s.id = a.space_id LEFT JOIN public.profiles o ON o.id = a.owner_id LEFT JOIN public.kb_favourites fav ON fav.article_id = a.id
  LEFT JOIN public.kb_views v ON v.article_id = a.id LEFT JOIN public.kb_drafts d ON d.article_id = a.id`;
const IN_BOX = {
  all: 'a.version > 0 AND NOT a.is_archived', favourites: 'fav.article_id IS NOT NULL AND NOT a.is_archived', recent: 'v.article_id IS NOT NULL AND a.version > 0 AND NOT a.is_archived',
  drafts: 'd.author_id = $1', reviews: "d.author_id <> $1 AND EXISTS (SELECT 1 FROM public.requests r WHERE r.id = d.request_id AND r.status = 'PENDING')",
  outdated: 'a.review_due_on < CURRENT_DATE AND NOT a.is_archived', archived: 'a.is_archived'
};
/** Every meaningful word, as the beginning of a word, one of them is enough. The rank puts the best match first. */
const toSearch = (text) => wordsOf(text).slice(0, 20).map((word) => `${word}:*`).join(' | ');

export async function listArticles(user, { box = 'all', space, folder, category, tag, search, limit = 100 } = {}) {
  readChoice(box, BOXES, 'The list');
  const words = readText(search, 'The search', { max: 300 });
  const values = [user.id];
  const where = [IN_BOX[box]];
  const add = (value, condition) => { if (value) { values.push(value); where.push(condition.replaceAll('?', `$${values.length}`)); } };
  add(readId(space, 'The space'), 'a.space_id = ?');
  add(readId(folder, 'The folder'), 'a.folder_id = ?');
  add(category && readChoice(category, CATEGORIES, 'The kind of article'), 'a.category = ?');
  add(readText(tag, 'The tag', { max: 40 }), 'lower(?) = ANY(a.tags)');
  let rank = '';
  let snippet = '';
  if (words) {
    values.push(toSearch(words) || null, `%${words.replace(/[\\%_]/g, '\\$&')}%`);
    const [asQuery, like] = [`to_tsquery('english', $${values.length - 1})`, `$${values.length}`];
    where.push(`(a.search @@ ${asQuery} OR a.title ILIKE ${like})`);
    rank = `(a.title ILIKE ${like}) DESC, ts_rank(a.search, ${asQuery}) DESC NULLS LAST, `;
    snippet = `, ts_headline('english', left(a.body, 20000), ${asQuery}, 'StartSel="", StopSel="", MaxWords=28, MinWords=12') AS snippet`;
  }
  const order = box === 'recent' ? 'v.viewed_at DESC' : box === 'drafts' ? 'd.updated_at DESC' : box === 'outdated' ? 'a.review_due_on' : 'a.published_at DESC NULLS LAST';
  return readAs(user, (run) => run(
    `SELECT ${LISTED}, CASE WHEN d.author_id = $1 THEN d.title END AS "draftTitle"${snippet} ${LISTED_FROM}
     WHERE ${where.join(' AND ')} ORDER BY ${rank}${order} LIMIT ${readLimit(limit, 100, 200)}`, values));
}

export async function getArticle(user, id, { countView = false } = {}) {
  const articleId = readId(id, 'The article', { required: true });
  const found = await readAs(user, async (run) => {
    const [article] = await run(
      `SELECT ${LISTED}, a.body, CASE WHEN a.summary_version = a.version THEN a.summary END AS summary, s.access, s.needs_approval AS "needsApproval", m.can_edit AS "canEdit", ${person('p')} AS "publishedBy", ${FILES_OF('article', 'a.id')} AS files
       ${LISTED_FROM} LEFT JOIN public.get_my_spaces() m ON m.space_id = a.space_id LEFT JOIN public.profiles p ON p.id = a.published_by WHERE a.id = $1`, [articleId]);
    if (!article) return null;
    const [draft] = await run(
      `SELECT d.title, d.body, d.tags, d.category, d.folder_id AS "folderId", d.note, d.base_version AS "baseVersion", d.updated_at AS "updatedAt", d.author_id = $2 AS "isMine", ${person('p')} AS author, d.request_id AS "requestId",
         (SELECT r.status FROM public.requests r WHERE r.id = d.request_id) AS "requestStatus"
       FROM public.kb_drafts d JOIN public.profiles p ON p.id = d.author_id WHERE d.article_id = $1`, [articleId, user.id]);
    const versions = await run(`SELECT v.version, v.title, v.note, v.created_at AS "at", ${person('p')} AS author FROM public.kb_versions v LEFT JOIN public.profiles p ON p.id = v.author_id WHERE v.article_id = $1 ORDER BY v.version DESC`, [articleId]);
    const comments = await run(`SELECT c.id, c.body, c.created_at AS "at", ${person('p')} AS author FROM public.kb_comments c LEFT JOIN public.profiles p ON p.id = c.author_id WHERE c.article_id = $1 ORDER BY c.created_at`, [articleId]);
    return { ...article, draft: draft || null, versions, comments };
  });
  if (!found) throw httpError(404, NOT_FOUND);
  if (countView && found.version) await query('INSERT INTO public.kb_views (profile_id, article_id) VALUES ($1, $2) ON CONFLICT (profile_id, article_id) DO UPDATE SET viewed_at = now()', [user.id, articleId]);
  // Whether somebody else is writing, without what they write.
  const { rows: [other] } = found.draft || !found.canEdit ? { rows: [] } : await query('SELECT p.full_name FROM public.kb_drafts d JOIN public.profiles p ON p.id = d.author_id WHERE d.article_id = $1', [articleId]);
  return { ...found, editedBy: other?.full_name || null, history: await historyOf('article', articleId) };
}

export async function getVersion(user, id, version) {
  const [found] = await readAs(user, (run) => run('SELECT version, title, body, tags, note FROM public.kb_versions WHERE article_id = $1 AND version = $2',
    [readId(id, 'The article', { required: true }), readNumber(version, 'The version', { min: 1, whole: true, required: true })]));
  if (!found) throw httpError(404, 'This version does not exist or you do not have access to it.');
  return found;
}

/**
 * Published articles that fit a question, with the parts that fit best. Used by the Copilot, so row security applies.
 * `related` are other words for the same thing, so an article is found that says it differently.
 */
export async function searchKnowledge(user, question, { limit = 4, related = '', run: givenRun } = {}) {
  const wanted = toSearch(`${question} ${related}`);
  if (!wanted) return [];
  const read = (run) => run(
    `SELECT a.id, a.title, a.category, a.body, a.version, a.published_at AS "publishedAt", s.name AS space, (a.review_due_on < CURRENT_DATE) IS TRUE AS "isOutdated", a.review_due_on::text AS "reviewDueOn",
       ts_rank(a.search, to_tsquery('english', $1)) AS rank
     FROM public.kb_articles a JOIN public.kb_spaces s ON s.id = a.space_id WHERE a.version > 0 AND NOT a.is_archived AND a.search @@ to_tsquery('english', $1) ORDER BY rank DESC LIMIT $2`, [wanted, limit]);
  const rows = await (givenRun ? read(givenRun) : readAs(user, read));
  return rows.map(({ body, rank: _, ...article }) => ({ ...article, link: articleLink(article.id), parts: bestSections(body, `${question} ${related}`).map(({ heading, text }) => ({ heading, text: text.trim() })) }));
}

/** Articles about the same subject, and whether one is a duplicate. */
export async function findSimilar(user, { id, title, body }) {
  const text = { title: readText(title, 'The title', { max: 200 }), body: typeof body === 'string' ? body.slice(0, 200_000) : '' };
  const counts = new Map();
  for (const word of wordsOf(text.body.slice(0, 20_000))) counts.set(word, (counts.get(word) || 0) + 1);
  const frequent = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([word]) => word);
  const search = toSearch(`${text.title} ${frequent.join(' ')}`);
  if (!search) return [];
  const rows = await readAs(user, (run) => run(
    `SELECT a.id, a.title, a.body, s.name AS "spaceName" FROM public.kb_articles a JOIN public.kb_spaces s ON s.id = a.space_id
     WHERE a.version > 0 AND NOT a.is_archived AND a.id IS DISTINCT FROM $2::uuid AND a.search @@ to_tsquery('english', $1) ORDER BY ts_rank(a.search, to_tsquery('english', $1)) DESC LIMIT 25`, [search, readId(id, 'The article')]));
  return rows.map(({ body: other, ...article }) => ({ ...article, ...compareTexts(text, { title: article.title, body: other }) }))
    .filter(({ similarity, isDuplicate }) => isDuplicate || similarity >= 0.12).sort((a, b) => b.isDuplicate - a.isDuplicate || b.similarity - a.similarity).slice(0, 5);
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------
const readTags = (value) => [...new Set(readList(value, 'The tags', { max: 15 }).map((tag) => readText(tag, 'A tag', { max: 40 }).toLowerCase()).filter(Boolean))];
function readContent(input, space) {
  const title = readText(input.title, 'The title', { required: true, max: 200 });
  if (title.length < 2) throw httpError(400, 'The title must have at least 2 characters.');
  const folderId = readId(input.folderId, 'The folder');
  if (folderId && !space.folders.some((folder) => folder.id === folderId)) throw httpError(400, 'This folder belongs to another space.');
  if (typeof input.body === 'string' && input.body.length > 200_000) throw httpError(400, 'The article must not exceed 200,000 characters.');
  return { title, body: typeof input.body === 'string' ? input.body : '', tags: readTags(input.tags), category: readChoice(input.category, CATEGORIES, 'The kind of article', 'GUIDE'), folderId, note: readText(input.note, 'The note about the change', { max: 500 }) };
}

export async function createArticle(user, input) {
  const space = await requireEditor(user, input.spaceId);
  const content = readContent(input, space);
  const id = await transaction(async (client) => {
    const { rows: [article] } = await client.query('INSERT INTO public.kb_articles (space_id, folder_id, owner_id, category, title) VALUES ($1, $2, $3, $4, $5) RETURNING id', [space.id, content.folderId, user.id, content.category, content.title]);
    await client.query('INSERT INTO public.kb_drafts (article_id, author_id, title, body, tags, category, folder_id, note, base_version) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0)',
      [article.id, user.id, content.title, content.body, content.tags, content.category, content.folderId, content.note]);
    await record(client, user, 'article.created', 'article', article.id);
    return article.id;
  });
  return getArticle(user, id);
}

/** Locks the article and checks that the person may write in its space. */
async function lockArticle(client, user, id) {
  const { rows: [article] } = await client.query('SELECT * FROM public.kb_articles WHERE id = $1 FOR UPDATE', [readId(id, 'The article', { required: true })]);
  const space = article && await spaceRights(user, article.space_id, (run) => writeAs(client, user, run));
  if (!space || (!article.version && article.owner_id !== user.id)) throw httpError(404, NOT_FOUND);
  if (!space.canEdit) throw httpError(403, 'You can read this article, but not change it.');
  const { rows: [draft] } = await client.query(
    'SELECT d.*, r.status AS "requestStatus", p.full_name AS author FROM public.kb_drafts d JOIN public.profiles p ON p.id = d.author_id LEFT JOIN public.requests r ON r.id = d.request_id WHERE d.article_id = $1 FOR UPDATE OF d', [id]);
  return { article, space, draft };
}
const requireOwnDraft = (user, draft) => {
  if (draft && draft.author_id !== user.id) throw httpError(409, `${draft.author} is changing this article at the moment.`);
  if (draft?.requestStatus === 'PENDING') throw httpError(409, 'This draft waits for approval. Cancel the request to change it.');
};

/** Saves the unpublished text. `savedAt` is what the page knew last: a second tab must not overwrite newer work. */
export async function saveDraft(user, id, input) {
  await transaction(async (client) => {
    const { article, space, draft } = await lockArticle(client, user, id);
    requireOwnDraft(user, draft);
    if (draft && input.savedAt && new Date(input.savedAt).getTime() !== draft.updated_at.getTime()) throw httpError(409, 'This draft was changed in another window. Reload the page before you go on.');
    const { title, body, tags, category, folderId, note } = readContent(input, space);
    await client.query(
      `INSERT INTO public.kb_drafts (article_id, author_id, title, body, tags, category, folder_id, note, base_version) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (article_id) DO UPDATE SET title = $3, body = $4, tags = $5, category = $6, folder_id = $7, note = $8, updated_at = date_trunc('milliseconds', clock_timestamp())`,
      [id, user.id, title, body, tags, category, folderId, note, article.version]);
    if (!article.version) await client.query('UPDATE public.kb_articles SET title = $2, category = $3 WHERE id = $1', [id, title, category]);
  });
  return getArticle(user, id);
}

/** Throws the draft away. An article that was never published goes with it. */
export const discardDraft = (user, id) => transaction(async (client) => {
  const { article, draft } = await lockArticle(client, user, id);
  if (!draft) throw httpError(404, 'There is no draft.');
  requireOwnDraft(user, draft);
  if (article.version) await client.query('DELETE FROM public.kb_drafts WHERE article_id = $1', [id]);
  else { await client.query('DELETE FROM public.kb_articles WHERE id = $1', [id]); await claimQueuedFiles(client, user); }
  return { isDeleted: !article.version };
});

/** Makes the draft the text that readers see, as a new version. */
async function publishDraft(client, id, publisher) {
  const { rows: [draft] } = await client.query('SELECT d.*, a.version, a.space_id, s.review_days FROM public.kb_drafts d JOIN public.kb_articles a ON a.id = d.article_id JOIN public.kb_spaces s ON s.id = a.space_id WHERE d.article_id = $1 FOR UPDATE OF d, a', [id]);
  if (!draft) throw httpError(409, 'The draft no longer exists.');
  if (draft.version !== draft.base_version) throw httpError(409, 'Another version was published in the meantime. The author has to start from that one.');
  const version = draft.version + 1;
  const reviewOn = draft.review_days ? addDays(await workspaceToday(client), draft.review_days) : null;
  await client.query(
    `UPDATE public.kb_articles SET title = $2, body = $3, tags = $4, category = $5, folder_id = $6, version = $7, published_at = now(), published_by = $8, is_archived = false, review_due_on = $9, review_reminded_at = NULL WHERE id = $1`,
    [id, draft.title, draft.body, draft.tags, draft.category, draft.folder_id, version, draft.author_id, reviewOn]);
  await client.query('INSERT INTO public.kb_versions (article_id, version, title, body, tags, note, author_id) VALUES ($1, $2, $3, $4, $5, $6, $7)', [id, version, draft.title, draft.body, draft.tags, draft.note, draft.author_id]);
  await client.query('DELETE FROM public.kb_drafts WHERE article_id = $1', [id]);
  await record(client, publisher, 'article.published', 'article', id, { version, note: draft.note });
  if (version > 1) {
    const { rows } = await client.query('SELECT profile_id FROM public.kb_favourites WHERE article_id = $1', [id]);
    await notify(client, { to: rows.map(({ profile_id: to }) => to), from: draft.author_id, kind: 'knowledge', type: 'ARTICLE_UPDATED', title: 'An article you follow has changed', message: `"${draft.title}" has a new version.${draft.note ? ` ${draft.note}` : ''}`, link: articleLink(id), referenceId: id });
  }
  return version;
}

/** Publishes at once, or asks for approval when the space wants that. */
export async function publishArticle(user, id) {
  const outcome = await transaction(async (client) => {
    const { space, draft } = await lockArticle(client, user, id);
    if (!draft) throw httpError(409, 'There is nothing new to publish.');
    requireOwnDraft(user, draft);
    if (!draft.body.trim()) throw httpError(400, 'The article is empty.');
    if (!space.needsApproval || user.role === 'FOUNDER') { await publishDraft(client, id, user); return 'PUBLISHED'; }
    if (draft.requestStatus === 'CHANGES_REQUESTED') { await resubmitRequestIn(client, user, draft.request_id, { description: draft.note }); return 'IN_REVIEW'; }
    const { rows: [{ created_by: creator }] } = await client.query('SELECT created_by FROM public.kb_spaces WHERE id = $1', [space.id]);
    // A restricted space must not show its subjects to Admins who are not in it.
    const stages = { WORKSPACE: undefined, DEPARTMENT: [{ approver: 'MANAGER' }], PROJECT: [{ approver: 'PROJECT_OWNER' }], RESTRICTED: [creator && creator !== user.id ? { approver: 'PERSON', personId: creator } : { approver: 'FOUNDER' }] }[space.access];
    const request = await insertRequest(client, user, {
      kind: 'DOCUMENT', subjectId: id, stages, projectId: space.projectId, departmentId: space.departmentId,
      title: space.access === 'RESTRICTED' ? 'Publish an article in a restricted space' : `Publish "${draft.title}"`, description: space.access === 'RESTRICTED' ? '' : draft.note
    });
    await client.query('UPDATE public.kb_drafts SET request_id = $2 WHERE article_id = $1', [id, request.id]);
    return 'IN_REVIEW';
  });
  return { outcome, article: await getArticle(user, id) };
}

onDecision('DOCUMENT', async (client, { request, outcome, user }) => {
  if (outcome === 'APPROVED') await publishDraft(client, request.subject_id, user);
  else if (outcome === 'REJECTED' || outcome === 'CANCELLED') await client.query('UPDATE public.kb_drafts SET request_id = NULL WHERE article_id = $1', [request.subject_id]);
});

/** Brings an old version back as a draft. Readers see it only after publishing. */
export async function restoreVersion(user, id, version) {
  const old = await getVersion(user, id, version);
  await transaction(async (client) => {
    const { article, draft } = await lockArticle(client, user, id);
    if (draft) throw httpError(409, 'There is already a draft of this article. Publish or discard it first.');
    await client.query('INSERT INTO public.kb_drafts (article_id, author_id, title, body, tags, category, folder_id, note, base_version) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
      [id, user.id, old.title, old.body, old.tags, article.category, article.folder_id, `Text of version ${version}`, article.version]);
  });
  return getArticle(user, id);
}

export async function archiveArticle(user, id, isArchived) {
  await transaction(async (client) => {
    const { article } = await lockArticle(client, user, id);
    if (!article.version) throw httpError(409, 'This article was never published. Discard the draft instead.');
    await client.query('UPDATE public.kb_articles SET is_archived = $2 WHERE id = $1', [id, Boolean(isArchived)]);
    await record(client, user, isArchived ? 'article.archived' : 'article.restored', 'article', id);
  });
  return getArticle(user, id);
}

export const deleteArticle = (user, id) => transaction(async (client) => {
  const { article } = await lockArticle(client, user, id);
  if (!isManager(user) && article.owner_id !== user.id) throw httpError(403, 'Only the owner, the Founder and Admins can delete an article.');
  const { rows: open } = await client.query("SELECT 1 FROM public.requests r JOIN public.kb_drafts d ON d.request_id = r.id WHERE d.article_id = $1 AND r.status IN ('PENDING', 'CHANGES_REQUESTED')", [id]);
  if (open.length) throw httpError(409, 'A draft of this article waits for approval. Cancel that request first.');
  await client.query('DELETE FROM public.kb_articles WHERE id = $1', [id]);
  await record(client, user, 'article.deleted', 'article', id, { title: article.title });
  await claimQueuedFiles(client, user);
});

/** The owner or an editor checked the text and it is still right. */
export async function confirmArticle(user, id, { reviewOn } = {}) {
  await transaction(async (client) => {
    const { article, space } = await lockArticle(client, user, id);
    if (!article.version) throw httpError(409, 'This article was never published.');
    const next = readDay(reviewOn, 'The next check') || addDays(await workspaceToday(client), space.reviewDays || 180);
    await client.query('UPDATE public.kb_articles SET review_due_on = $2, review_reminded_at = NULL WHERE id = $1', [id, next]);
    await record(client, user, 'article.confirmed', 'article', id, { next });
  });
  return getArticle(user, id);
}

export async function addArticleFiles(user, id, files) {
  await transaction(async (client) => {
    await lockArticle(client, user, id);
    await attachFiles(client, user, 'article', id, files);
  });
  return (await getArticle(user, id)).files;
}
export const removeArticleFile = (user, id, fileId) => transaction(async (client) => {
  await lockArticle(client, user, id);
  const { rowCount } = await client.query("DELETE FROM public.workspace_files WHERE id = $1 AND entity_type = 'article' AND entity_id = $2", [readId(fileId, 'The file', { required: true }), id]);
  if (!rowCount) throw httpError(404, 'This file does not exist.');
  await claimQueuedFiles(client, user);
});

// ---------------------------------------------------------------------------
// Readers
// ---------------------------------------------------------------------------
async function requireReadable(user, id) {
  const [article] = await readAs(user, (run) => run('SELECT id, title, owner_id, version FROM public.kb_articles WHERE id = $1', [readId(id, 'The article', { required: true })]));
  if (!article) throw httpError(404, NOT_FOUND);
  return article;
}
export async function setFavourite(user, id, isFavourite) {
  await requireReadable(user, id);
  await query(isFavourite ? 'INSERT INTO public.kb_favourites (profile_id, article_id) VALUES ($1, $2) ON CONFLICT DO NOTHING' : 'DELETE FROM public.kb_favourites WHERE profile_id = $1 AND article_id = $2', [user.id, id]);
}
export async function commentOnArticle(user, id, body) {
  const article = await requireReadable(user, id);
  const text = readText(body, 'The comment', { required: true });
  await transaction(async (client) => {
    await client.query('INSERT INTO public.kb_comments (article_id, author_id, body) VALUES ($1, $2, $3)', [id, user.id, text]);
    await notify(client, { to: article.owner_id, from: user.id, kind: 'knowledge', type: 'ARTICLE_COMMENT', title: 'New comment on your article', message: `${user.full_name} on "${article.title}": ${text}`, link: articleLink(id), referenceId: id });
  });
  return getArticle(user, id);
}
export async function deleteComment(user, id, commentId) {
  const { canEdit } = await getArticle(user, id);
  const { rowCount } = await query('DELETE FROM public.kb_comments WHERE id = $1 AND article_id = $2 AND (author_id = $3 OR $4)', [readId(commentId, 'The comment', { required: true }), id, user.id, Boolean(canEdit)]);
  if (!rowCount) throw httpError(404, 'This comment does not exist or is not yours.');
  return getArticle(user, id);
}

// ---------------------------------------------------------------------------
// Help from the AI: proposals only
// ---------------------------------------------------------------------------
const ASSIST = {
  summary: { task: 'Write a summary of this article in 3 to 5 short bullet points. Then, only if it applies, one line starting with "Missing:" that names what a reader would still have to ask.' },
  details: {
    task: 'Suggest up to 3 clear titles (at most 80 characters) and up to 6 short tags in small letters for this article. JSON: {"titles": [string], "tags": [string]}.',
    read: (value) => ({ titles: readStrings(value.titles, { max: 3, length: 120 }), tags: readStrings(value.tags, { max: 6, length: 40 }).map((tag) => tag.toLowerCase()) })
  }
};
export async function assist(user, { task, articleId, title, body }) {
  const wanted = ASSIST[readChoice(task, Object.keys(ASSIST), 'What the AI should do')];
  const article = articleId ? await getArticle(user, articleId) : { title: readString(title, 200), body: readString(body, 200_000) };
  if (!article.body.trim()) throw httpError(400, 'Write something first.');
  const material = `# ${article.title}\n\n${article.body.slice(0, 40_000)}`;
  return wanted.read ? writeJson(user, { ...wanted, material }) : writeText(user, { ...wanted, material });
}

/** Writes the summary of the published text and keeps it with the article. A summary of this version is not written twice. */
export async function summarizeArticle(user, id, { again = false } = {}) {
  const article = await getArticle(user, id);
  if (!article.canEdit || !article.version) throw httpError(403, 'Only people who can change this article can have a summary written.');
  if (article.summary !== null && !again) return article;
  const { text } = await assist(user, { task: 'summary', title: article.title, body: article.body });
  // Somebody may have published a newer text in the meantime; then this summary does not belong to it.
  await query('UPDATE public.kb_articles SET summary = $2, summary_version = version WHERE id = $1 AND version = $3', [article.id, readString(text, 4000), article.version]);
  return getArticle(user, id);
}

export async function removeSummary(user, id) {
  const article = await getArticle(user, id);
  if (!article.canEdit) throw httpError(403, 'Only people who can change this article can remove its summary.');
  await query("UPDATE public.kb_articles SET summary = '', summary_version = version WHERE id = $1", [article.id]);
  return getArticle(user, id);
}

// ---------------------------------------------------------------------------
// How the knowledge base is used
// ---------------------------------------------------------------------------
/** Counts a finished search, without the person. Whether it found something is looked up here. */
export async function recordSearch(user, input) {
  const words = readText(input.words, 'The search', { max: 300 }).toLowerCase().replace(/\s+/g, ' ').slice(0, 100).trim();
  if (words.length < 3) return;
  const found = await listArticles(user, { search: words, limit: 1 });
  await query(
    `INSERT INTO public.kb_searches AS s (day, words, without_result) VALUES (CURRENT_DATE, $1, $2)
     ON CONFLICT (day, words) DO UPDATE SET times = s.times + 1, without_result = s.without_result + EXCLUDED.without_result`, [words, found.length ? 0 : 1]);
}

const INSIGHT_DAYS = 90;
/** Figures about the articles this person can read. Readers are counted, never named. Searches are for the Founder and Admins. */
export async function getInsights(user) {
  const { articles, searches } = await readAs(user, async (run) => ({
    articles: await run(`SELECT a.id, a.title, a.body, s.name AS "spaceName", a.published_at AS "publishedAt", (a.review_due_on < CURRENT_DATE) IS TRUE AS "isOutdated", a.owner_id IS NULL AS "hasNoOwner"
      FROM public.kb_articles a JOIN public.kb_spaces s ON s.id = a.space_id WHERE a.version > 0 AND NOT a.is_archived ORDER BY a.published_at DESC LIMIT 250`),
    searches: isManager(user) ? await run(`SELECT words, sum(times)::int AS times, sum(without_result)::int AS "withoutResult" FROM public.kb_searches WHERE day > CURRENT_DATE - ${INSIGHT_DAYS} GROUP BY words ORDER BY 2 DESC, 1 LIMIT 500`) : null
  }));
  const { rows } = await query(`SELECT v.article_id AS id, count(*)::int AS readers FROM public.kb_views v JOIN public.kb_articles a ON a.id = v.article_id
    WHERE v.article_id = ANY($1::uuid[]) AND v.profile_id IS DISTINCT FROM a.owner_id AND v.viewed_at > now() - interval '${INSIGHT_DAYS} days' GROUP BY 1`, [articles.map(({ id }) => id)]);
  const readers = new Map(rows.map((row) => [row.id, row.readers]));
  const listed = articles.map(({ body: _, ...article }) => ({ ...article, readers: readers.get(article.id) || 0 }));
  const monthAgo = Date.now() - 30 * 86_400_000;
  return {
    days: INSIGHT_DAYS, total: listed.length, outdated: listed.filter(({ isOutdated }) => isOutdated).length, withoutOwner: listed.filter(({ hasNoOwner }) => hasNoOwner).slice(0, 10),
    mostRead: listed.filter((article) => article.readers).sort((a, b) => b.readers - a.readers).slice(0, 10),
    unread: listed.filter((article) => !article.readers && new Date(article.publishedAt) < monthAgo).slice(0, 10),
    duplicates: findDuplicates(articles).slice(0, 10).map(({ similarity, articles: pair }) => ({ similarity, articles: pair.map(({ id, title, spaceName }) => ({ id, title, spaceName })) })),
    searches: searches && { frequent: searches.slice(0, 10), withoutResult: searches.filter(({ withoutResult }) => withoutResult).sort((a, b) => b.withoutResult - a.withoutResult).slice(0, 10) }
  };
}

/** Asks the owner once when an article should be checked again. Runs in the background. */
export async function remindOfOldArticles(client) {
  const { rows } = await client.query(
    `UPDATE public.kb_articles SET review_reminded_at = now() WHERE id IN (SELECT id FROM public.kb_articles WHERE review_due_on < CURRENT_DATE AND NOT is_archived AND review_reminded_at IS NULL LIMIT 100) RETURNING id, title, owner_id`);
  for (const article of rows) {
    await notify(client, { to: article.owner_id, kind: 'knowledge', type: 'ARTICLE_OUTDATED', title: 'Please check an article', message: `"${article.title}" should be checked again. Confirm that it is still right or change it.`, link: articleLink(article.id), referenceId: article.id });
  }
  return rows.length;
}
