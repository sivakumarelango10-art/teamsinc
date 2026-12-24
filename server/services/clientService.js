/** Clients, deals and what is shared with a client. Who reads which client is decided in the database (051); the portal itself is portalService.js. */
import { query, readAs, transaction } from '../db.js';
import { CLIENT_KINDS, CLIENT_STATUSES, CLOSED_STAGES, ITEM_KINDS, NOTE_KINDS, REQUEST_STATUSES, REVIEWED_KINDS, STAGES } from '../../src/utils/clients.js';
import { readChoice, readDay, readId, readIds, readNumber, readText } from '../utils/fields.js';
import { httpError } from '../utils/httpError.js';
import { createTask } from './meetingRoomService.js';
import { attachFiles, claimQueuedFiles, FILES_OF, getWorkspaceSettings, historyOf, isInProject, isManager, notify, person, record } from './workspaceService.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NOT_FOUND = 'This client does not exist or you do not have access to it.';
export const clientLink = (id, tab) => `/clients?client=${id}${tab ? `&view=${tab}` : ''}`;
const keys = Object.keys;

/** Whoever looks after a client: the owner and the team. */
export const peopleOf = async (client, id) => (await client.query('SELECT owner_id AS id FROM public.clients WHERE id = $1 AND owner_id IS NOT NULL UNION SELECT profile_id FROM public.client_team WHERE client_id = $1', [id])).rows.map((row) => row.id);

/** The client when the person may work with it. `asOwner` is for what leaves the workspace and for who belongs to the client. */
export async function requireClient(user, id, { asOwner = false } = {}) {
  const [found] = await readAs(user, (run) => run('SELECT id, name, status, owner_id AS "ownerId" FROM public.clients WHERE id = $1', [readId(id, 'The client', { required: true })]));
  if (!found) throw httpError(404, NOT_FOUND);
  if (asOwner && !isManager(user) && found.ownerId !== user.id) throw httpError(403, 'Only the owner of this client, the Founder and Admins can do this.');
  return found;
}
const requireManager = (user, message) => { if (!isManager(user)) throw httpError(403, message); };

