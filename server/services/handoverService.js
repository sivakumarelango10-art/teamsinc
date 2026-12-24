/** What a person who leaves still looks after, who takes it over, and the end of their access. */
import { transaction, writeAs } from '../db.js';
import { getRolePath } from '../../src/utils/roles.js';
import { readChoice, readId, readIds } from '../utils/fields.js';
import { httpError } from '../utils/httpError.js';
import { removeConnection } from './connectorService.js';
import { notify, record } from './workspaceService.js';

const OPEN_TASK = "x.status NOT IN ('COMPLETED', 'CANCELLED')";
/** Every kind of work with an owner. `title` and `isOpen` are SQL about the row x, `link` is where the new owner finds it. */
const WORK = {
  tasks: { table: 'tasks', owner: 'assigned_to', title: 'x.title', isOpen: OPEN_TASK, noun: 'task', link: (role) => getRolePath(role, 'tasks') },
  projects: { table: 'projects', owner: 'owner_id', title: 'x.name', isOpen: "x.status NOT IN ('COMPLETED', 'CANCELLED')", noun: 'project', link: () => '/projects' },
  departments: { table: 'departments', owner: 'manager_id', title: 'x.name', isOpen: 'true', noun: 'department', link: () => '/requests' },
  goals: { table: 'goals', owner: 'owner_id', title: 'x.title', isOpen: "x.status = 'ACTIVE'", noun: 'goal', link: () => '/goals' },
  articles: { table: 'kb_articles', owner: 'owner_id', title: 'x.title', isOpen: 'NOT x.is_archived', noun: 'article', link: () => '/knowledge' },
  incidents: { table: 'incidents', owner: 'owner_id', title: 'x.title', isOpen: "x.status NOT IN ('RESOLVED', 'CLOSED')", noun: 'incident', link: () => '/incidents' },
  clients: { table: 'clients', owner: 'owner_id', title: 'x.name', isOpen: "x.status <> 'FORMER'", noun: 'client', link: () => '/clients' },
  paths: { table: 'learning_paths', owner: 'owner_id', title: 'x.title', isOpen: 'x.is_shared', noun: 'learning path', link: () => '/skills?tab=learning' },
  bugs: { table: 'bug_reports', owner: 'assigned_to', title: 'x.title', isOpen: "x.status IN ('OPEN', 'IN_PROGRESS')", noun: 'bug report', link: (role) => getRolePath(role, 'bugs') },
  tickets: { table: 'tickets', owner: 'assigned_to', title: 'x.title', isOpen: "x.status NOT IN ('RESOLVED', 'CLOSED', 'REJECTED')", noun: 'ticket', link: (role) => getRolePath(role, 'dashboard') }
};
// The app writes these itself, with the rights of the person. The others have no write rights for browsers.
const AS_PERSON = ['tasks', 'projects', 'departments'];

/** { tasks: [{ id, title }], … } of everything that still belongs to the person. */
export async function openWork(client, profileId) {
  const found = {};
  // One after the other: inside a transaction there is one connection.
  for (const [kind, { table, owner, title, isOpen }] of Object.entries(WORK)) {
    found[kind] = (await client.query(`SELECT x.id, ${title} AS title FROM public.${table} x WHERE x.${owner} = $1 AND ${isOpen} ORDER BY 2 LIMIT 500`, [profileId])).rows;
  }
  return found;
}

/** Ways into the workspace and to other services that are still open. */
export async function openAccess(client, profileId) {
  const { rows: [access] } = await client.query(
    `SELECT p.is_active AS "isActive",
       COALESCE((SELECT json_agg(json_build_object('id', i.id, 'provider', i.provider, 'account', i.account, 'scope', i.scope) ORDER BY i.provider) FROM public.integrations i WHERE i.owner_id = p.id), '[]') AS connections,
       (SELECT count(*)::int FROM public.ai_keys k WHERE k.profile_id = p.id) AS "aiKeys",
       (SELECT count(*)::int FROM public.push_subscriptions s WHERE s.user_id = p.id) AS devices,
       (SELECT count(*)::int FROM public.workflows w WHERE w.owner_id = p.id AND w.status = 'ACTIVE') AS automations
     FROM public.profiles p WHERE p.id = $1`, [profileId]);
  return access ? { ...access, isOpen: access.isActive || access.connections.length > 0 || access.aiKeys + access.devices + access.automations > 0 } : { isOpen: false, isActive: false, connections: [], aiKeys: 0, devices: 0, automations: 0 };
}

