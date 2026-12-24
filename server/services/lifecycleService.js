/** Joining and leaving. An account is created and closed only by the Founder or an Admin; who sees which record is decided in the database (050). */
import { query, readAs, transaction, writeAs } from '../db.js';
import { ASSET_KINDS, ASSET_STATES, DOERS, dueDay, fillWelcome, ITEM_KINDS, JOURNEY_KINDS, missingInProfile, PERSONAL_KINDS, progressOf } from '../../src/utils/lifecycle.js';
import { readChoice, readDay, readId, readList, readNumber, readText } from '../utils/fields.js';
import { httpError } from '../utils/httpError.js';
import { endAccess, handOver, openAccess, openPoints, openWork } from './handoverService.js';
import { cancelRequestIn, insertRequest, onDecision } from './requestService.js';
import { attachFiles, claimQueuedFiles, FILES_OF, historyOf, idsWithRole, isManager, managesPerson, notify, person, record } from './workspaceService.js';

const ROLES = ['MEMBER', 'FOUNDING_ADVISOR', 'ADMIN', 'FOUNDER'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const journeyLink = (id) => `/lifecycle?journey=${id}`;
const NOT_FOUND = 'This does not exist or you do not have access to it.';
const requireManager = (user, message = 'Only the Founder and Admins can do this.') => { if (!isManager(user)) throw httpError(403, message); };

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------
export async function listTemplates(user) {
  requireManager(user);
  return readAs(user, (run) => run(
    `SELECT t.id, t.kind, t.name, t.welcome, t.items, t.updated_at AS "updatedAt", CASE WHEN d.id IS NULL THEN NULL ELSE json_build_object('id', d.id, 'name', d.name) END AS department
     FROM public.journey_templates t LEFT JOIN public.departments d ON d.id = t.department_id ORDER BY t.kind DESC, (d.id IS NOT NULL), d.name`));
}

async function readItems(user, kind, list) {
  const items = readList(list, 'The steps', { max: 60 }).map((item, index) => {
    const name = `Step ${index + 1}`;
    const read = {
      kind: readChoice(item?.kind, ITEM_KINDS, `${name}: the kind`, 'STEP'), title: readText(item?.title, `${name}: the title`, { required: true, max: 200 }), detail: readText(item?.detail, `${name}: the details`, { max: 2000 }),
      doer: readChoice(item?.doer, DOERS, `${name}: who does it`), days: readNumber(item?.days, `${name}: the days`, { min: 0, max: 180, whole: true, fallback: 0 })
    };
    if (read.title.length < 2) throw httpError(400, `${name}: the title must have at least 2 characters.`);
    if (kind === 'OFFBOARDING' && read.kind !== 'STEP') throw httpError(400, `${name}: when somebody leaves, every step is ticked by hand.`);
    if (kind === 'OFFBOARDING' && read.doer === 'MENTOR') throw httpError(400, `${name}: a mentor belongs to joining.`);
    if (PERSONAL_KINDS.includes(read.kind) && read.doer !== 'PERSON') throw httpError(400, `${name}: only the new member can do this.`);
    return read.kind === 'ARTICLE' ? { ...read, articleId: readId(item.articleId, `${name}: the article`, { required: true }) } : read;
  });
  const wanted = [...new Set(items.map(({ articleId }) => articleId).filter(Boolean))];
  const found = wanted.length ? await readAs(user, (run) => run('SELECT id FROM public.kb_articles WHERE id = ANY($1) AND version > 0 AND NOT is_archived', [wanted])) : [];
  if (found.length < wanted.length) throw httpError(400, 'One of the articles is not published or does not exist any more.');
  return items;
}

export async function saveTemplate(user, id, input) {
  requireManager(user);
  const [current] = id ? await readAs(user, (run) => run('SELECT * FROM public.journey_templates WHERE id = $1', [readId(id, 'The checklist')])) : [];
  if (id && !current) throw httpError(404, 'This checklist does not exist.');
  const kind = current?.kind || readChoice(input.kind, JOURNEY_KINDS, 'The kind of checklist');
  const departmentId = current ? current.department_id : readId(input.departmentId, 'The department', { required: true });
  const values = [readText(input.name, 'The name', { required: true, max: 120 }), kind === 'ONBOARDING' ? readText(input.welcome, 'The welcome message') : '', JSON.stringify(await readItems(user, kind, input.items)), user.id];
  if (values[0].length < 2) throw httpError(400, 'The name must have at least 2 characters.');
  await transaction(async (client) => {
    if (departmentId && !(await client.query('SELECT 1 FROM public.departments WHERE id = $1', [departmentId])).rows.length) throw httpError(404, 'This department does not exist.');
    const { rows: [saved] } = current
      ? await client.query('UPDATE public.journey_templates SET name = $1, welcome = $2, items = $3, updated_by = $4, updated_at = now() WHERE id = $5 RETURNING id', [...values, id])
      : await client.query('INSERT INTO public.journey_templates (name, welcome, items, updated_by, kind, department_id) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING RETURNING id', [...values, kind, departmentId]);
    if (!saved) throw httpError(409, 'This department already has a checklist of this kind. Change that one.');
    await record(client, user, 'journey_template.saved', 'journey_template', saved.id, { name: values[0] });
  });
  return listTemplates(user);
}

/** The lists of everybody stay, so that nobody starts without one. */
export async function deleteTemplate(user, id) {
  requireManager(user);
  await transaction(async (client) => {
    const { rows: [gone] } = await client.query('DELETE FROM public.journey_templates WHERE id = $1 AND department_id IS NOT NULL RETURNING id, name', [readId(id, 'The checklist', { required: true })]);
    if (!gone) throw httpError(409, 'Only the checklist of a department can be deleted.');
    await record(client, user, 'journey_template.deleted', 'journey_template', gone.id, { name: gone.name });
  });
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------
// Three kinds finish by themselves: the task is completed, the article was opened, the profile is filled in.
const HAS = { hasPicture: 'p.avatar_url IS NOT NULL', hasPhone: "COALESCE(pd.phone, '') <> ''", hasBio: "COALESCE(pd.bio, '') <> ''" };
const STATE = `CASE WHEN i.state <> 'OPEN' THEN i.state WHEN t.status = 'COMPLETED' OR (i.kind = 'ARTICLE' AND v.article_id IS NOT NULL) OR (i.kind = 'PROFILE' AND ${Object.values(HAS).join(' AND ')}) THEN 'DONE' ELSE 'OPEN' END`;
const ITEMS_FROM = `FROM public.journey_items i JOIN public.journeys j ON j.id = i.journey_id LEFT JOIN public.profiles p ON p.id = j.profile_id LEFT JOIN public.profile_details pd ON pd.profile_id = p.id
  LEFT JOIN public.tasks t ON t.id = i.task_id LEFT JOIN public.kb_views v ON v.article_id = i.article_id AND v.profile_id = j.profile_id`;
const SELECT_JOURNEYS = `SELECT j.id, j.kind, j.status, j.full_name AS "fullName", j.email, j.role, j.day::text, j.welcome, j.access_ended_at AS "accessEndedAt", j.completed_at AS "completedAt", j.report, j.request_id AS "requestId", j.created_at AS "createdAt",
    ${person('p')} AS person, ${person('m')} AS mentor, ${person('r')} AS "requestedBy", ${person('c')} AS "completedBy", ${person('dm')} AS manager,
    CASE WHEN d.id IS NULL THEN NULL ELSE json_build_object('id', d.id, 'name', d.name) END AS department
  FROM public.journeys j LEFT JOIN public.profiles p ON p.id = j.profile_id LEFT JOIN public.profiles m ON m.id = j.mentor_id LEFT JOIN public.profiles r ON r.id = j.requested_by
  LEFT JOIN public.profiles c ON c.id = j.completed_by LEFT JOIN public.departments d ON d.id = j.department_id LEFT JOIN public.profiles dm ON dm.id = d.manager_id`;

export async function listJourneys(user, { kind } = {}) {
  const wanted = kind ? readChoice(kind, JOURNEY_KINDS, 'The kind') : null;
  const rows = await readAs(user, (run) => run(`${SELECT_JOURNEYS} WHERE ($1::text IS NULL OR j.kind = $1) ORDER BY array_position(ARRAY['REQUESTED', 'ACTIVE'], j.status) NULLS LAST, j.day DESC LIMIT 300`, [wanted]));
  // The visible ids are known now. The states read tasks and views of the person, which others cannot see themselves.
  const { rows: counts } = await query(`SELECT i.journey_id AS id, json_agg(json_build_object('state', ${STATE})) AS items ${ITEMS_FROM} WHERE i.journey_id = ANY($1) GROUP BY i.journey_id`, [rows.map(({ id }) => id)]);
  const items = new Map(counts.map((row) => [row.id, row.items]));
  return rows.map((row) => ({ ...row, report: undefined, progress: progressOf(items.get(row.id) || []) }));
}

/** What the page may offer this person. */
export async function getChoices(user) {
  const { rows: departments } = await query('SELECT d.id, d.name, d.manager_id = $1 AS "isMine" FROM public.departments d ORDER BY d.name', [user.id]);
  const mine = departments.filter(({ isMine }) => isMine);
  if (isManager(user)) return { canManage: true, canPropose: true, departments };
  const { rows: people } = await query('SELECT DISTINCT user_id AS id FROM public.department_members WHERE department_id = ANY($1)', [mine.map(({ id }) => id)]);
  return { canManage: false, canPropose: mine.length > 0, departments: mine, myPeople: people.map(({ id }) => id) };
}

export async function getJourney(user, id) {
  const [journey] = await readAs(user, (run) => run(`${SELECT_JOURNEYS} WHERE j.id = $1`, [readId(id, 'The id', { required: true })]));
  if (!journey) throw httpError(404, NOT_FOUND);
  const canManage = isManager(user);
  const isPerson = journey.person?.id === user.id;
  const isActive = journey.status === 'ACTIVE';
  const doesFor = { PERSON: isPerson, MENTOR: journey.mentor?.id === user.id, MANAGER: journey.manager?.id === user.id && !isPerson, ADMIN: false };
  const { rows } = await query(
    `SELECT i.id, i.kind, i.title, i.detail, i.doer, i.due_on::text AS "dueOn", i.task_id AS "taskId", i.article_id AS "articleId", i.note, i.done_at AS "doneAt", ${person('b')} AS "doneBy", ${STATE} AS state,
       ${FILES_OF('journey_item', 'i.id')} AS files, ${Object.entries(HAS).map(([key, sql]) => `${sql} AS "${key}"`).join(', ')}
     ${ITEMS_FROM} LEFT JOIN public.profiles b ON b.id = i.done_by WHERE i.journey_id = $1 ORDER BY i.position`, [id]);
  const items = rows.map(({ hasPicture, hasPhone, hasBio, files, ...item }) => ({
    ...item, canDo: isActive && (canManage || doesFor[item.doer]),
    // Mentors and managers see that a document is there, not the document.
    files: canManage || isPerson ? files : [], fileCount: files.length,
    ...(item.kind === 'PROFILE' && item.state === 'OPEN' && { missing: missingInProfile({ hasPicture, hasPhone, hasBio }) })
  }));
  const isLeaving = journey.kind === 'OFFBOARDING';
  const seesWork = isLeaving && journey.person && (canManage || doesFor.MANAGER || isPerson);
  const [work, access, assets] = journey.person && journey.status !== 'DONE' ? await Promise.all([
    seesWork ? openWork({ query }, journey.person.id) : null, isLeaving && canManage ? openAccess({ query }, journey.person.id) : null,
    query('SELECT id, name, kind, tag FROM public.assets WHERE holder_id = $1 ORDER BY name', [journey.person.id]).then((result) => (canManage || isPerson || doesFor.MANAGER ? result.rows : []))
  ]) : [null, null, []];
  return {
    ...journey, items, progress: progressOf(items), work, access, assets, canManage, isPerson, canCancel: (journey.status === 'ACTIVE' && canManage) || (journey.status === 'REQUESTED' && (journey.requestedBy?.id === user.id || user.role === 'FOUNDER')),
    articles: isPerson && journey.kind === 'ONBOARDING' ? await recommendArticles(user, journey, items) : [], history: await historyOf('journey', id)
  };
}

/** Published articles worth reading at the start: onboarding articles first, then what the department reads most. Row security of the new member decides. */
async function recommendArticles(user, { department }, items) {
  const listed = items.map(({ articleId }) => articleId).filter(Boolean);
  const found = await readAs(user, (run) => run(
    `SELECT a.id, a.title, a.category, s.name AS "spaceName", s.department_id AS "departmentId" FROM public.kb_articles a JOIN public.kb_spaces s ON s.id = a.space_id
     WHERE a.version > 0 AND NOT a.is_archived AND a.id <> ALL($1) AND NOT EXISTS (SELECT 1 FROM public.kb_views v WHERE v.article_id = a.id)
       AND (a.category IN ('ONBOARDING', 'POLICY') OR s.department_id = $2)`, [listed, department?.id || null]));
  if (!found.length) return [];
  const { rows: views } = await query('SELECT article_id AS id, count(*)::int AS count FROM public.kb_views WHERE article_id = ANY($1) GROUP BY 1', [found.map(({ id }) => id)]);
  const readers = new Map(views.map(({ id, count }) => [id, count]));
  const rank = ({ id, category, departmentId }) => (category === 'ONBOARDING' ? 1000 : 0) + (departmentId ? 500 : 0) + (readers.get(id) || 0);
  return found.sort((a, b) => rank(b) - rank(a)).slice(0, 6).map(({ departmentId: _, ...article }) => article);
}

// ---------------------------------------------------------------------------
// Starting
// ---------------------------------------------------------------------------
const lockJourney = async (client, id) => (await client.query('SELECT * FROM public.journeys WHERE id = $1 FOR UPDATE', [id])).rows[0];
const isTaken = async (client, kind, email) => (await client.query("SELECT 1 FROM public.journeys WHERE kind = $1 AND lower(email) = lower($2) AND status IN ('REQUESTED', 'ACTIVE')", [kind, email])).rows.length > 0;

/** Copies the checklist of the department, or of everybody, into this journey. */
async function begin(client, journey, by) {
  const { rows: [template] } = await client.query('SELECT * FROM public.journey_templates WHERE kind = $1 AND (department_id = $2 OR department_id IS NULL) ORDER BY department_id NULLS LAST LIMIT 1', [journey.kind, journey.department_id]);
  const { rows: [department] } = await client.query('SELECT name, manager_id FROM public.departments WHERE id = $1', [journey.department_id]);
  // Late requests happen. Then the steps are due today, not in the past.
  const { rows: [{ today }] } = await client.query("SELECT (now() AT TIME ZONE timezone)::date::text AS today FROM public.workspace_settings");
  for (const [position, item] of (template?.items || []).entries()) {
    const due = [dueDay(journey.kind, journey.day, item.days), today].sort().at(-1);
    const { rows: [task] } = item.kind === 'TASK' ? await client.query('INSERT INTO public.tasks (title, description, deadline, assigned_to, assigned_by, department_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
      [item.title, item.detail, due, journey.profile_id, by.id, journey.department_id]) : { rows: [] };
    // An article may have been deleted since the checklist was written. The step stays and is ticked by hand.
    const { rows: [article] } = item.kind === 'ARTICLE' ? await client.query('SELECT id FROM public.kb_articles WHERE id = $1', [item.articleId]) : { rows: [] };
    await client.query('INSERT INTO public.journey_items (journey_id, position, kind, title, detail, doer, due_on, task_id, article_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
      [journey.id, position, item.kind, item.title, item.detail, item.doer, due, task?.id || null, article?.id || null]);
  }
  const welcome = journey.kind === 'ONBOARDING' ? fillWelcome(template?.welcome || '', { name: journey.full_name, department: department?.name }) : '';
  await client.query("UPDATE public.journeys SET status = 'ACTIVE', template_id = $2, welcome = $3, profile_id = $4, updated_at = now() WHERE id = $1", [journey.id, template?.id || null, welcome, journey.profile_id]);
  await record(client, by, 'journey.started', 'journey', journey.id, { template: template?.name });
  const about = { from: by.id, kind: 'lifecycle', link: journeyLink(journey.id), referenceId: journey.id };
  if (journey.kind === 'ONBOARDING') {
    await notify(client, { ...about, to: journey.profile_id, type: 'WELCOME', title: 'Welcome to TeamSinc', message: welcome || 'Your first steps are on this list.' });
    await notify(client, { ...about, to: [journey.mentor_id, department?.manager_id].filter((id) => id !== journey.profile_id), type: 'NEW_MEMBER', title: 'Somebody new joins', message: `${journey.full_name} starts on ${journey.day}. Your steps are on the list.` });
  } else {
    await notify(client, { ...about, to: [journey.profile_id, department?.manager_id, ...await idsWithRole(client, ['FOUNDER', 'ADMIN'])], type: 'SOMEBODY_LEAVES', title: 'Somebody leaves', message: `${journey.full_name} leaves on ${journey.day}. The steps until then are on the list.` });
  }
}

/** Creates the account with the rights of the person who decided, so the rules for accounts hold as on the page for people. */
async function createAccount(client, journey, by) {
  const { rows: [existing] } = await client.query('SELECT id FROM public.profiles WHERE lower(email) = lower($1)', [journey.email]);
  if (existing) throw httpError(409, `There is already an account for ${journey.email}.`);
  if (journey.role === 'ADMIN' && by.role !== 'FOUNDER') throw httpError(403, 'Only the Founder can approve a new Admin.');
  const [created] = await writeAs(client, by, async (run) => {
    const rows = await run('INSERT INTO public.profiles (full_name, email, role) VALUES ($1, lower($2), $3) RETURNING id', [journey.full_name, journey.email, journey.role]);
    if (journey.department_id) await run('INSERT INTO public.department_members (department_id, user_id) VALUES ($1, $2)', [journey.department_id, rows[0].id]);
    return rows;
  });
  return created.id;
}

/** Proposes a new member. The Founder and Admins may create accounts anyway, so theirs starts at once; everybody else needs an approval. */
export async function proposeMember(user, input) {
  const choices = await getChoices(user);
  if (!choices.canPropose) throw httpError(403, 'Only the Founder, Admins and managers of departments can propose new members.');
  const values = {
    fullName: readText(input.fullName, 'The name', { required: true, max: 120 }), email: readText(input.email, 'The email address', { required: true, max: 254 }).toLowerCase(), role: readChoice(input.role, ROLES.slice(0, 3), 'The role', 'MEMBER'),
    departmentId: readId(input.departmentId, 'The department', { required: !choices.canManage }), mentorId: readId(input.mentorId, 'The mentor'), day: readDay(input.day, 'The first day', { required: true }), note: readText(input.note, 'The note', { max: 2000 })
  };
  if (values.fullName.length < 2) throw httpError(400, 'The name must have at least 2 characters.');
  if (!EMAIL.test(values.email)) throw httpError(400, 'This is not a complete email address.');
  if (values.departmentId && !choices.departments.some(({ id }) => id === values.departmentId)) throw httpError(403, 'You can propose new members only for a department you manage.');
  if (!choices.canManage && values.role !== 'MEMBER') throw httpError(403, 'Managers of departments can propose Members only.');
  if (values.role === 'ADMIN' && user.role !== 'FOUNDER') throw httpError(403, 'Only the Founder can add an Admin.');
  const id = await transaction(async (client) => {
    if ((await client.query('SELECT 1 FROM public.profiles WHERE lower(email) = $1', [values.email])).rows.length) throw httpError(409, 'There is already an account with this address. A deactivated one can be activated again under People.');
    if (await isTaken(client, 'ONBOARDING', values.email)) throw httpError(409, 'Somebody already proposed this person.');
    if (values.mentorId && !(await client.query('SELECT 1 FROM public.profiles WHERE id = $1 AND is_active', [values.mentorId])).rows.length) throw httpError(400, 'The mentor does not have an active account.');
    const { rows: [journey] } = await client.query(
      "INSERT INTO public.journeys (kind, full_name, email, role, department_id, day, mentor_id, requested_by) VALUES ('ONBOARDING', $1, $2, $3, $4, $5, $6, $7) RETURNING *, day::text",
      [values.fullName, values.email, values.role, values.departmentId, values.day, values.mentorId, user.id]);
    await record(client, user, 'journey.requested', 'journey', journey.id);
    if (choices.canManage) await begin(client, { ...journey, profile_id: await createAccount(client, journey, user) }, user);
    else await connectRequest(client, journey, await insertRequest(client, user, { kind: 'ONBOARDING', title: `New member: ${values.fullName}`, description: `${values.email}, starts on ${values.day}.${values.note ? `\n\n${values.note}` : ''}`, departmentId: values.departmentId, subjectId: journey.id }));
    return journey.id;
  });
  return getJourney(user, id);
}
const connectRequest = (client, journey, request) => client.query('UPDATE public.journeys SET request_id = $2 WHERE id = $1', [journey.id, request.id]);

/** The checklist for somebody who has an account already. */
export async function startOnboarding(user, input) {
  requireManager(user);
  const [personId, mentorId, day] = [readId(input.personId, 'The person', { required: true }), readId(input.mentorId, 'The mentor'), readDay(input.day, 'The first day', { required: true })];
  if (mentorId === personId) throw httpError(400, 'Nobody can be their own mentor.');
  const id = await transaction(async (client) => {
    const target = await requireAccount(client, personId);
    if (mentorId) await requireAccount(client, mentorId, 'The mentor');
    if (await isTaken(client, 'ONBOARDING', target.email)) throw httpError(409, 'The onboarding of this person runs already.');
    const { rows: [journey] } = await client.query(
      "INSERT INTO public.journeys (kind, profile_id, full_name, email, role, department_id, day, mentor_id, requested_by) VALUES ('ONBOARDING', $1, $2, $3, $4, $5, $6, $7, $8) RETURNING *, day::text",
      [target.id, target.full_name, target.email, target.role, target.department_id, day, mentorId, user.id]);
    await begin(client, journey, user);
    return journey.id;
  });
  return getJourney(user, id);
}
async function requireAccount(client, id, name = 'The person') {
  const { rows: [found] } = await client.query(
    'SELECT p.*, (SELECT m.department_id FROM public.department_members m WHERE m.user_id = p.id ORDER BY m.created_at LIMIT 1) AS department_id FROM public.profiles p WHERE p.id = $1 AND p.is_active', [id]);
  if (!found) throw httpError(400, `${name} does not have an active account.`);
  return found;
}

/** Everybody can ask to leave. Managers of departments ask for their people, the Founder and Admins for everybody. Only the Founder needs no approval. */
export async function requestLeaving(user, input) {
  const personId = readId(input.personId, 'The person') || user.id;
  const [day, reason] = [readDay(input.day, 'The last day', { required: true }), readText(input.reason, 'The reason', { max: 4000 })];
  const isOwn = personId === user.id;
  const id = await transaction(async (client) => {
    if (!isOwn && !isManager(user) && !await managesPerson(client, user, personId)) throw httpError(403, 'You can only ask this for yourself and for people of a department you manage.');
    const target = await requireAccount(client, personId);
    if (target.role === 'FOUNDER' && user.role !== 'FOUNDER') throw httpError(403, 'Only a Founder can decide about a Founder.');
    if (target.role === 'FOUNDER' && (await idsWithRole(client, ['FOUNDER'])).length < 2) throw httpError(409, 'The workspace needs a Founder. Give somebody else this role first.');
    if (await isTaken(client, 'OFFBOARDING', target.email)) throw httpError(409, isOwn ? 'You have already asked for this.' : 'This is already requested for this person.');
    const { rows: [journey] } = await client.query(
      "INSERT INTO public.journeys (kind, profile_id, full_name, email, role, department_id, day, requested_by) VALUES ('OFFBOARDING', $1, $2, $3, $4, $5, $6, $7) RETURNING *, day::text",
      [target.id, target.full_name, target.email, target.role, target.department_id, day, user.id]);
    await record(client, user, 'journey.requested', 'journey', journey.id);
    if (user.role === 'FOUNDER' && !isOwn) await begin(client, journey, user);
    else {
      await connectRequest(client, journey, await insertRequest(client, user, {
        kind: 'OFFBOARDING', title: `Leaving: ${target.full_name}`, description: `The last day is ${day}.${reason ? `\n\n${reason}` : ''}`, subjectId: journey.id,
        // The manager of whoever asks would decide otherwise, not the one of the person who leaves.
        ...(!isOwn && { stages: [{ approver: 'ADMIN' }] })
      }));
    }
    return journey.id;
  });
  return getJourney(user, id);
}

async function decided(client, { request, outcome, user }) {
  const journey = await lockJourney(client, request.subject_id);
  if (journey?.status !== 'REQUESTED') return;
  if (outcome === 'REJECTED' || outcome === 'CANCELLED') await client.query('UPDATE public.journeys SET status = $2, updated_at = now() WHERE id = $1', [journey.id, outcome === 'REJECTED' ? 'DECLINED' : 'CANCELLED']);
  if (outcome !== 'APPROVED') return;
  if (!isManager(user)) throw httpError(403, 'Only the Founder and Admins can take the last decision about an account.');
  const { rows: [{ day }] } = await client.query('SELECT day::text FROM public.journeys WHERE id = $1', [journey.id]);
  await begin(client, { ...journey, day, profile_id: journey.kind === 'ONBOARDING' ? await createAccount(client, journey, user) : journey.profile_id }, user);
}
onDecision('ONBOARDING', decided);
onDecision('OFFBOARDING', decided);

// ---------------------------------------------------------------------------
// Working on it
// ---------------------------------------------------------------------------
async function requireActive(user, id) {
  const journey = await getJourney(user, id);
  if (journey.status !== 'ACTIVE') throw httpError(409, 'This is not running any more.');
  return journey;
}

export async function changeJourney(user, id, input) {
  requireManager(user);
  const journey = await requireActive(user, id);
  const [mentorId, day] = [readId(input.mentorId, 'The mentor'), readDay(input.day, 'The day', { required: true })];
  if (mentorId && journey.kind === 'OFFBOARDING') throw httpError(400, 'A mentor belongs to joining.');
  if (mentorId && mentorId === journey.person?.id) throw httpError(400, 'Nobody can be their own mentor.');
  await transaction(async (client) => {
    if (mentorId) await requireAccount(client, mentorId, 'The mentor');
    await client.query('UPDATE public.journeys SET mentor_id = $2, day = $3, updated_at = now() WHERE id = $1', [id, mentorId, day]);
    // The open steps move with the day.
    if (day !== journey.day) await client.query("UPDATE public.journey_items SET due_on = due_on + ($2::date - $3::date), reminded_at = NULL WHERE journey_id = $1 AND state = 'OPEN'", [id, day, journey.day]);
    if (mentorId && mentorId !== journey.mentor?.id) await notify(client, { to: mentorId, from: user.id, kind: 'lifecycle', type: 'NEW_MEMBER', title: 'You are a mentor now', message: `You help ${journey.fullName} with the first steps.`, link: journeyLink(id), referenceId: id });
    await record(client, user, 'journey.changed', 'journey', id, { day });
  });
  return getJourney(user, id);
}

/** Ticks a step, opens it again, or settles it as not needed. Only the Founder and Admins can skip one, and they say why. */
export async function setItem(user, id, itemId, input) {
  const state = readChoice(input.state, ['OPEN', 'DONE', 'SKIPPED'], 'The state');
  const note = readText(input.note, 'The note', { max: 1000, required: state === 'SKIPPED' });
  const journey = await requireActive(user, id);
  const item = journey.items.find((entry) => entry.id === itemId);
  if (!item) throw httpError(404, 'This step does not exist.');
  if (!item.canDo) throw httpError(403, 'This step belongs to somebody else.');
  if (state === 'SKIPPED' && !journey.canManage) throw httpError(403, 'Only the Founder and Admins can leave a step out.');
  // What finishes by itself is not ticked by hand, unless its task or article is gone.
  if (state === 'DONE' && ((item.kind === 'TASK' && item.taskId) || (item.kind === 'ARTICLE' && item.articleId) || item.kind === 'PROFILE')) throw httpError(409, { TASK: 'This step is done when its task is completed.', ARTICLE: 'This step is done when the article was opened.', PROFILE: 'This step is done when the profile is filled in.' }[item.kind]);
  if (state === 'DONE' && item.kind === 'DOCUMENT' && !item.fileCount) throw httpError(409, 'Add the document first.');
  await transaction(async (client) => {
    await client.query("UPDATE public.journey_items SET state = $2, note = $3, done_by = CASE WHEN $2 = 'OPEN' THEN NULL ELSE $4::uuid END, done_at = CASE WHEN $2 = 'OPEN' THEN NULL ELSE now() END WHERE id = $1", [itemId, state, note, user.id]);
    await client.query('UPDATE public.journeys SET updated_at = now() WHERE id = $1', [id]);
    await record(client, user, 'journey.step', 'journey', id, { title: item.title, state, note });
    if (state === 'OPEN' && item.doer === 'PERSON' && note && !journey.isPerson) await notify(client, { to: journey.person?.id, from: user.id, kind: 'lifecycle', type: 'STEP_REOPENED', title: 'A step is open again', message: `"${item.title}": ${note}`, link: journeyLink(id), referenceId: id });
  });
  return getJourney(user, id);
}

/** The new member hands in a document. An Admin can open the step again when it is not readable. */
export async function addDocuments(user, id, itemId, files) {
  const journey = await requireActive(user, id);
  const item = journey.items.find((entry) => entry.id === itemId && entry.kind === 'DOCUMENT');
  if (!item) throw httpError(404, 'This step does not take documents.');
  if (!item.canDo) throw httpError(403, 'Only the person and an Admin can add documents here.');
  if (!Array.isArray(files) || !files.length) throw httpError(400, 'Choose at least one file.');
  await transaction(async (client) => {
    await attachFiles(client, user, 'journey_item', itemId, files);
    await client.query("UPDATE public.journey_items SET state = 'DONE', done_by = $2, done_at = now(), note = '' WHERE id = $1", [itemId, user.id]);
    await client.query('UPDATE public.journeys SET updated_at = now() WHERE id = $1', [id]);
    await record(client, user, 'journey.document', 'journey', id, { title: item.title, count: files.length });
  });
  return getJourney(user, id);
}
export async function removeDocument(user, id, itemId, fileId) {
  const journey = await requireActive(user, id);
  const item = journey.items.find((entry) => entry.id === itemId);
  if (!item?.files.some((file) => file.id === fileId)) throw httpError(404, 'This document does not exist.');
  await transaction(async (client) => {
    await client.query("DELETE FROM public.workspace_files WHERE id = $1 AND entity_type = 'journey_item' AND entity_id = $2", [readId(fileId, 'The file'), itemId]);
    await claimQueuedFiles(client, user);
    if (item.files.length === 1) await client.query("UPDATE public.journey_items SET state = 'OPEN', done_by = NULL, done_at = NULL WHERE id = $1", [itemId]);
    await client.query('UPDATE public.journeys SET updated_at = now() WHERE id = $1', [id]);
    await record(client, user, 'journey.document_removed', 'journey', id, { title: item.title });
  });
  return getJourney(user, id);
}

async function requireLeaving(user, id) {
  requireManager(user);
  const journey = await requireActive(user, id);
  if (journey.kind !== 'OFFBOARDING' || !journey.person) throw httpError(409, 'This is only for somebody who leaves.');
  return journey;
}
export async function giveWork(user, id, input) {
  await handOver(user, await requireLeaving(user, id), input);
  return getJourney(user, id);
}
export async function closeAccess(user, id) {
  const { notWithdrawn } = await endAccess(user, await requireLeaving(user, id));
  return { journey: await getJourney(user, id), notWithdrawn };
}

/** Completes it when nothing is open, and keeps a report of how it ended. */
export async function completeJourney(user, id) {
  requireManager(user);
  const journey = await requireActive(user, id);
  const open = journey.items.filter(({ state }) => state === 'OPEN').map(({ title }) => title);
  await transaction(async (client) => {
    const points = [...(open.length ? [`${open.length} open ${open.length === 1 ? 'step' : 'steps'}`] : []), ...(journey.kind === 'OFFBOARDING' ? await openPoints(client, journey.person?.id) : [])];
    if (points.length) throw httpError(409, `Not finished yet: ${points.join(', ')}.`);
    const handedOver = journey.history.filter(({ action }) => action === 'journey.handed_over').map(({ detail, at }) => ({ ...detail, at }));
    const returned = journey.kind === 'OFFBOARDING' ? (await client.query("SELECT detail->>'name' AS name, created_at AS at FROM public.workspace_audit WHERE entity_type = 'asset' AND action = 'asset.returned' AND detail->>'from' = $1 AND created_at >= $2 ORDER BY id", [journey.person?.id, journey.createdAt])).rows : [];
    const report = { steps: journey.items.map(({ title, state, note, doneAt, doneBy }) => ({ title, state, note, doneAt, by: doneBy?.full_name })), handedOver, returned, accessEndedAt: journey.accessEndedAt };
    const { rowCount } = await client.query("UPDATE public.journeys SET status = 'DONE', completed_by = $2, completed_at = now(), report = $3, updated_at = now() WHERE id = $1 AND status = 'ACTIVE'", [id, user.id, JSON.stringify(report)]);
    if (!rowCount) throw httpError(409, 'This is not running any more.');
    await record(client, user, 'journey.completed', 'journey', id);
    if (journey.kind === 'ONBOARDING') await notify(client, { to: [journey.person?.id, journey.mentor?.id], from: user.id, kind: 'lifecycle', type: 'ONBOARDING_DONE', title: 'The first steps are done', message: `The onboarding of ${journey.fullName} is complete.`, link: journeyLink(id), referenceId: id });
  });
  return getJourney(user, id);
}

/** Stops it. An account that was closed meanwhile stays closed. */
export async function cancelJourney(user, id) {
  const journey = await getJourney(user, id);
  if (!journey.canCancel) throw httpError(['REQUESTED', 'ACTIVE'].includes(journey.status) ? 403 : 409, 'You cannot stop this.');
  await transaction(async (client) => {
    // An open request takes the journey with it.
    if (journey.status === 'REQUESTED') await cancelRequestIn(client, user, journey.requestId);
    await client.query("UPDATE public.journeys SET status = 'CANCELLED', updated_at = now() WHERE id = $1 AND status IN ('REQUESTED', 'ACTIVE')", [id]);
    await record(client, user, 'journey.cancelled', 'journey', id);
  });
  return getJourney(user, id);
}

// ---------------------------------------------------------------------------
// Equipment
// ---------------------------------------------------------------------------
export const listAssets = (user) => readAs(user, (run) => run(
  `SELECT a.id, a.name, a.kind, a.tag, a.state, a.held_since::text AS "heldSince", a.note, ${person('p')} AS holder FROM public.assets a LEFT JOIN public.profiles p ON p.id = a.holder_id ORDER BY (a.state = 'RETIRED'), a.name LIMIT 1000`));

/** Creates or changes a piece of equipment. A new holder is told, and both moves stay in the record. */
export async function saveAsset(user, id, input) {
  requireManager(user);
  const values = {
    name: readText(input.name, 'The name', { required: true, max: 120 }), kind: readChoice(input.kind, ASSET_KINDS, 'The kind'), tag: readText(input.tag, 'The serial number', { max: 120 }), state: readChoice(input.state, ASSET_STATES, 'The condition', 'IN_ORDER'),
    holderId: readId(input.holderId, 'The person'), note: readText(input.note, 'The note', { max: 1000 })
  };
  if (values.name.length < 2) throw httpError(400, 'The name must have at least 2 characters.');
  if (values.state === 'RETIRED' && values.holderId) throw httpError(400, 'Take it back before you retire it.');
  await transaction(async (client) => {
    const { rows: [current] } = id ? await client.query('SELECT * FROM public.assets WHERE id = $1 FOR UPDATE', [readId(id, 'The equipment')]) : { rows: [] };
    if (id && !current) throw httpError(404, 'This piece of equipment does not exist.');
    if (values.tag && (await client.query('SELECT 1 FROM public.assets WHERE lower(tag) = lower($1) AND id IS DISTINCT FROM $2', [values.tag, id || null])).rows.length) throw httpError(409, 'Something else already has this serial number.');
    const isMoved = values.holderId !== (current?.holder_id || null);
    if (values.holderId && isMoved) await requireAccount(client, values.holderId);
    const fields = [values.name, values.kind, values.tag, values.state, values.holderId, values.note, isMoved, user.id];
    const { rows: [saved] } = current
      ? await client.query('UPDATE public.assets SET name = $1, kind = $2, tag = $3, state = $4, holder_id = $5, note = $6, held_since = CASE WHEN $5::uuid IS NULL THEN NULL WHEN $7 THEN CURRENT_DATE ELSE held_since END, updated_at = now() WHERE id = $9 AND $8::uuid IS NOT NULL RETURNING id', [...fields, id])
      : await client.query('INSERT INTO public.assets (name, kind, tag, state, holder_id, note, held_since, created_by) VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $5::uuid IS NOT NULL AND $7 THEN CURRENT_DATE END, $8) RETURNING id', fields);
    const move = (action, holder) => record(client, user, action, 'asset', saved.id, { name: values.name, [action === 'asset.given' ? 'to' : 'from']: holder });
    if (!isMoved) return record(client, user, current ? 'asset.changed' : 'asset.created', 'asset', saved.id, { name: values.name });
    if (current?.holder_id) await move('asset.returned', current.holder_id);
    if (values.holderId) {
      await move('asset.given', values.holderId);
      await notify(client, { to: values.holderId, from: user.id, kind: 'lifecycle', type: 'EQUIPMENT_GIVEN', title: 'You have new equipment', message: `${values.name}${values.tag ? ` (${values.tag})` : ''} is written down for you.`, link: '/lifecycle?tab=equipment', referenceId: saved.id });
    }
  });
  return listAssets(user);
}
export async function deleteAsset(user, id) {
  requireManager(user);
  await transaction(async (client) => {
    const { rows: [gone] } = await client.query('DELETE FROM public.assets WHERE id = $1 AND holder_id IS NULL RETURNING id, name', [readId(id, 'The equipment', { required: true })]);
    if (!gone) throw httpError(409, 'Somebody still has it. Take it back first.');
    await record(client, user, 'asset.deleted', 'asset', gone.id, { name: gone.name });
  });
}

// ---------------------------------------------------------------------------
// Reminders
// ---------------------------------------------------------------------------
/** Tells whoever has to do a step when it is late, and the leadership when somebody still has access after the last day. Once each. */
export async function remindOfJourneys(client) {
  const { rows: late } = await client.query(
    `SELECT i.id, i.title, i.doer, j.id AS "journeyId", j.full_name AS "fullName", CASE i.doer WHEN 'PERSON' THEN j.profile_id WHEN 'MENTOR' THEN j.mentor_id WHEN 'MANAGER' THEN d.manager_id END AS "doerId"
     ${ITEMS_FROM} LEFT JOIN public.departments d ON d.id = j.department_id CROSS JOIN public.workspace_settings w
     WHERE j.status = 'ACTIVE' AND i.state = 'OPEN' AND i.reminded_at IS NULL AND i.due_on < (now() AT TIME ZONE w.timezone)::date AND ${STATE} = 'OPEN' ORDER BY i.due_on LIMIT 100`);
  const leaders = await idsWithRole(client, ['FOUNDER', 'ADMIN']);
  for (const { id, title, journeyId, fullName, doerId } of late) {
    await client.query('UPDATE public.journey_items SET reminded_at = now() WHERE id = $1', [id]);
    await notify(client, { to: doerId || leaders, kind: 'lifecycle', type: 'STEP_LATE', title: 'A step is late', message: `"${title}" for ${fullName} was due.`, link: journeyLink(journeyId), referenceId: journeyId });
  }
  const { rows: gone } = await client.query(
    `UPDATE public.journeys j SET reminded_at = now() FROM public.profiles p, public.workspace_settings w
     WHERE p.id = j.profile_id AND p.is_active AND j.kind = 'OFFBOARDING' AND j.status = 'ACTIVE' AND j.reminded_at IS NULL AND j.day < (now() AT TIME ZONE w.timezone)::date RETURNING j.id, j.full_name`);
  for (const { id, full_name: name } of gone) await notify(client, { to: leaders, kind: 'lifecycle', type: 'ACCESS_STILL_OPEN', title: 'Access has not ended', message: `The last day of ${name} is over, but the account is still active.`, link: journeyLink(id), referenceId: id });
  return late.length + gone.length;
}