/** An id out of the request has to belong to this client. */
async function belongs(client, table, id, clientId, what) {
  if (id && !(await client.query(`SELECT 1 FROM public.${table} WHERE id = $1 AND client_id = $2`, [id, clientId])).rows.length) throw httpError(404, `This ${what} does not belong to the client.`);
  return id;
}
async function requireActive(client, ids) {
  const wanted = [...new Set(ids.filter(Boolean))];
  if (wanted.length && (await client.query('SELECT 1 FROM public.profiles WHERE id = ANY($1) AND is_active', [wanted])).rows.length < wanted.length) throw httpError(400, 'One of these people is not active any more.');
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------
const DEALS = `SELECT d.id, d.client_id AS "clientId", c.name AS "clientName", d.contact_id AS "contactId", d.title, d.description, d.source, d.stage, d.value::float8 AS value, d.currency, d.close_on::text AS "closeOn", d.deliver_on::text AS "deliverOn",
    d.lost_reason AS "lostReason", d.stage_since AS "stageSince", d.closed_at AS "closedAt", d.project_id AS "projectId", x.name AS "projectName", ${person('o')} AS owner
  FROM public.client_deals d JOIN public.clients c ON c.id = d.client_id LEFT JOIN public.projects x ON x.id = d.project_id LEFT JOIN public.profiles o ON o.id = d.owner_id`;
const NOTES = `SELECT n.id, n.client_id AS "clientId", c.name AS "clientName", n.deal_id AS "dealId", d.title AS "dealTitle", k.full_name AS "contactName", n.kind, n.body, n.happened_at AS "happenedAt", n.follow_up_on::text AS "followUpOn", n.followed_up_at AS "followedUpAt", ${person('a')} AS author, ${person('f')} AS "followUpBy"
  FROM public.client_notes n JOIN public.clients c ON c.id = n.client_id LEFT JOIN public.client_deals d ON d.id = n.deal_id LEFT JOIN public.client_contacts k ON k.id = n.contact_id LEFT JOIN public.profiles a ON a.id = n.author_id LEFT JOIN public.profiles f ON f.id = n.follow_up_by`;
const REQUESTS = `SELECT r.id, r.number, r.client_id AS "clientId", c.name AS "clientName", r.title, r.description, r.status, r.task_id AS "taskId", r.created_at AS "createdAt", k.full_name AS "contactName", s.title AS "projectTitle"
  FROM public.client_requests r JOIN public.clients c ON c.id = r.client_id LEFT JOIN public.client_contacts k ON k.id = r.contact_id LEFT JOIN public.client_projects s ON s.client_id = r.client_id AND s.project_id = r.project_id`;

/** Everything the pages of the pipeline need: open deals, those decided in the last 90 days, follow-ups and open requests. */
export const getOverview = (user) => readAs(user, async (run) => {
  const clients = await run(
    `SELECT c.id, c.name, c.kind, c.status, c.industry, ${person('o')} AS owner, (SELECT max(n.happened_at) FROM public.client_notes n WHERE n.client_id = c.id) AS "lastContactAt",
       (SELECT count(*)::int FROM public.client_deals d WHERE d.client_id = c.id AND d.closed_at IS NULL) AS "openDeals", (SELECT count(*)::int FROM public.client_projects p WHERE p.client_id = c.id) AS projects
     FROM public.clients c LEFT JOIN public.profiles o ON o.id = c.owner_id ORDER BY c.name LIMIT 1000`);
  const deals = await run(`${DEALS} WHERE d.closed_at IS NULL OR d.closed_at > now() - interval '90 days' ORDER BY d.close_on NULLS LAST, d.created_at LIMIT 1000`);
  const followUps = await run(`${NOTES} WHERE n.follow_up_on IS NOT NULL AND n.followed_up_at IS NULL ORDER BY n.follow_up_on LIMIT 200`);
  const requests = await run(`${REQUESTS} WHERE r.status IN ('NEW', 'IN_PROGRESS') ORDER BY r.created_at LIMIT 200`);
  return { clients, deals, followUps, requests, canManage: isManager(user) };
});

export async function getClient(user, id) {
  await requireClient(user, id);
  const found = await readAs(user, async (run) => {
    const [client] = await run(
      `SELECT c.id, c.name, c.kind, c.status, c.website, c.industry, c.address, c.notes, c.created_at AS "createdAt", ${person('o')} AS owner,
         COALESCE((SELECT json_agg(${person('p')} ORDER BY p.full_name) FROM public.client_team m JOIN public.profiles p ON p.id = m.profile_id WHERE m.client_id = c.id), '[]') AS team
       FROM public.clients c LEFT JOIN public.profiles o ON o.id = c.owner_id WHERE c.id = $1`, [id]);
    const contacts = await run(
      `SELECT k.id, k.full_name AS "fullName", k.position, k.email, k.phone, CASE WHEN a.contact_id IS NULL THEN NULL ELSE json_build_object('email', a.email, 'isActive', a.is_active, 'hasSignedIn', a.auth_user_id IS NOT NULL, 'lastSeenAt', a.last_seen_at) END AS access
       FROM public.client_contacts k LEFT JOIN public.client_accounts a ON a.contact_id = k.id WHERE k.client_id = $1 ORDER BY k.full_name`, [id]);
    const deals = await run(`${DEALS} WHERE d.client_id = $1 ORDER BY (d.closed_at IS NOT NULL), d.created_at DESC`, [id]);
    const entries = await run(`${NOTES} WHERE n.client_id = $1 ORDER BY n.happened_at DESC LIMIT 200`, [id]);
    const projects = await run(
      `SELECT s.project_id AS id, x.name, x.status, s.title, s.summary, s.deliver_on::text AS "deliverOn", s.is_shared AS "isShared",
         COALESCE((SELECT json_agg(json_build_object('id', m.id, 'title', m.title, 'dueOn', m.due_date) ORDER BY m.sort_order, m.due_date) FROM public.project_milestones m WHERE m.project_id = x.id), '[]') AS milestones
       FROM public.client_projects s JOIN public.projects x ON x.id = s.project_id WHERE s.client_id = $1 ORDER BY s.created_at`, [id]);
    const requests = await run(`${REQUESTS} WHERE r.client_id = $1 ORDER BY (r.status IN ('DONE', 'DECLINED')), r.created_at DESC LIMIT 200`, [id]);
    return { ...client, contacts, deals, entries, projects, requests };
  });
  const canShare = isManager(user) || found.owner?.id === user.id;
  return { ...found, ...await sharedWith(id), canShare, canManage: isManager(user), history: await historyOf('client', id) };
}

/** What has left the workspace: items and messages. The caller has checked who asks. `onlyVisible` leaves out what is not shared at the moment. */
export async function sharedWith(id, { onlyVisible = false } = {}) {
  const { rows: items } = await query(
    `SELECT i.id, i.project_id AS "projectId", i.kind, i.title, i.body, i.percent, i.due_on::text AS "dueOn", i.review, i.feedback, i.reviewed_at AS "reviewedAt", k.full_name AS "reviewedBy", i.shared_at AS "sharedAt", ${FILES_OF('client_item', 'i.id')} AS files${onlyVisible ? '' : ', i.milestone_id AS "milestoneId"'}
     FROM public.client_items i LEFT JOIN public.client_contacts k ON k.id = i.reviewed_by LEFT JOIN public.client_projects p ON p.client_id = i.client_id AND p.project_id = i.project_id
     WHERE i.client_id = $1 AND (NOT $2 OR i.project_id IS NULL OR p.is_shared) ORDER BY i.shared_at DESC LIMIT 500`, [id, onlyVisible]);
  const { rows: messages } = await query(
    `SELECT * FROM (SELECT m.id, m.request_id AS "requestId", m.is_from_client AS "isFromClient", m.body, m.created_at AS "at", COALESCE(p.full_name, k.full_name, 'Somebody') AS name
     FROM public.client_messages m LEFT JOIN public.profiles p ON p.id = m.author_id LEFT JOIN public.client_contacts k ON k.id = m.contact_id WHERE m.client_id = $1 ORDER BY m.created_at DESC LIMIT 300) latest ORDER BY "at"`, [id]);
  return { items, messages };
}

// ---------------------------------------------------------------------------
// Clients, their people and contacts
// ---------------------------------------------------------------------------
function readClient(input) {
  const name = readText(input.name, 'The name', { required: true, max: 160 });
  const website = readText(input.website, 'The website', { max: 300 });
  if (name.length < 2) throw httpError(400, 'The name must have at least 2 characters.');
  // It becomes a link on the page.
  if (website && !/^https?:\/\/[^\s]+$/i.test(website)) throw httpError(400, 'The website must start with https:// or http://.');
  return [name, readChoice(input.kind, keys(CLIENT_KINDS), 'The kind', 'COMPANY'), readChoice(input.status, keys(CLIENT_STATUSES), 'The status', 'PROSPECT'), website,
    readText(input.industry, 'The industry', { max: 120 }), readText(input.address, 'The address', { max: 500 }), readText(input.notes, 'The notes', { max: 8000 })];
}
const once = (name) => async (run) => {
  try {
    return await run();
  } catch (err) {
    if (err.code === '23505' && String(err.constraint || err.message).includes('idx_clients_name')) throw httpError(409, `There is already a client called "${name}". If you cannot see it, ask an Admin to add you.`);
    throw err;
  }
};

/** Whoever adds a client looks after it. An enquiry can come along with it. */
export async function createClient(user, input) {
  const values = readClient(input);
  const contact = input.contact?.fullName ? readContact(input.contact) : null;
  const deal = input.deal?.title ? readDeal(input.deal) : null;
  const id = await once(values[0])(() => transaction(async (client) => {
    const { rows: [saved] } = await client.query('INSERT INTO public.clients (name, kind, status, website, industry, address, notes, owner_id, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8) RETURNING id', [...values, user.id]);
    await record(client, user, 'client.created', 'client', saved.id, { name: values[0] });
    const contactId = contact && await insertContact(client, saved.id, contact);
    if (deal) await insertDeal(client, user, saved.id, { ...deal, contactId, ownerId: user.id });
    return saved.id;
  }));
  return getClient(user, id);
}

export async function saveClient(user, id, input) {
  await requireClient(user, id);
  const values = readClient(input);
  await once(values[0])(() => transaction(async (client) => {
    await client.query('UPDATE public.clients SET name = $2, kind = $3, status = $4, website = $5, industry = $6, address = $7, notes = $8, updated_at = now() WHERE id = $1', [id, ...values]);
    await record(client, user, 'client.changed', 'client', id);
  }));
  return getClient(user, id);
}

/** Who looks after a client and so reads all of it. */
export async function setTeam(user, id, input) {
  const before = await requireClient(user, id, { asOwner: true });
  const ownerId = readId(input.ownerId, 'The owner', { required: true });
  const members = readIds(input.memberIds, 'The team', { max: 30 }).filter((member) => member !== ownerId);
  await transaction(async (client) => {
    await requireActive(client, [ownerId, ...members]);
    const earlier = await peopleOf(client, id);
    await client.query('UPDATE public.clients SET owner_id = $2, updated_at = now() WHERE id = $1', [id, ownerId]);
    await client.query('DELETE FROM public.client_team WHERE client_id = $1 AND profile_id <> ALL($2)', [id, members]);
    await client.query('INSERT INTO public.client_team (client_id, profile_id) SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING', [id, members]);
    await notify(client, { to: [ownerId, ...members].filter((one) => !earlier.includes(one)), from: user.id, kind: 'clients', type: 'CLIENT_ASSIGNED', title: 'A client for you', message: `You look after ${before.name} now.`, link: clientLink(id), referenceId: id });
    await record(client, user, 'client.team', 'client', id, { people: members.length + 1 });
  });
  // Somebody can hand a client over completely.
  return getClient(user, id).catch((err) => { if (err.statusCode === 404) return null; throw err; });
}

/** Removes a client with everything about it, also what was shared and who could sign in. The projects and tasks stay. */
export async function deleteClient(user, id) {
  requireManager(user, 'Only the Founder and Admins can delete a client.');
  await transaction(async (client) => {
    const { rows: [gone] } = await client.query('DELETE FROM public.clients WHERE id = $1 RETURNING name', [readId(id, 'The client', { required: true })]);
    if (!gone) throw httpError(404, NOT_FOUND);
    await claimQueuedFiles(client, user);
    await record(client, user, 'client.deleted', 'client', id, { name: gone.name });
  });
}

function readContact(input) {
  const email = readText(input.email, 'The email address', { max: 254 }).toLowerCase();
  const fullName = readText(input.fullName, 'The name of the contact', { required: true, max: 120 });
  if (fullName.length < 2) throw httpError(400, 'The name of the contact must have at least 2 characters.');
  if (email && !EMAIL.test(email)) throw httpError(400, 'This email address is not valid.');
  return { fullName, position: readText(input.position, 'The position', { max: 120 }), email, phone: readText(input.phone, 'The phone number', { max: 40 }) };
}
const insertContact = async (client, clientId, { fullName, position, email, phone }) => (await client.query(
  'INSERT INTO public.client_contacts (client_id, full_name, position, email, phone) VALUES ($1, $2, $3, $4, $5) RETURNING id', [clientId, fullName, position, email, phone])).rows[0].id;

export async function saveContact(user, id, contactId, input) {
  await requireClient(user, id);
  const contact = readContact(input);
  await transaction(async (client) => {
    if (!contactId) await insertContact(client, id, contact);
    else {
      await belongs(client, 'client_contacts', readId(contactId, 'The contact'), id, 'contact');
      const { rows: [access] } = await client.query('SELECT email FROM public.client_accounts WHERE contact_id = $1', [contactId]);
      // The address is the key to the portal, so it does not change on the side.
      if (access && access.email !== contact.email) throw httpError(409, 'This address signs in to the portal. Take the access away first, then change it.');
      await client.query('UPDATE public.client_contacts SET full_name = $2, position = $3, email = $4, phone = $5 WHERE id = $1', [contactId, contact.fullName, contact.position, contact.email, contact.phone]);
    }
    await record(client, user, contactId ? 'client.contact_changed' : 'client.contact_added', 'client', id, { name: contact.fullName });
  });
  return getClient(user, id);
}

export async function deleteContact(user, id, contactId) {
  await requireClient(user, id);
  await transaction(async (client) => {
    await belongs(client, 'client_contacts', readId(contactId, 'The contact', { required: true }), id, 'contact');
    if ((await client.query('SELECT 1 FROM public.client_accounts WHERE contact_id = $1', [contactId])).rows.length) requireManager(user, 'This contact can sign in to the portal. Only the Founder and Admins can remove them.');
    const { rows: [gone] } = await client.query('DELETE FROM public.client_contacts WHERE id = $1 RETURNING full_name AS name', [contactId]);
    await record(client, user, 'client.contact_removed', 'client', id, { name: gone.name });
  });
  return getClient(user, id);
}

/** Lets a contact into the portal, or shuts it. Only the Founder and Admins let people in. */
export async function setAccess(user, id, contactId, { isActive }) {
  requireManager(user, 'Only the Founder and Admins decide who can sign in to the portal.');
  if (typeof isActive !== 'boolean') throw httpError(400, 'Say whether the contact may sign in.');
  await requireClient(user, id);
  await transaction(async (client) => {
    await belongs(client, 'client_contacts', readId(contactId, 'The contact', { required: true }), id, 'contact');
    const { rows: [contact] } = await client.query('SELECT full_name AS name, email FROM public.client_contacts WHERE id = $1 FOR UPDATE', [contactId]);
    if (isActive) {
      if (!contact.email) throw httpError(400, 'Add the Google email address of the contact first.');
      if ((await client.query('SELECT 1 FROM public.profiles WHERE lower(email) = $1', [contact.email])).rows.length) throw httpError(409, 'This address belongs to a member of the workspace. A client needs an address of their own.');
      if ((await client.query('SELECT 1 FROM public.client_accounts WHERE email = $1 AND contact_id <> $2', [contact.email, contactId])).rows.length) throw httpError(409, 'This address already signs in for another contact.');
      await client.query('INSERT INTO public.client_accounts (contact_id, client_id, email, invited_by) VALUES ($1, $2, $3, $4) ON CONFLICT (contact_id) DO UPDATE SET is_active = true, invited_by = EXCLUDED.invited_by', [contactId, id, contact.email, user.id]);
    } else await client.query('DELETE FROM public.client_accounts WHERE contact_id = $1', [contactId]); // ends the sessions, and the address is free again
    await record(client, user, isActive ? 'client.access_given' : 'client.access_removed', 'client', id, { name: contact.name });
  });
  return getClient(user, id);
}

// ---------------------------------------------------------------------------
// Deals, history and follow-ups
// ---------------------------------------------------------------------------
function readDeal(input) {
  const stage = readChoice(input.stage, keys(STAGES), 'The stage', 'ENQUIRY');
  const currency = readText(input.currency, 'The currency', { max: 3 }).toUpperCase() || 'INR';
  const title = readText(input.title, 'The title', { required: true, max: 200 });
  const lostReason = stage === 'LOST' ? readText(input.lostReason, 'Why it was lost', { required: true, max: 1000 }) : '';
  if (title.length < 2) throw httpError(400, 'The title must have at least 2 characters.');
  if (!/^[A-Z]{3}$/.test(currency)) throw httpError(400, 'The currency must have three letters, for example INR.');
  return { title, description: readText(input.description, 'The description', { max: 8000 }), source: readText(input.source, 'Where it came from', { max: 120 }), stage, value: readNumber(input.value, 'The value', { min: 0, max: 999_999_999_999 }), currency,
    closeOn: readDay(input.closeOn, 'The expected decision'), deliverOn: readDay(input.deliverOn, 'The expected delivery'), contactId: readId(input.contactId, 'The contact'), ownerId: readId(input.ownerId, 'The owner'), projectId: readId(input.projectId, 'The project'), lostReason };
}
const DEAL_COLUMNS = ['title', 'description', 'source', 'stage', 'value', 'currency', 'close_on', 'deliver_on', 'contact_id', 'owner_id', 'project_id', 'lost_reason'];
const valuesOf = (deal) => [deal.title, deal.description, deal.source, deal.stage, deal.value, deal.currency, deal.closeOn, deal.deliverOn, deal.contactId, deal.ownerId, deal.projectId, deal.lostReason];

async function insertDeal(client, user, clientId, deal) {
  await client.query(`INSERT INTO public.client_deals (${DEAL_COLUMNS.join(', ')}, client_id, created_by, closed_at) VALUES (${DEAL_COLUMNS.map((_, i) => `$${i + 1}`).join(', ')}, $13, $14, CASE WHEN $4 = ANY($15::text[]) THEN now() END)`,
    [...valuesOf(deal), clientId, user.id, CLOSED_STAGES]);
  await record(client, user, 'client.deal_added', 'client', clientId, { title: deal.title, stage: deal.stage });
}

export async function saveDeal(user, id, dealId, input) {
  const found = await requireClient(user, id);
  const deal = readDeal(input);
  await transaction(async (client) => {
    await belongs(client, 'client_contacts', deal.contactId, id, 'contact');
    await requireActive(client, [deal.ownerId]);
    const { rows: [before] } = dealId ? await client.query('SELECT stage, project_id AS "projectId", owner_id AS "ownerId" FROM public.client_deals WHERE id = $1 AND client_id = $2 FOR UPDATE', [readId(dealId, 'The deal'), id]) : { rows: [{}] };
    if (!before) throw httpError(404, 'This deal does not exist any more.');
    if (deal.projectId && deal.projectId !== before.projectId && !await isInProject(client, user, deal.projectId)) throw httpError(403, 'You are not part of this project.');
    if (dealId) {
      await client.query(`UPDATE public.client_deals SET ${DEAL_COLUMNS.map((name, i) => `${name} = $${i + 1}`).join(', ')}, updated_at = now(),
          stage_since = CASE WHEN stage = $4 THEN stage_since ELSE now() END, closed_at = CASE WHEN $4 <> ALL($14::text[]) THEN NULL WHEN closed_at IS NOT NULL AND stage = $4 THEN closed_at ELSE now() END WHERE id = $13`, [...valuesOf(deal), dealId, CLOSED_STAGES]);
      if (before.stage !== deal.stage) await record(client, user, 'client.deal_moved', 'client', id, { title: deal.title, from: before.stage, stage: deal.stage });
    } else await insertDeal(client, user, id, deal);
    if (deal.stage === 'WON' && before.stage !== 'WON' && found.status === 'PROSPECT') await client.query("UPDATE public.clients SET status = 'ACTIVE', updated_at = now() WHERE id = $1", [id]);
    // Only somebody who can open the client hears about a deal in their name.
    if (deal.ownerId && deal.ownerId !== before.ownerId && (await peopleOf(client, id)).includes(deal.ownerId)) {
      await notify(client, { to: deal.ownerId, from: user.id, kind: 'clients', type: 'DEAL_ASSIGNED', title: 'A deal for you', message: `${deal.title}, ${found.name}`, link: clientLink(id), referenceId: id });
    }
  });
  return getClient(user, id);
}

/** Moves a deal on the board without touching its other fields. */
export async function moveDeal(user, id, dealId, input) {
  await requireClient(user, id);
  const [deal] = await readAs(user, (run) => run(`${DEALS} WHERE d.id = $1 AND d.client_id = $2`, [readId(dealId, 'The deal', { required: true }), id]));
  if (!deal) throw httpError(404, 'This deal does not exist any more.');
  return saveDeal(user, id, dealId, { ...deal, ownerId: deal.owner?.id, stage: input.stage, lostReason: input.lostReason ?? deal.lostReason });
}

export async function deleteDeal(user, id, dealId) {
  await requireClient(user, id, { asOwner: true });
  await transaction(async (client) => {
    const { rows: [gone] } = await client.query('DELETE FROM public.client_deals WHERE id = $1 AND client_id = $2 RETURNING title', [readId(dealId, 'The deal', { required: true }), id]);
    if (!gone) throw httpError(404, 'This deal does not exist any more.');
    await record(client, user, 'client.deal_deleted', 'client', id, { title: gone.title });
  });
  return getClient(user, id);
}

export async function addNote(user, id, input) {
  await requireClient(user, id);
  const followUpOn = readDay(input.followUpOn, 'The follow-up day');
  const happenedAt = input.happenedAt ? new Date(input.happenedAt) : new Date();
  if (Number.isNaN(happenedAt.getTime()) || happenedAt > new Date(Date.now() + 60_000)) throw httpError(400, 'Write down what happened, not what is planned. Use the follow-up day for that.');
  const values = [id, readId(input.dealId, 'The deal'), readId(input.contactId, 'The contact'), readChoice(input.kind, keys(NOTE_KINDS), 'The kind', 'NOTE'), readText(input.body, 'The text', { required: true, max: 8000 }), happenedAt, user.id, followUpOn, followUpOn ? readId(input.followUpBy, 'The person') || user.id : null];
  await transaction(async (client) => {
    await belongs(client, 'client_deals', values[1], id, 'deal');
    await belongs(client, 'client_contacts', values[2], id, 'contact');
    if (values[8] && !(await peopleOf(client, id)).includes(values[8]) && values[8] !== user.id) throw httpError(400, 'Only somebody who looks after this client can follow up. Add them to the team first.');
    await client.query('INSERT INTO public.client_notes (client_id, deal_id, contact_id, kind, body, happened_at, author_id, follow_up_on, follow_up_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)', values);
  });
  return getClient(user, id);
}

/** Marks a follow-up as done, or opens it again. */
export async function setFollowUp(user, id, noteId, { isDone }) {
  await requireClient(user, id);
  const { rowCount } = await query('UPDATE public.client_notes SET followed_up_at = CASE WHEN $3 THEN now() END WHERE id = $1 AND client_id = $2 AND follow_up_on IS NOT NULL', [readId(noteId, 'The note', { required: true }), id, isDone !== false]);
  if (!rowCount) throw httpError(404, 'This follow-up does not exist any more.');
  return getClient(user, id);
}

export async function deleteNote(user, id, noteId) {
  const found = await requireClient(user, id);
  const { rowCount } = await query('DELETE FROM public.client_notes WHERE id = $1 AND client_id = $2 AND (author_id = $3 OR $4)', [readId(noteId, 'The note', { required: true }), id, user.id, isManager(user) || found.ownerId === user.id]);
  if (!rowCount) throw httpError(403, 'Only the author, the owner of the client and Admins can delete this.');
  return getClient(user, id);
}

// ---------------------------------------------------------------------------
// What the client sees
// ---------------------------------------------------------------------------
export async function saveProject(user, id, projectId, input) {
  await requireClient(user, id, { asOwner: true });
  const values = [readText(input.title, 'The name for the client', { required: true, max: 200 }), readText(input.summary, 'The summary'), readDay(input.deliverOn, 'The expected delivery'), input.isShared === true];
  if (values[0].length < 2) throw httpError(400, 'The name for the client must have at least 2 characters.');
  await transaction(async (client) => {
    const { rows: [project] } = await client.query('SELECT name FROM public.projects WHERE id = $1', [readId(projectId, 'The project', { required: true })]);
    if (!project) throw httpError(404, 'This project does not exist.');
    const { rows: [before] } = await client.query('SELECT is_shared AS "isShared" FROM public.client_projects WHERE client_id = $1 AND project_id = $2 FOR UPDATE', [id, projectId]);
    if (!before && !await isInProject(client, user, projectId)) throw httpError(403, 'You are not part of this project.');
    await client.query(`INSERT INTO public.client_projects (client_id, project_id, title, summary, deliver_on, is_shared, shared_by) VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (client_id, project_id) DO UPDATE SET title = EXCLUDED.title, summary = EXCLUDED.summary, deliver_on = EXCLUDED.deliver_on, is_shared = EXCLUDED.is_shared, shared_by = EXCLUDED.shared_by`, [id, projectId, ...values, user.id]);
    if (values[3] !== Boolean(before?.isShared)) await record(client, user, values[3] ? 'client.project_shared' : 'client.project_hidden', 'client', id, { name: project.name });
  });
  return getClient(user, id);
}

export async function removeProject(user, id, projectId) {
  await requireClient(user, id, { asOwner: true });
  await transaction(async (client) => {
    const { rowCount } = await client.query('DELETE FROM public.client_projects WHERE client_id = $1 AND project_id = $2', [id, readId(projectId, 'The project', { required: true })]);
    if (!rowCount) throw httpError(404, 'This project is not connected.');
    await claimQueuedFiles(client, user);
    await record(client, user, 'client.project_removed', 'client', id);
  });
  return getClient(user, id);
}

/** Shares something with the client, or changes it. */
export async function saveItem(user, id, itemId, input) {
  await requireClient(user, id, { asOwner: true });
  const projectId = readId(input.projectId, 'The project');
  await transaction(async (client) => {
    const { rows: [before] } = itemId ? await client.query('SELECT kind, review, project_id AS "projectId" FROM public.client_items WHERE id = $1 AND client_id = $2 FOR UPDATE', [readId(itemId, 'The entry'), id]) : { rows: [null] };
    if (itemId && !before) throw httpError(404, 'This entry does not exist any more.');
    const kind = before?.kind || readChoice(input.kind, keys(ITEM_KINDS), 'The kind');
    const project = before ? before.projectId : projectId;
    if (project && !(await client.query('SELECT 1 FROM public.client_projects WHERE client_id = $1 AND project_id = $2', [id, project])).rows.length) throw httpError(400, 'Connect the project with the client first.');
    const milestoneId = kind === 'MILESTONE' ? readId(input.milestoneId, 'The milestone') : null;
    if (milestoneId && !(await client.query('SELECT 1 FROM public.project_milestones WHERE id = $1 AND project_id = $2', [milestoneId, project])).rows.length) throw httpError(400, 'This milestone belongs to another project.');
    if (input.asksReview === true && !REVIEWED_KINDS.includes(kind)) throw httpError(400, 'Only milestones and deliverables can be accepted.');
    const title = readText(input.title, 'The title', { required: true, max: 200 });
    if (title.length < 2) throw httpError(400, 'The title must have at least 2 characters.');
    const values = [title, readText(input.body, 'The text', { max: 8000 }), kind === 'UPDATE' ? readNumber(input.percent, 'The progress', { min: 0, max: 100, whole: true }) : null, readDay(input.dueOn, 'The day'), milestoneId];
    let saved = itemId;
    if (before) {
      await client.query('UPDATE public.client_items SET title = $2, body = $3, percent = $4, due_on = $5, milestone_id = $6 WHERE id = $1', [itemId, ...values]);
      // An answer belongs to what the client saw, so a change asks again.
      const isAsked = input.asksReview ?? before.review !== 'NONE';
      await client.query("UPDATE public.client_items SET review = $2, feedback = '', reviewed_by = NULL, reviewed_at = NULL, shared_at = CASE WHEN $2 = 'ASKED' THEN now() ELSE shared_at END WHERE id = $1", [itemId, isAsked ? 'ASKED' : 'NONE']);
    } else {
      ({ rows: [{ id: saved }] } = await client.query('INSERT INTO public.client_items (title, body, percent, due_on, milestone_id, client_id, project_id, kind, review, shared_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id', [...values, id, projectId, kind, input.asksReview === true ? 'ASKED' : 'NONE', user.id]));
      await record(client, user, 'client.item_shared', 'client', id, { title: values[0], kind });
    }
    await attachFiles(client, user, 'client_item', saved, input.files);
  });
  return getClient(user, id);
}

export async function deleteItem(user, id, itemId) {
  await requireClient(user, id, { asOwner: true });
  await transaction(async (client) => {
    const { rows: [gone] } = await client.query('DELETE FROM public.client_items WHERE id = $1 AND client_id = $2 RETURNING title', [readId(itemId, 'The entry', { required: true }), id]);
    if (!gone) throw httpError(404, 'This entry does not exist any more.');
    await claimQueuedFiles(client, user);
    await record(client, user, 'client.item_removed', 'client', id, { title: gone.title });
  });
  return getClient(user, id);
}

/** Sets the status the client reads. `task` makes work of it with the rights of the person. */
export async function setRequest(user, id, requestId, input) {
  await requireClient(user, id);
  await transaction(async (client) => {
    const { rows: [request] } = await client.query('SELECT number, title, description, status, project_id AS "projectId", task_id AS "taskId" FROM public.client_requests WHERE id = $1 AND client_id = $2 FOR UPDATE', [readId(requestId, 'The request', { required: true }), id]);
    if (!request) throw httpError(404, 'This request does not exist any more.');
    if (input.task && request.taskId) throw httpError(409, 'There is already a task for this request.');
    const taskId = input.task ? await createTask(client, user, { title: request.title, description: request.description, projectId: request.projectId, personId: input.task.personId, deadline: input.task.deadline, priority: input.task.priority }) : request.taskId;
    const status = readChoice(input.status, keys(REQUEST_STATUSES), 'The status', input.task ? 'IN_PROGRESS' : request.status);
    await client.query('UPDATE public.client_requests SET status = $2, task_id = $3, updated_at = now() WHERE id = $1', [requestId, status, taskId]);
    if (status !== request.status) await record(client, user, 'client.request_status', 'client', id, { number: request.number, status });
  });
  return getClient(user, id);
}

export async function writeMessage(user, id, input) {
  await requireClient(user, id);
  const body = readText(input.body, 'The message', { required: true });
  await transaction(async (client) => {
    const requestId = await belongs(client, 'client_requests', readId(input.requestId, 'The request'), id, 'request');
    await client.query('INSERT INTO public.client_messages (client_id, request_id, author_id, is_from_client, body) VALUES ($1, $2, $3, false, $4)', [id, requestId, user.id, body]);
  });
  return getClient(user, id);
}

/** Background work: follow-ups that are due, once each. */
export async function remindOfFollowUps(client) {
  const { timezone } = await getWorkspaceSettings(client);
  const { rows } = await client.query(
    `UPDATE public.client_notes n SET reminded_at = now() FROM public.clients c WHERE c.id = n.client_id AND n.followed_up_at IS NULL AND n.reminded_at IS NULL AND n.follow_up_on <= (now() AT TIME ZONE $1)::date
     RETURNING n.client_id AS "clientId", c.name, n.follow_up_by AS "personId", c.owner_id AS "ownerId", left(n.body, 120) AS body`, [timezone]);
  for (const { clientId, name, personId, ownerId, body } of rows) await notify(client, { to: personId || ownerId, kind: 'clients', type: 'CLIENT_FOLLOW_UP', title: `Follow up with ${name}`, message: body, link: clientLink(clientId, 'history'), referenceId: clientId });
  return rows.length;
}