/** Gives work to somebody else. Without `ids` everything of this kind goes. The caller checked the rights. */
export async function handOver(user, journey, input) {
  const kind = readChoice(input.kind, Object.keys(WORK), 'The kind of work');
  const toId = readId(input.toId, 'The person who takes over', { required: true });
  const ids = readIds(input.ids, 'The work', { max: 500 });
  if (toId === journey.person.id) throw httpError(400, 'Choose somebody else: this person is leaving.');
  const { table, owner, isOpen, noun, link } = WORK[kind];
  return transaction(async (client) => {
    const { rows: [target] } = await client.query('SELECT id, full_name, role FROM public.profiles WHERE id = $1 AND is_active FOR SHARE', [toId]);
    if (!target) throw httpError(400, 'This person does not have an active account.');
    const { rows } = await client.query(`SELECT x.id FROM public.${table} x WHERE x.${owner} = $1 AND ${isOpen} AND (cardinality($2::uuid[]) = 0 OR x.id = ANY($2)) FOR UPDATE`, [journey.person.id, ids]);
    if (!rows.length) throw httpError(409, `There is no open ${noun} to hand over any more.`);
    const found = rows.map(({ id }) => id);
    const sql = `UPDATE public.${table} SET ${owner} = $1 WHERE id = ANY($2) RETURNING id`;
    const changed = AS_PERSON.includes(kind) ? await writeAs(client, user, (run) => run(sql, [toId, found])) : (await client.query(sql, [toId, found])).rows;
    if (changed.length !== found.length) throw httpError(403, `You are not allowed to give away every ${noun}.`);
    if (kind === 'tasks') {
      await client.query("UPDATE public.task_transfers SET status = 'CANCELLED', resolved_at = now() WHERE task_id = ANY($1) AND status = 'PENDING'", [found]);
      await client.query("INSERT INTO public.task_transfer_history (task_id, from_user_id, to_user_id, action, reason, performed_by) SELECT unnest($1::uuid[]), $2, $3, 'TRANSFERRED', 'Leaves the workspace', $4", [found, journey.person.id, toId, user.id]);
    }
    await record(client, user, 'journey.handed_over', 'journey', journey.id, { kind, count: found.length, to: target.full_name });
    await notify(client, { to: toId, from: user.id, kind: 'lifecycle', type: 'WORK_HANDED_OVER', title: 'Work was handed over to you', message: `${journey.fullName} leaves. You take over ${found.length} ${noun}${found.length === 1 ? '' : 's'}.`, link: link(target.role), referenceId: journey.id });
    return found.length;
  });
}

/**
 * Ends the access: the account, connected services, AI keys, devices and automations. The account comes first, so nothing
 * new can be opened meanwhile. A service that does not answer is named: the access has to be withdrawn there by hand.
 */
export async function endAccess(user, journey) {
  if (journey.person.id === user.id) throw httpError(403, 'Somebody else has to end your access.');
  const { connections } = await transaction(async (client) => {
    const { rows: [{ role }] } = await client.query('SELECT role FROM public.profiles WHERE id = $1 FOR UPDATE', [journey.person.id]);
    if (role === 'FOUNDER' && user.role !== 'FOUNDER') throw httpError(403, 'Only a Founder can close the account of a Founder.');
    const access = await openAccess(client, journey.person.id);
    if (access.isActive) {
      const [changed] = await writeAs(client, user, (run) => run('UPDATE public.profiles SET is_active = false WHERE id = $1 RETURNING id', [journey.person.id]));
      if (!changed) throw httpError(403, 'You are not allowed to deactivate this account.');
    }
    await client.query("UPDATE public.workflows SET status = 'PAUSED', paused_reason = 'The owner left the workspace.', updated_at = now() WHERE owner_id = $1 AND status = 'ACTIVE'", [journey.person.id]);
    await client.query('DELETE FROM public.ai_keys WHERE profile_id = $1', [journey.person.id]);
    await client.query('DELETE FROM public.push_subscriptions WHERE user_id = $1', [journey.person.id]);
    await client.query('UPDATE public.journeys SET access_ended_at = COALESCE(access_ended_at, now()), updated_at = now() WHERE id = $1', [journey.id]);
    await record(client, user, 'journey.access_ended', 'journey', journey.id, { connections: access.connections.map(({ provider }) => provider), aiKeys: access.aiKeys, automations: access.automations });
    return access;
  });
  const notWithdrawn = [];
  for (const connection of connections) {
    const { isRevoked, reason } = await removeConnection(user, connection);
    if (!isRevoked && reason === 'failed') notWithdrawn.push(connection.provider);
  }
  return { notWithdrawn };
}

/** What still speaks against completing it, in words. Empty when everything is settled. */
export async function openPoints(client, profileId) {
  if (!profileId) return [];
  const points = [];
  for (const [kind, rows] of Object.entries(await openWork(client, profileId))) if (rows.length) points.push(`${rows.length} ${WORK[kind].noun}${rows.length === 1 ? '' : 's'} without a new owner`);
  const { rows: [{ count }] } = await client.query('SELECT count(*)::int FROM public.assets WHERE holder_id = $1', [profileId]);
  if (count) points.push(`${count} ${count === 1 ? 'piece' : 'pieces'} of equipment not returned`);
  if ((await openAccess(client, profileId)).isOpen) points.push('access that has not ended');
  return points;
}
