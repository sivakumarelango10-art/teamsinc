/** What the newer modules share: roles, notifications, the record of who did what, files and workspace settings. */
import { query, readAs } from '../db.js';
import { readIds, readText } from '../utils/fields.js';
import { httpError } from '../utils/httpError.js';

export const isManager = (user) => ['FOUNDER', 'ADMIN'].includes(user.role);
export const isLeader = (user) => ['FOUNDER', 'ADMIN', 'FOUNDING_ADVISOR'].includes(user.role);
export const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];

/** SQL for a person as the pages show them. */
export const person = (alias) => `CASE WHEN ${alias}.id IS NULL THEN NULL ELSE json_build_object('id', ${alias}.id, 'full_name', ${alias}.full_name, 'avatar_url', ${alias}.avatar_url) END`;

/** Kinds of notification that people can turn off under Settings. */
export const NOTIFICATION_KINDS = ['requests', 'leave', 'time', 'capacity', 'knowledge', 'goals', 'meetings', 'incidents', 'recognition', 'automation', 'lifecycle', 'clients', 'learning', 'expenses'];

/**
 * Tells people something in the bell, inside a transaction of the caller. Skips the sender, deactivated accounts and
 * people who turned this kind off. `link` is a page of the app.
 */
export async function notify(client, { to, from = null, kind, type, title, message, link, referenceId = null }) {
  const recipients = [...new Set([to].flat().filter(Boolean))];
  if (!recipients.length) return 0;
  const { rows } = await client.query(
    `INSERT INTO public.collaboration_notifications (recipient_id, sender_id, type, title, message, reference_id, metadata)
     SELECT p.id, $2, $3, $4, $5, $6, jsonb_build_object('link', $7::text, 'kind', $8::text)
     FROM public.profiles p LEFT JOIN public.user_settings s ON s.profile_id = p.id
     WHERE p.id = ANY($1::uuid[]) AND p.is_active AND p.id IS DISTINCT FROM $2::uuid AND COALESCE(s.notification_preferences->>$8::text, 'true') <> 'false'
     RETURNING id`,
    [recipients, from, type, title.slice(0, 200), message.slice(0, 500), referenceId, link, kind]);
  return rows.length;
}

/** The active people with one of these roles. */
export const idsWithRole = async (client, roles) => (await client.query('SELECT id FROM public.profiles WHERE role = ANY($1) AND is_active', [roles])).rows.map(({ id }) => id);

/** Keeps who did what. `user` is null for the system itself. */
export const record = (client, user, action, entityType, entityId, detail = {}) => client.query(
  'INSERT INTO public.workspace_audit (actor_id, actor_kind, action, entity_type, entity_id, detail) VALUES ($1, $2, $3, $4, $5, $6)',
  [user?.id || null, user?.actorKind || (user ? 'PERSON' : 'SYSTEM'), action, entityType, entityId, JSON.stringify(detail)]);

/** What happened to a record. The caller has checked that the person may see the record. */
export const historyOf = async (entityType, entityId) => (await query(
  `SELECT a.id::int, a.action, a.actor_kind AS "actorKind", a.detail, a.created_at AS "at", ${person('p')} AS actor
   FROM public.workspace_audit a LEFT JOIN public.profiles p ON p.id = a.actor_id WHERE a.entity_type = $1 AND a.entity_id = $2 ORDER BY a.id`, [entityType, entityId])).rows;

/** Whether the person manages a department this member is in. */
export const managesPerson = async (client, user, memberId) => (await client.query(
  'SELECT 1 FROM public.department_members m JOIN public.departments d ON d.id = m.department_id WHERE d.manager_id = $1 AND m.user_id = $2 LIMIT 1', [user.id, memberId])).rows.length > 0;

/** Everybody can see that a project exists. Its work belongs to the team, the owner and the leadership (as in 029). */
export const isInProject = async (client, user, projectId) => isLeader(user) || (await client.query(
  'SELECT 1 FROM public.projects x WHERE x.id = $1 AND (x.owner_id = $2 OR EXISTS (SELECT 1 FROM public.project_members m WHERE m.project_id = x.id AND m.user_id = $2))', [projectId, user.id])).rows.length > 0;

