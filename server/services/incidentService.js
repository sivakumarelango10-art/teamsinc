/** Incidents of the app and its services. Who can see one is decided in the database (043). */
import { query, readAs, transaction } from '../db.js';
import { getServerEnv } from '../env.js';
import { readChoice, readId, readLimit, readText } from '../utils/fields.js';
import { httpError } from '../utils/httpError.js';
import { readString, writeJson, writeText } from './aiText.js';
import { attachFiles, claimQueuedFiles, FILES_OF, historyOf, idsWithRole, isLeader, isManager, notify, person, record } from './workspaceService.js';

export const INCIDENT_TYPES = ['DEPLOYMENT', 'AVAILABILITY', 'SECURITY', 'INTEGRATION', 'PERFORMANCE', 'OTHER'];
export const SEVERITIES = ['P0', 'P1', 'P2', 'P3'];
export const INCIDENT_STATUS = ['DETECTED', 'INVESTIGATING', 'IDENTIFIED', 'MITIGATING', 'MONITORING', 'RESOLVED', 'CLOSED'];
const OPEN = "i.status NOT IN ('RESOLVED', 'CLOSED')";
export const incidentLink = (id) => `/incidents?incident=${id}`;
const inWords = (status) => status.charAt(0) + status.slice(1).toLowerCase();

const SELECT_INCIDENTS = `SELECT i.id, 'INC-' || i.number AS reference, i.title, i.description, i.type, i.severity, i.status, i.service, i.impact, i.source, i.deployment, i.detected_at AS "detectedAt", i.resolved_at AS "resolvedAt", i.closed_at AS "closedAt", i.updated_at AS "updatedAt",
    ${person('o')} AS owner, ${person('r')} AS reporter
  FROM public.incidents i LEFT JOIN public.profiles o ON o.id = i.owner_id LEFT JOIN public.profiles r ON r.id = i.reporter_id`;

export async function listIncidents(user, { state, type, severity, search, limit = 200 } = {}) {
  const values = [];
  const where = ['true'];
  const add = (value, condition) => { if (value) { values.push(value); where.push(condition.replaceAll('?', `$${values.length}`)); } };
  if (state) where.push(readChoice(state, ['open', 'done'], 'The state') === 'open' ? OPEN : `NOT (${OPEN})`);
  add(type && readChoice(type, INCIDENT_TYPES, 'The type'), 'i.type = ?');
  add(severity && readChoice(severity, SEVERITIES, 'The severity'), 'i.severity = ?');
  const words = readText(search, 'The search', { max: 200 });
  add(words && `%${words.replace(/[\\%_]/g, '\\$&')}%`, "(i.title ILIKE ? OR i.description ILIKE ? OR i.service ILIKE ? OR 'INC-' || i.number ILIKE ?)");
  return readAs(user, (run) => run(`${SELECT_INCIDENTS} WHERE ${where.join(' AND ')} ORDER BY (${OPEN}) DESC, CASE WHEN ${OPEN} THEN i.severity END, i.detected_at DESC LIMIT ${readLimit(limit, 200, 500)}`, values));
}

export async function getIncident(user, id) {
  const incidentId = readId(id, 'The incident', { required: true });
  const found = await readAs(user, async (run) => {
    const [incident] = await run(
      `${SELECT_INCIDENTS.replace('SELECT', 'SELECT i.root_cause AS "rootCause", i.resolution, i.postmortem, i.issue_id AS "issueId", CASE WHEN b.id IS NULL THEN NULL ELSE json_build_object(\'id\', b.id, \'title\', b.title, \'status\', b.status) END AS bug,')
        .replace('FROM public.incidents i', 'FROM public.incidents i LEFT JOIN public.bug_reports b ON b.id = i.bug_id').replace(' AS reporter', ` AS reporter, ${FILES_OF('incident', 'i.id')} AS files`)} WHERE i.id = $1`, [incidentId]);
    if (!incident) return null;
    const updates = await run(`SELECT u.id::int, u.kind, u.body, u.status, u.origin, u.created_at AS "at", ${person('p')} AS author FROM public.incident_updates u LEFT JOIN public.profiles p ON p.id = u.author_id WHERE u.incident_id = $1 ORDER BY u.id`, [incidentId]);
    const related = await run(`${SELECT_INCIDENTS} WHERE i.id <> $1 AND ((i.service <> '' AND lower(i.service) = lower($2)) OR abs(extract(epoch FROM i.detected_at - $3::timestamptz)) < 7200) ORDER BY i.detected_at DESC LIMIT 6`, [incidentId, incident.service, incident.detectedAt]);
    return { ...incident, updates, related };
  });
  if (!found) throw httpError(404, 'This incident does not exist or you do not have access to it.');
  const canManage = isManager(user) || found.owner?.id === user.id;
  return { ...found, canManage, canWrite: canManage || found.reporter?.id === user.id, history: await historyOf('incident', incidentId) };
}
async function requireRights(user, id, right = 'canManage') {
  const incident = await getIncident(user, id);
  if (!incident[right]) throw httpError(403, 'Only the owner of the incident, the Founder and Admins can do this.');
  return incident;
}

