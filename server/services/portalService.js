/**
 * The portal of the clients. `me` is a contact of a client from requireClientAuth, never a member of the workspace.
 * Every statement names the client of the session, and only words written for the client leave from here: no project
 * names, tasks, statuses, deals, notes or people besides those who look after the client.
 */
import { query, transaction } from '../db.js';
import { readChoice, readId, readText } from '../utils/fields.js';
import { httpError } from '../utils/httpError.js';
import { clientLink, peopleOf, sharedWith } from './clientService.js';
import { notify } from './workspaceService.js';

/** What a client sees. The team uses the same for its preview, so both are always the same. */
export async function portalOf(clientId) {
  const { rows: projects } = await query('SELECT project_id AS id, title, summary, deliver_on::text AS "deliverOn" FROM public.client_projects WHERE client_id = $1 AND is_shared ORDER BY created_at', [clientId]);
  const { rows: requests } = await query(
    `SELECT r.id, r.number, r.title, r.description, r.status, r.created_at AS "createdAt", k.full_name AS "contactName", CASE WHEN p.is_shared THEN r.project_id END AS "projectId"
     FROM public.client_requests r LEFT JOIN public.client_contacts k ON k.id = r.contact_id LEFT JOIN public.client_projects p ON p.client_id = r.client_id AND p.project_id = r.project_id WHERE r.client_id = $1 ORDER BY r.created_at DESC LIMIT 200`, [clientId]);
  const { rows: people } = await query(
    `SELECT p.full_name AS name, p.id = c.owner_id AS "isOwner" FROM public.clients c JOIN public.profiles p ON p.is_active AND (p.id = c.owner_id OR EXISTS (SELECT 1 FROM public.client_team m WHERE m.client_id = c.id AND m.profile_id = p.id))
     WHERE c.id = $1 ORDER BY 2 DESC, 1`, [clientId]);
  const { items, messages } = await sharedWith(clientId, { onlyVisible: true });
  const withoutOwner = items.map((item) => ({ ...item, files: item.files.map(({ id, path, name, size, type }) => ({ id, path, name, size, type })) }));
  return { projects, requests, people, messages, items: withoutOwner };
}

/** `since` is the last visit before today's, so the page can mark what is new. */
export async function openPortal(me) {
  const { rows: [{ since }] } = await query(
    `UPDATE public.client_accounts a SET last_seen_at = now() FROM (SELECT contact_id, last_seen_at FROM public.client_accounts WHERE contact_id = $1) old WHERE a.contact_id = old.contact_id RETURNING old.last_seen_at AS since`, [me.contactId]);
  return { me: { name: me.name, email: me.email, clientName: me.clientName }, since, ...await portalOf(me.clientId) };
}

/** Writes with the client's name in the audit and tells those who look after the client. */
async function act(me, action, detail, notice, run) {
  await transaction(async (client) => {
    await run(client);
    await client.query("INSERT INTO public.workspace_audit (actor_kind, action, entity_type, entity_id, detail) VALUES ('CLIENT', $1, 'client', $2, $3)", [action, me.clientId, JSON.stringify({ ...detail, contact: me.name })]);
    await notify(client, { to: await peopleOf(client, me.clientId), kind: 'clients', referenceId: me.clientId, ...notice });
  });
  return portalOf(me.clientId);
}
const requireShared = async (client, me, projectId) => {
  if (projectId && !(await client.query('SELECT 1 FROM public.client_projects WHERE client_id = $1 AND project_id = $2 AND is_shared', [me.clientId, projectId])).rows.length) throw httpError(404, 'This project does not exist.');
};

export function sendRequest(me, input) {
  const title = readText(input.title, 'The title', { required: true, max: 200 });
  if (title.length < 2) throw httpError(400, 'The title must have at least 2 characters.');
  const values = [me.clientId, readId(input.projectId, 'The project'), me.contactId, title, readText(input.description, 'The description', { max: 8000 })];
  return act(me, 'client.request_sent', { title }, { type: 'CLIENT_REQUEST', title: `${me.clientName}: new request`, message: title, link: clientLink(me.clientId, 'portal') }, async (client) => {
    await requireShared(client, me, values[1]);
    await client.query('INSERT INTO public.client_requests (client_id, project_id, contact_id, title, description) VALUES ($1, $2, $3, $4, $5)', values);
  });
}

export function sendMessage(me, input) {
  const body = readText(input.body, 'The message', { required: true });
  const requestId = readId(input.requestId, 'The request');
  return act(me, 'client.message_sent', {}, { type: 'CLIENT_MESSAGE', title: `${me.name}, ${me.clientName}`, message: body, link: clientLink(me.clientId, 'portal') }, async (client) => {
    if (requestId && !(await client.query('SELECT 1 FROM public.client_requests WHERE id = $1 AND client_id = $2', [requestId, me.clientId])).rows.length) throw httpError(404, 'This request does not exist.');
    await client.query('INSERT INTO public.client_messages (client_id, request_id, contact_id, is_from_client, body) VALUES ($1, $2, $3, true, $4)', [me.clientId, requestId, me.contactId, body]);
  });
}

/** Accepts a milestone or deliverable, or says what has to change. Once, until the team asks again. */
export async function reviewItem(me, itemId, input) {
  const review = readChoice(input.review, ['ACCEPTED', 'CHANGES'], 'The answer');
  const feedback = readText(input.feedback, 'What should change', { required: review === 'CHANGES' });
  const id = readId(itemId, 'The entry', { required: true });
  const { rows: [item] } = await query('SELECT i.title FROM public.client_items i LEFT JOIN public.client_projects p ON p.client_id = i.client_id AND p.project_id = i.project_id WHERE i.id = $1 AND i.client_id = $2 AND (i.project_id IS NULL OR p.is_shared)', [id, me.clientId]);
  if (!item) throw httpError(404, 'This entry does not exist any more.');
  const accepted = review === 'ACCEPTED';
  return act(me, accepted ? 'client.accepted' : 'client.wants_changes', { title: item.title, feedback: feedback.slice(0, 500) },
    { type: 'CLIENT_REVIEW', title: `${me.clientName} ${accepted ? 'accepted' : 'wants changes to'} "${item.title}"`, message: feedback || `Answered by ${me.name}`, link: clientLink(me.clientId, 'portal') }, async (client) => {
      const { rowCount } = await client.query("UPDATE public.client_items SET review = $2, feedback = $3, reviewed_by = $4, reviewed_at = now() WHERE id = $1 AND review = 'ASKED'", [id, review, feedback, me.contactId]);
      if (!rowCount) throw httpError(409, 'This was answered already, or no answer is needed any more.');
    });
}