/** The people a person may see figures of: everybody for the leadership, their departments for managers, always themselves. */
export async function visiblePeople(user) {
  const { rows } = await query(
    `SELECT p.id, p.full_name, p.avatar_url, p.role, p.id = $1 AS "isMe",
       COALESCE((SELECT json_agg(json_build_object('id', d.id, 'name', d.name) ORDER BY d.name) FROM public.department_members m JOIN public.departments d ON d.id = m.department_id WHERE m.user_id = p.id), '[]') AS departments
     FROM public.profiles p
     WHERE p.is_active AND ($2 OR p.id = $1 OR EXISTS (SELECT 1 FROM public.department_members m JOIN public.departments d ON d.id = m.department_id WHERE m.user_id = p.id AND d.manager_id = $1))
     ORDER BY p.full_name`, [user.id, isLeader(user)]);
  return rows;
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------
const MAX_FILES = 10;

/** Connects uploaded files with a record. Only files the person uploaded themselves and that belong to nothing yet. */
export async function attachFiles(client, user, entityType, entityId, files) {
  if (!Array.isArray(files) || !files.length) return;
  if (files.length > MAX_FILES) throw httpError(400, `At most ${MAX_FILES} files at once.`);
  for (const { path, name } of files) {
    const cleanName = readText(name, 'The file name', { max: 255, required: true });
    const { rows } = await client.query(
      `INSERT INTO public.workspace_files (entity_type, entity_id, path, name, size, type, owner_id)
       SELECT $1, $2, o.name, $4, COALESCE((o.metadata->>'size')::bigint, 0), COALESCE(o.metadata->>'mimetype', 'application/octet-stream'), $5
       FROM storage.objects o WHERE o.bucket_id = 'workspace-files' AND o.name = $3 AND split_part(o.name, '/', 1) = $6
       ON CONFLICT (path) DO NOTHING RETURNING id`, [entityType, entityId, path, cleanName, user.id, user.auth_user_id]);
    if (!rows.length) throw httpError(400, `"${cleanName}" was not uploaded. Please add it again.`);
  }
}

export const FILES_OF = (entityType, idColumn) => `COALESCE((SELECT json_agg(json_build_object('id', f.id, 'path', f.path, 'name', f.name, 'size', f.size, 'type', f.type, 'ownerId', f.owner_id) ORDER BY f.created_at)
  FROM public.workspace_files f WHERE f.entity_type = '${entityType}' AND f.entity_id = ${idColumn}), '[]')`;

/** The person's own app removes the files that a deletion of the server queued. */
export const claimQueuedFiles = (client, user) => client.query(
  "UPDATE private.storage_cleanup_queue SET requested_by = $1 WHERE requested_by IS NULL AND bucket_id = 'workspace-files' AND queued_at >= now()", [user.id]);

// ---------------------------------------------------------------------------
// Settings of the workspace
// ---------------------------------------------------------------------------
/** Inside a transaction, pass its client: a second connection for the same request could wait for the first one forever. */
export const getWorkspaceSettings = async (client = { query }) => (await client.query('SELECT timezone, severity_labels AS "severityLabels" FROM public.workspace_settings')).rows[0];

export async function saveWorkspaceSettings(user, input) {
  if (!isManager(user)) throw httpError(403, 'Only the Founder and Admins can change the workspace settings.');
  const current = await getWorkspaceSettings();
  const timezone = input.timezone === undefined ? current.timezone : readText(input.timezone, 'Time zone', { required: true, max: 60 });
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
  } catch {
    throw httpError(400, 'This time zone does not exist.');
  }
  const labels = input.severityLabels === undefined ? current.severityLabels
    : Object.fromEntries(['P0', 'P1', 'P2', 'P3'].map((key) => [key, readText(input.severityLabels?.[key], `The name of ${key}`, { required: true, max: 40 })]));
  await query('UPDATE public.workspace_settings SET timezone = $1, severity_labels = $2, updated_by = $3, updated_at = now()', [timezone, JSON.stringify(labels), user.id]);
  return getWorkspaceSettings();
}

export async function saveNotificationPreferences(user, input) {
  const preferences = Object.fromEntries(NOTIFICATION_KINDS.filter((kind) => input?.[kind] === false).map((kind) => [kind, false]));
  await query(
    `INSERT INTO public.user_settings (profile_id, notification_preferences) VALUES ($1, $2)
     ON CONFLICT (profile_id) DO UPDATE SET notification_preferences = EXCLUDED.notification_preferences, updated_at = now()`, [user.id, JSON.stringify(preferences)]);
  return preferences;
}

/** One row by id through row security, or a 404 that does not tell whether it exists. */
export async function findVisible(user, sql, id, what) {
  const [row] = await readAs(user, (run) => run(sql, [readIds([id], what)[0]]));
  if (!row) throw httpError(404, `This ${what} does not exist or you do not have access to it.`);
  return row;
}