const readFields = (input) => ({
  title: readText(input.title, 'The title', { required: true, max: 200 }), description: readText(input.description, 'The description', { max: 8000 }), type: readChoice(input.type, INCIDENT_TYPES, 'The type'), severity: readChoice(input.severity, SEVERITIES, 'The severity'),
  service: readText(input.service, 'The service', { max: 120 }), impact: readText(input.impact, 'The impact'), deployment: readText(input.deployment, 'The deployment', { max: 300 }), bugId: readId(input.bugId, 'The bug report')
});
const requireBug = async (user, bugId) => {
  if (bugId && !(await readAs(user, (run) => run('SELECT 1 FROM public.bug_reports WHERE id = $1', [bugId]))).length) throw httpError(400, 'This bug report does not exist or you do not have access to it.');
};
const requireOwner = async (client, ownerId) => {
  if (ownerId && !(await client.query('SELECT 1 FROM public.profiles WHERE id = $1 AND is_active', [ownerId])).rows.length) throw httpError(400, 'The owner does not have an active account.');
};

/** Tells the leadership about a new incident. A security incident is described without its content. */
async function announce(client, incident, from) {
  await notify(client, {
    to: [incident.owner_id, ...await idsWithRole(client, ['FOUNDER', 'ADMIN'])], from, kind: 'incidents', type: 'INCIDENT_CREATED', title: `New ${incident.severity} incident`,
    message: incident.type === 'SECURITY' ? `INC-${incident.number} is a security incident. Open it to read more.` : `INC-${incident.number}: ${incident.title}`, link: incidentLink(incident.id), referenceId: incident.id
  });
}

/** Saves a new incident in a transaction of the caller and returns its id. */
export async function insertIncident(client, user, input) {
  const values = readFields(input);
  if (values.title.length < 3) throw httpError(400, 'The title must have at least 3 characters.');
  // Everybody can report. Only the leadership hands the work to somebody.
  const ownerId = isManager(user) ? readId(input.ownerId, 'The owner') : null;
  await requireOwner(client, ownerId);
  const { rows: [incident] } = await client.query(
    `INSERT INTO public.incidents (title, description, type, severity, service, impact, deployment, bug_id, owner_id, reporter_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id, number, title, type, severity, owner_id`,
    [values.title, values.description, values.type, values.severity, values.service, values.impact, values.deployment, values.bugId, ownerId, user.id]);
  await client.query("INSERT INTO public.incident_updates (incident_id, kind, body, status, author_id) VALUES ($1, 'STATUS', 'Reported', 'DETECTED', $2)", [incident.id, user.id]);
  await attachFiles(client, user, 'incident', incident.id, input.files);
  await record(client, user, 'incident.reported', 'incident', incident.id, { severity: values.severity });
  await announce(client, incident, user.id);
  return incident.id;
}
export async function reportIncident(user, input) {
  await requireBug(user, readId(input.bugId, 'The bug report'));
  return getIncident(user, await transaction((client) => insertIncident(client, user, input)));
}

export async function changeIncident(user, id, input) {
  const current = await requireRights(user, id);
  const values = readFields({ ...current, bugId: current.bug?.id, ...input });
  const ownerId = input.ownerId === undefined ? current.owner?.id || null : readId(input.ownerId, 'The owner');
  if (values.bugId !== (current.bug?.id || null)) await requireBug(user, values.bugId);
  const [rootCause, postmortem] = [['rootCause', 'The root cause', 8000], ['postmortem', 'The postmortem', 40_000]].map(([key, name, max]) => (input[key] === undefined ? current[key] : readText(input[key], name, { max })));
  await transaction(async (client) => {
    await requireOwner(client, ownerId);
    await client.query(
      `UPDATE public.incidents SET title = $2, description = $3, type = $4, severity = $5, service = $6, impact = $7, deployment = $8, bug_id = $9, owner_id = $10, root_cause = $11, postmortem = $12, updated_at = now() WHERE id = $1`,
      [id, values.title, values.description, values.type, values.severity, values.service, values.impact, values.deployment, values.bugId, ownerId, rootCause, postmortem]);
    if (values.severity !== current.severity) await client.query("INSERT INTO public.incident_updates (incident_id, kind, body, author_id) VALUES ($1, 'NOTE', $2, $3)", [id, `Severity changed from ${current.severity} to ${values.severity}`, user.id]);
    if (ownerId !== (current.owner?.id || null)) await notify(client, { to: ownerId, from: user.id, kind: 'incidents', type: 'INCIDENT_ASSIGNED', title: 'You look after an incident', message: `${current.reference}: ${values.title}`, link: incidentLink(id), referenceId: id });
    await record(client, user, 'incident.changed', 'incident', id, { fields: Object.keys(input) });
  });
  return getIncident(user, id);
}

/** Moves the incident on. It can go back when a cause turns out to be wrong, and needs a resolution to be resolved. */
export async function setIncidentStatus(user, id, { status, note, resolution }) {
  const next = readChoice(status, INCIDENT_STATUS, 'The status');
  const current = await requireRights(user, id);
  if (next === current.status) throw httpError(409, `The incident is ${inWords(next).toLowerCase()} already.`);
  if (next === 'DETECTED') throw httpError(400, 'An incident cannot go back to detected.');
  if (next === 'CLOSED' && current.status !== 'RESOLVED') throw httpError(409, 'Resolve the incident before you close it.');
  const [text, solution] = [readText(note, 'The note'), readText(resolution, 'The resolution', { max: 8000 }) || current.resolution];
  if (next === 'RESOLVED' && !solution) throw httpError(400, 'Write how it was resolved.');
  await transaction(async (client) => {
    const { rowCount } = await client.query(
      `UPDATE public.incidents SET status = $2, resolution = $3, resolved_at = CASE WHEN $2 = 'RESOLVED' THEN now() WHEN $2 = 'CLOSED' THEN resolved_at END, closed_at = CASE WHEN $2 = 'CLOSED' THEN now() END, reminded_at = NULL, updated_at = now()
       WHERE id = $1 AND status = $4`, [id, next, solution, current.status]);
    if (!rowCount) throw httpError(409, 'Somebody changed the incident in the meantime. Reload it.');
    await client.query("INSERT INTO public.incident_updates (incident_id, kind, body, status, author_id) VALUES ($1, 'STATUS', $2, $3, $4)", [id, text || (next === 'RESOLVED' ? solution.slice(0, 4000) : inWords(next)), next, user.id]);
    await record(client, user, 'incident.status', 'incident', id, { from: current.status, to: next });
    if (['RESOLVED', 'INVESTIGATING'].includes(next)) {
      await notify(client, { to: [current.reporter?.id, current.owner?.id, ...(['P0', 'P1'].includes(current.severity) ? await idsWithRole(client, ['FOUNDER', 'ADMIN']) : [])], from: user.id, kind: 'incidents', type: 'INCIDENT_STATUS', title: `${current.reference} is ${inWords(next).toLowerCase()}`, message: current.type === 'SECURITY' ? 'Open it to read more.' : current.title, link: incidentLink(id), referenceId: id });
    }
  });
  return getIncident(user, id);
}

const UPDATE_KINDS = ['NOTE', 'VERIFIED', 'HYPOTHESIS', 'DISPROVED'];
export async function addIncidentUpdate(user, id, { kind, body, origin }) {
  const wanted = readChoice(kind, UPDATE_KINDS, 'The kind', 'NOTE');
  const text = readText(body, 'The update', { required: true });
  // What an AI proposed stays a guess until a person writes it down as verified.
  if (origin === 'AI' && wanted !== 'HYPOTHESIS') throw httpError(400, 'A proposal of the AI can only be added as a hypothesis.');
  const incident = await requireRights(user, id, wanted === 'NOTE' || wanted === 'HYPOTHESIS' ? 'canWrite' : 'canManage');
  await transaction(async (client) => {
    await client.query('INSERT INTO public.incident_updates (incident_id, kind, body, origin, author_id) VALUES ($1, $2, $3, $4, $5)', [id, wanted, text, origin === 'AI' ? 'AI' : 'PERSON', user.id]);
    await client.query('UPDATE public.incidents SET updated_at = now() WHERE id = $1', [id]);
    await notify(client, { to: [incident.owner?.id, incident.reporter?.id], from: user.id, kind: 'incidents', type: 'INCIDENT_UPDATE', title: `Update on ${incident.reference}`, message: incident.type === 'SECURITY' ? 'Open it to read more.' : text, link: incidentLink(id), referenceId: id });
  });
  return getIncident(user, id);
}
export async function addIncidentFiles(user, id, files) {
  await requireRights(user, id, 'canWrite');
  await transaction((client) => attachFiles(client, user, 'incident', id, files));
  return getIncident(user, id);
}
export async function deleteIncident(user, id) {
  if (user.role !== 'FOUNDER') throw httpError(403, 'Only the Founder can delete an incident.');
  const incident = await getIncident(user, id);
  await transaction(async (client) => {
    await client.query('DELETE FROM public.incidents WHERE id = $1', [id]);
    await record(client, user, 'incident.deleted', 'incident', id, { title: incident.title, reference: incident.reference });
    await claimQueuedFiles(client, user);
  });
}

// ---------------------------------------------------------------------------
// AI: texts and guesses, never a change
// ---------------------------------------------------------------------------
const HONEST = 'The timeline marks what was VERIFIED and what is only a HYPOTHESIS. Keep them apart in your answer and never present a hypothesis as a fact. Never say that a fix was deployed or works unless a verified entry or a status of the incident says so.';
const ASSIST = {
  summary: `Summarise this incident in at most 8 short sentences: what happened, who is affected, what is known, what is only suspected, what happens next. ${HONEST}`,
  timeline: `Write the timeline of this incident as a list: time, then what happened, in order. Use only the entries that are given. ${HONEST}`,
  postmortem: `Draft a postmortem without blame, with these headings: Summary, Impact, Timeline, Root cause, What went well, What went badly, What we change. Under "Root cause" write "Not verified yet" when no verified entry names it. Write "To be added" where the material says nothing. ${HONEST}`
};
/** What the person may use as material. Recorded problems and builds are for the Founder and Admins, like the diagnostics. */
async function materialOf(user, incident) {
  const lines = [`${incident.reference}: ${incident.title}`, `Type ${incident.type}, severity ${incident.severity}, status ${incident.status}`, `Service: ${incident.service || 'not named'}`, `Impact: ${incident.impact || 'not described'}`, `Description: ${incident.description || 'none'}`,
    `Related deployment: ${incident.deployment || 'none named'}`, `Detected: ${new Date(incident.detectedAt).toISOString()}`, incident.resolvedAt && `Resolved: ${new Date(incident.resolvedAt).toISOString()}`, `Root cause: ${incident.rootCause || 'not written down'}`, `Resolution: ${incident.resolution || 'none'}`,
    `Timeline:\n${incident.updates.map(({ at, kind, body, author, origin }) => `${new Date(at).toISOString()} [${kind}${origin === 'AI' ? ', proposed by an AI' : ''}] ${author?.full_name || 'System'}: ${body}`).join('\n')}`,
    incident.related.length && `Other incidents of the same service or time:\n${incident.related.map((other) => `${other.reference} ${other.title} (${other.status})`).join('\n')}`];
  if (isManager(user)) {
    const { rows } = await query("SELECT kind, source, message, occurrences, first_seen, last_seen FROM public.system_issues WHERE last_seen > $1::timestamptz - interval '3 hours' AND first_seen < $1::timestamptz + interval '3 hours' ORDER BY occurrences DESC LIMIT 15", [incident.detectedAt]);
    lines.push(`Recorded problems of the app around that time:\n${rows.map((row) => `${row.kind} ${row.source}: ${row.message} (${row.occurrences} times, last ${row.last_seen.toISOString()})`).join('\n') || 'none'}`, `Version that runs now: ${getServerEnv('VERCEL_GIT_COMMIT_SHA').slice(0, 7) || 'unknown'}`);
  }
  return lines.filter(Boolean).join('\n');
}
export async function assistIncident(user, id, { task }) {
  const incident = await requireRights(user, id);
  const material = await materialOf(user, incident);
  if (readChoice(task, [...Object.keys(ASSIST), 'causes'], 'What the AI should do') !== 'causes') return writeText(user, { task: ASSIST[task], material, maxTokens: 2500 });
  return writeJson(user, {
    task: `Suggest up to 5 possible root causes, the most likely first. JSON: {"causes": [{"cause": string, "why": string (which entry of the material points to it), "check": string (how a person can confirm or rule it out), "remedy": string (what could be done if it is confirmed)}]}. They are guesses. ${HONEST}`, material,
    read: (value) => ({ causes: (Array.isArray(value.causes) ? value.causes : []).slice(0, 5).map((item) => ({ cause: readString(item?.cause, 500), why: readString(item?.why, 500), check: readString(item?.check, 500), remedy: readString(item?.remedy, 500) })).filter(({ cause }) => cause) })
  });
}

// ---------------------------------------------------------------------------
// Background
// ---------------------------------------------------------------------------
const THRESHOLDS = { api_error: [5, 'P2', 'AVAILABILITY'], slow_request: [20, 'P3', 'PERFORMANCE'], page_error: [20, 'P3', 'OTHER'] };
/** Opens an incident for a problem that keeps coming back right now. Uses the problems the app records anyway. */
export async function detectIncidents(client) {
  let count = 0;
  for (const [kind, [occurrences, severity, type]] of Object.entries(THRESHOLDS)) {
    const { rows } = await client.query(
      `SELECT s.id, s.source, s.message, s.occurrences, s.first_seen FROM public.system_issues s
       WHERE s.kind = $1 AND s.occurrences >= $2 AND s.resolved_at IS NULL AND s.last_seen > now() - interval '15 minutes'
         AND NOT EXISTS (SELECT 1 FROM public.incidents i WHERE i.issue_id = s.id AND (${OPEN} OR i.resolved_at > now() - interval '1 day')) LIMIT 5`, [kind, occurrences]);
    for (const issue of rows) {
      const { rows: [incident] } = await client.query(
        `INSERT INTO public.incidents (title, description, type, severity, service, source, issue_id, detected_at) VALUES ($1, $2, $3, $4, $5, 'SYSTEM', $6, now()) ON CONFLICT DO NOTHING RETURNING id, number, title, type, severity, owner_id`,
        [`${{ api_error: 'Repeated error', slow_request: 'Repeatedly slow', page_error: 'Repeated error in the page' }[kind]}: ${issue.source}`.slice(0, 200), `${issue.message}\n\nSeen ${issue.occurrences} times since ${issue.first_seen.toISOString()}.`, type, severity, issue.source.slice(0, 120), issue.id]);
      if (!incident) continue;
      await client.query("INSERT INTO public.incident_updates (incident_id, kind, body, status, origin) VALUES ($1, 'STATUS', 'Opened because the same problem was recorded again and again', 'DETECTED', 'SYSTEM')", [incident.id]);
      await record(client, null, 'incident.detected', 'incident', incident.id, { occurrences: issue.occurrences });
      await announce(client, incident, null);
      count += 1;
    }
  }
  return count;
}
/** An open P0 or P1 without news for hours is easily forgotten. */
export async function remindOfIncidents(client) {
  const { rows } = await client.query(
    `UPDATE public.incidents i SET reminded_at = now() WHERE ${OPEN} AND i.severity IN ('P0', 'P1') AND i.updated_at < now() - CASE i.severity WHEN 'P0' THEN interval '1 hour' ELSE interval '4 hours' END AND (i.reminded_at IS NULL OR i.reminded_at < now() - interval '1 day')
     RETURNING i.id, i.number, i.severity, i.owner_id`);
  for (const incident of rows) {
    await notify(client, { to: incident.owner_id || await idsWithRole(client, ['FOUNDER', 'ADMIN']), kind: 'incidents', type: 'INCIDENT_OVERDUE', title: `INC-${incident.number} needs an update`, message: `This ${incident.severity} incident is open and had no update for hours.`, link: incidentLink(incident.id), referenceId: incident.id });
  }
  return rows.length;
}
/** Figures for the page. Times only of incidents the person can see. */
export async function incidentFigures(user) {
  const [row] = await readAs(user, (run) => run(
    `SELECT (count(*) FILTER (WHERE ${OPEN}))::int AS open, (count(*) FILTER (WHERE ${OPEN} AND i.severity IN ('P0', 'P1')))::int AS critical, (count(*) FILTER (WHERE i.detected_at > now() - interval '30 days'))::int AS "last30Days",
       round(extract(epoch FROM avg(i.resolved_at - i.detected_at) FILTER (WHERE i.resolved_at > now() - interval '90 days')) / 60)::int AS "minutesToResolve" FROM public.incidents i`));
  return { ...row, canAssign: isManager(user), seesSecurity: isLeader(user) };
}
