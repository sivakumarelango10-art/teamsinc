import express from 'express';
import { query, transaction } from '../db.js';
import { requireUserAuth } from '../middleware/auth.js';
import { httpError } from '../utils/httpError.js';

const router = express.Router();

const LEADERSHIP_ROLES = ['FOUNDER', 'ADMIN', 'FOUNDING_ADVISOR'];
const TASK_STATUSES = ['TODO', 'IN_PROGRESS', 'ON_HOLD', 'BLOCKED', 'UNDER_REVIEW', 'COMPLETED', 'CANCELLED'];
const CLOSED_TASK_STATUSES = ['COMPLETED', 'CANCELLED'];

const isLeader = (user) => LEADERSHIP_ROLES.includes(user.role);
const isAdmin = (user) => ['FOUNDER', 'ADMIN'].includes(user.role);
const person = (alias) => `json_build_object('id', ${alias}.id, 'full_name', ${alias}.full_name, 'avatar_url', ${alias}.avatar_url)`;

/** A trimmed text field, refused when it is missing (if required) or too long. */
function readText(value, name, { max = 4000, required = false } = {}) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (required && !text) throw httpError(400, `${name} is required.`);
  if (text.length > max) throw httpError(400, `${name} must not exceed ${max.toLocaleString('en-US')} characters.`);
  return text;
}

function readDate(value, name) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw httpError(400, `${name} must be a valid date.`);
  return date.toISOString();
}

// `db` is the pool or, inside a transaction, its client.
async function getGroupRole(groupId, user, db = { query }) {
  const { rows } = await db.query('SELECT role FROM public.chat_group_members WHERE group_id = $1 AND user_id = $2', [groupId, user.id]);
  return rows[0]?.role || null;
}

/** Whether the user is in the group, private conversation or channel something was posted in. */
async function canAccessChat({ group_id, conversation_id, channel }, user, db = { query }) {
  if (group_id) return Boolean(await getGroupRole(group_id, user, db));
  if (conversation_id) {
    const { rows } = await db.query(
      'SELECT 1 FROM public.direct_conversations WHERE id = $1 AND $2 IN (participant_one_id, participant_two_id)', [conversation_id, user.id]);
    return rows.length > 0;
  }
  if (channel === 'leadership') return isLeader(user);
  if (channel === 'general') return user.role !== 'FOUNDING_ADVISOR';
  return false;
}

/** The one chat a request refers to, or none. Refused when the user is not in it. */
async function readChat(body, user) {
  const chat = { group_id: body.group_id || null, conversation_id: body.conversation_id || null, channel: body.channel || null };
  const references = Object.values(chat).filter(Boolean).length;
  if (references > 1) throw httpError(400, 'Only one chat can be given.');
  if (references && !await canAccessChat(chat, user)) throw httpError(403, 'You are not a member of this chat.');
  return chat;
}

/** The task, if the user may see it: leadership, its assignee and assigner, and everyone in its project. */
async function getTask(taskId, user) {
  if (!taskId) throw httpError(400, 'Choose a task.');
  const { rows: [task] } = await query(`
    SELECT t.id, t.assigned_to, $2 IN (t.assigned_to, t.assigned_by, p.owner_id)
      OR EXISTS (SELECT 1 FROM public.project_members m WHERE m.project_id = t.project_id AND m.user_id = $2)
      OR EXISTS (SELECT 1 FROM public.tasks other WHERE other.project_id = t.project_id AND other.assigned_to = $2) AS is_involved
    FROM public.tasks t LEFT JOIN public.projects p ON p.id = t.project_id
    WHERE t.id = $1`, [taskId, user.id]);
  if (!task) throw httpError(404, 'Task not found.');
  if (!isLeader(user) && !task.is_involved) throw httpError(403, 'You do not have access to this task.');
  return task;
}

router.use(requireUserAuth, (req, res, next) => {
  req.body ??= {};
  next();
});

// ---------------------------------------------------------------------------
// Polls
// ---------------------------------------------------------------------------

async function getPoll(id, user, db = { query }, { lock = false } = {}) {
  const { rows: [poll] } = await db.query(`SELECT * FROM public.polls WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]);
  const visible = poll && ((!poll.group_id && poll.creator_id === user.id) || await canAccessChat(poll, user, db));
  if (!visible) throw httpError(404, 'Poll not found.');
  return poll;
}

const isPollClosed = (poll) => poll.is_closed || Boolean(poll.closes_at && new Date(poll.closes_at) <= new Date());

/** The creator, or whoever moderates that chat, may close a poll. */
async function canClosePoll(poll, user) {
  if (poll.creator_id === user.id) return true;
  if (poll.group_id) return ['OWNER', 'ADMIN'].includes(await getGroupRole(poll.group_id, user));
  return !poll.conversation_id && isLeader(user);
}

/** The poll with its results. Voters are only named when the poll is not anonymous. */
async function describePoll(poll, user) {
  const { rows: options } = await query(`
    SELECT o.id, o.text, count(v.id)::int AS "voteCount", COALESCE(bool_or(v.voter_id = $2), false) AS "hasVoted",
      COALESCE(json_agg(json_build_object('id', v.voter_id, 'name', v.voter_name)) FILTER (WHERE v.id IS NOT NULL), '[]') AS voters
    FROM public.poll_options o LEFT JOIN public.poll_votes v ON v.option_id = o.id
    WHERE o.poll_id = $1 GROUP BY o.id ORDER BY o.option_order`, [poll.id, user.id]);
  const voters = new Set(options.flatMap((option) => option.voters.map((voter) => voter.id))).size;
  return {
    ...poll,
    is_closed: isPollClosed(poll),
    canClose: await canClosePoll(poll, user),
    totalVotersCount: voters,
    options: options.map((option) => ({
      ...option,
      percentage: voters ? Math.round((option.voteCount / voters) * 100) : 0,
      voters: poll.is_anonymous ? [] : option.voters
    }))
  };
}

router.post('/polls', async (req, res) => {
  const { body, user } = req;
  const question = readText(body.question, 'Poll question', { max: 300, required: true });
  const description = readText(body.description, 'Poll description', { max: 2000 });
  const closesAt = readDate(body.closes_at, 'Poll closing time');
  const options = [body.options || []].flat().map((option) => readText(option, 'Poll option', { max: 250 })).filter(Boolean);
  if (options.length < 2 || options.length > 20) throw httpError(400, 'A poll requires 2–20 options.');
  const chat = await readChat(body, user);

  const poll = await transaction(async (client) => {
    const { rows: [created] } = await client.query(`
      INSERT INTO public.polls (creator_id, group_id, conversation_id, channel, question, description,
        is_multiple_choice, is_anonymous, allow_vote_change, closes_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
    [user.id, chat.group_id, chat.conversation_id, chat.channel, question, description || null,
      Boolean(body.is_multiple_choice), Boolean(body.is_anonymous), body.allow_vote_change !== false, closesAt]);
    await client.query(`
      INSERT INTO public.poll_options (poll_id, text, option_order)
      SELECT $1, option, position - 1 FROM unnest($2::text[]) WITH ORDINALITY AS given(option, position)`, [created.id, options]);
    return created;
  });
  res.status(201).json({ success: true, poll: await describePoll(poll, user) });
});

router.get('/polls/:id', async (req, res) => {
  res.json({ success: true, poll: await describePoll(await getPoll(req.params.id, req.user), req.user) });
});

router.post('/polls/:id/vote', async (req, res) => {
  const { params: { id }, user } = req;
  const optionIds = [...new Set([req.body.option_ids || []].flat())];
  if (!optionIds.length) throw httpError(400, 'At least one option must be selected.');

  await transaction(async (client) => {
    const poll = await getPoll(id, user, client, { lock: true });
    if (isPollClosed(poll)) throw httpError(400, 'This poll is closed and no longer accepting votes.');
    if (!poll.is_multiple_choice && optionIds.length > 1) throw httpError(400, 'This poll only allows a single selection.');

    const { rows: valid } = await client.query('SELECT id FROM public.poll_options WHERE poll_id = $1 AND id = ANY($2::uuid[])', [id, optionIds]);
    if (valid.length !== optionIds.length) throw httpError(400, 'One or more selected options do not belong to this poll.');

    const { rowCount: replaced } = await client.query('DELETE FROM public.poll_votes WHERE poll_id = $1 AND voter_id = $2', [id, user.id]);
    if (replaced && !poll.allow_vote_change) throw httpError(403, 'Vote changes are not permitted for this poll.');
    await client.query(`
      INSERT INTO public.poll_votes (poll_id, option_id, voter_id, voter_name, voter_email)
      SELECT $1, option, $3, $4, $5 FROM unnest($2::uuid[]) AS option`, [id, optionIds, user.id, user.full_name, user.email]);
  });
  res.json({ success: true, poll: await describePoll(await getPoll(id, user), user) });
});

router.post('/polls/:id/close', async (req, res) => {
  const poll = await getPoll(req.params.id, req.user);
  if (!await canClosePoll(poll, req.user)) throw httpError(403, 'Only the creator or an administrator of this chat can close this poll.');
  const { rows: [closed] } = await query('UPDATE public.polls SET is_closed = true, updated_at = now() WHERE id = $1 RETURNING *', [poll.id]);
  res.json({ success: true, poll: await describePoll(closed, req.user) });
});

// ---------------------------------------------------------------------------
// Notes and to-do lists
// ---------------------------------------------------------------------------

const SELECT_NOTES = `
  SELECT n.*, ${person('author')} AS author,
    CASE WHEN t.id IS NOT NULL THEN json_build_object('id', t.id, 'title', t.title) END AS task,
    COALESCE((SELECT json_agg(item ORDER BY item.item_order) FROM public.todo_items item WHERE item.note_id = n.id), '[]') AS todo_items
  FROM public.notes n
  LEFT JOIN public.profiles author ON author.id = n.author_id
  LEFT JOIN public.tasks t ON t.id = n.task_id`;

/** A personal note is for its author. A shared one is for its chat, or for everyone when it has none. */
async function canSeeNote(note, user) {
  if (note.author_id === user.id) return true;
  if (note.visibility !== 'SHARED') return false;
  return (!note.group_id && !note.conversation_id && !note.channel) || canAccessChat(note, user);
}

async function getNote(id, user) {
  const { rows: [note] } = await query(`${SELECT_NOTES} WHERE n.id = $1`, [id]);
  if (!note || !await canSeeNote(note, user)) throw httpError(404, 'Note not found.');
  return note;
}

router.post('/notes', async (req, res) => {
  const { body, user } = req;
  const title = readText(body.title, 'Note title', { max: 240, required: true });
  const content = readText(body.content, 'Note content', { max: 20_000 });
  const items = [body.todo_items || []].flat().map((item) => readText(item, 'To-do item', { max: 1000 })).filter(Boolean);
  if (items.length > 100) throw httpError(400, 'A to-do list can have at most 100 items.');
  const chat = await readChat(body, user);
  if (body.task_id) await getTask(body.task_id, user);

  const noteId = await transaction(async (client) => {
    const { rows: [note] } = await client.query(`
      INSERT INTO public.notes (author_id, task_id, group_id, conversation_id, channel, title, content, category, visibility)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [user.id, body.task_id || null, chat.group_id, chat.conversation_id, chat.channel, title, content,
      items.length ? 'TODO' : body.task_id ? 'TASK_LINKED' : 'GENERAL', body.visibility === 'SHARED' ? 'SHARED' : 'PERSONAL']);
    await client.query(`
      INSERT INTO public.todo_items (note_id, task_id, text, item_order)
      SELECT $1, $2, item, position - 1 FROM unnest($3::text[]) WITH ORDINALITY AS given(item, position)`, [note.id, body.task_id || null, items]);
    return note.id;
  });
  res.status(201).json({ success: true, note: await getNote(noteId, user) });
});

router.get('/notes/:id', async (req, res) => {
  res.json({ success: true, note: await getNote(req.params.id, req.user) });
});

router.patch('/todos/:id/toggle', async (req, res) => {
  const { rows: [item] } = await query('SELECT note_id FROM public.todo_items WHERE id = $1', [req.params.id]);
  if (!item?.note_id) throw httpError(404, 'To-do item not found.');
  await getNote(item.note_id, req.user);
  await query('UPDATE public.todo_items SET is_completed = $2, updated_at = now() WHERE id = $1', [req.params.id, Boolean(req.body.is_completed)]);
  res.json({ success: true });
});

/** The notes about a task that the user may see. */
router.get('/tasks/:taskId/notes', async (req, res) => {
  await getTask(req.params.taskId, req.user);
  const { rows } = await query(`${SELECT_NOTES} WHERE n.task_id = $1 AND NOT n.is_archived ORDER BY n.updated_at DESC`, [req.params.taskId]);
  const visible = await Promise.all(rows.map((note) => canSeeNote(note, req.user)));
  res.json({ success: true, notes: rows.filter((_, index) => visible[index]) });
});

// ---------------------------------------------------------------------------
// Progress reports
// ---------------------------------------------------------------------------

const SELECT_REPORTS = `
  SELECT r.*, ${person('reporter')} AS reporter, json_build_object('id', t.id, 'title', t.title) AS task
  FROM public.task_progress_reports r
  JOIN public.tasks t ON t.id = r.task_id
  LEFT JOIN public.profiles reporter ON reporter.id = r.reporter_id`;

router.post('/reports', async (req, res) => {
  const { body, user } = req;
  const summary = readText(body.summary, 'Progress summary', { required: true });
  const [workCompleted, workInProgress, blockers, assistance, nextSteps] = [
    ['work_completed', 'Completed work'], ['work_in_progress', 'Work in progress'], ['blockers', 'Blockers'],
    ['assistance_required', 'Assistance required'], ['next_steps', 'Next steps']
  ].map(([field, name]) => readText(body[field], name));
  const expected = readDate(body.expected_completion_date, 'Expected completion date');
  if (!TASK_STATUSES.includes(body.status)) throw httpError(400, 'Invalid task status.');
  const progress = body.status === 'COMPLETED' ? 100 : Math.max(0, Math.min(100, Math.round(Number(body.progress_percentage)) || 0));
  const { conversation_id: conversationId, channel } = await readChat(body, user);
  const task = await getTask(body.task_id, user);
  if (!isLeader(user) && task.assigned_to !== user.id) throw httpError(403, 'Only the assignee or workspace leadership can report progress on this task.');

  const reportId = await transaction(async (client) => {
    if (body.update_task_status !== false) {
      await client.query('UPDATE public.tasks SET status = $2, progress_percentage = $3, updated_at = now() WHERE id = $1', [task.id, body.status, progress]);
    }
    const { rows: [report] } = await client.query(`
      INSERT INTO public.task_progress_reports (task_id, reporter_id, status, progress_percentage, summary, work_completed,
        work_in_progress, blockers, assistance_required, next_steps, expected_completion_date, channel, conversation_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
    [task.id, user.id, body.status, progress, summary, workCompleted, workInProgress, blockers, assistance, nextSteps, expected, channel, conversationId]);
    return report.id;
  });
  const { rows: [report] } = await query(`${SELECT_REPORTS} WHERE r.id = $1`, [reportId]);
  res.status(201).json({ success: true, report });
});

router.get('/tasks/:taskId/reports', async (req, res) => {
  await getTask(req.params.taskId, req.user);
  const { rows } = await query(`${SELECT_REPORTS} WHERE r.task_id = $1 ORDER BY r.created_at DESC`, [req.params.taskId]);
  res.json({ success: true, reports: rows });
});

// ---------------------------------------------------------------------------
// Task transfers
// ---------------------------------------------------------------------------

const SELECT_TRANSFERS = `
  SELECT tt.*, json_build_object('id', t.id, 'title', t.title) AS task, ${person('sender')} AS from_user, ${person('recipient')} AS to_user
  FROM public.task_transfers tt
  JOIN public.tasks t ON t.id = tt.task_id
  JOIN public.profiles sender ON sender.id = tt.from_user_id
  JOIN public.profiles recipient ON recipient.id = tt.to_user_id`;

async function getTransfer(id) {
  const { rows: [transfer] } = await query(`${SELECT_TRANSFERS} WHERE tt.id = $1`, [id]);
  return transfer;
}

function recordTransferEvent(client, transfer, user, action, notes = '') {
  return client.query(`
    INSERT INTO public.task_transfer_history (task_id, transfer_id, from_user_id, to_user_id, action, reason, notes, performed_by)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
  [transfer.task_id, transfer.id, transfer.from_user_id, transfer.to_user_id, action, transfer.reason, notes, user.id]);
}

function notify(client, { recipientId, sender, type, title, message, transferId }) {
  if (recipientId === sender.id) return null;
  return client.query(`
    INSERT INTO public.collaboration_notifications (recipient_id, sender_id, type, title, message, reference_id)
    VALUES ($1, $2, $3, $4, $5, $6)`, [recipientId, sender.id, type, title, message, transferId]);
}

/** Asks someone to take over a task. The assignee stays the same until they accept. */
router.post('/transfers', async (req, res) => {
  const { body, user } = req;
  const reason = readText(body.reason, 'Transfer reason', { required: true });
  if (reason.length < 5) throw httpError(400, 'A meaningful transfer reason is required.');
  const [workCompleted, remainingWork, blockers] = [
    ['work_completed', 'Completed work'], ['remaining_work', 'Remaining work'], ['blockers', 'Blockers']
  ].map(([field, name]) => readText(body[field], name));
  const { conversation_id: conversationId, channel } = await readChat(body, user);

  const transferId = await transaction(async (client) => {
    const { rows: [task] } = await client.query('SELECT id, title, status, assigned_to FROM public.tasks WHERE id = $1 FOR UPDATE', [body.task_id]);
    if (!task) throw httpError(404, 'Task not found.');
    if (task.assigned_to !== user.id && !isAdmin(user)) throw httpError(403, 'Only the current assignee or an administrator can request a task transfer.');
    if (CLOSED_TASK_STATUSES.includes(task.status)) throw httpError(400, `Cannot transfer a task that is already ${task.status.toLowerCase()}.`);
    if (task.assigned_to === body.to_user_id) throw httpError(400, 'This task is already assigned to that person.');
    const { rows: [recipient] } = await client.query('SELECT id FROM public.profiles WHERE id = $1 AND is_active', [body.to_user_id]);
    if (!recipient) throw httpError(400, 'Choose an active team member to take over the task.');
    const { rowCount: pending } = await client.query("SELECT 1 FROM public.task_transfers WHERE task_id = $1 AND status = 'PENDING'", [task.id]);
    if (pending) throw httpError(409, 'A transfer request is already pending for this task.');

    const { rows: [transfer] } = await client.query(`
      INSERT INTO public.task_transfers (task_id, from_user_id, to_user_id, reason, work_completed, remaining_work, blockers, channel, conversation_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
    [task.id, user.id, recipient.id, reason, workCompleted, remainingWork, blockers, channel, conversationId]);
    await recordTransferEvent(client, transfer, user, 'REQUESTED');
    await notify(client, {
      recipientId: recipient.id, sender: user, type: 'TASK_TRANSFER_REQUEST', title: 'Task transfer request', transferId: transfer.id,
      message: `${user.full_name} asked you to take over "${task.title}".`
    });
    return transfer.id;
  });
  res.status(201).json({ success: true, transfer: await getTransfer(transferId) });
});

const DECISIONS = {
  accept: { status: 'ACCEPTED', by: 'to_user_id', title: 'Transfer accepted', verb: 'accepted the transfer of' },
  reject: { status: 'REJECTED', by: 'to_user_id', title: 'Transfer declined', verb: 'declined the transfer of' },
  cancel: { status: 'CANCELLED', by: 'from_user_id', title: 'Transfer cancelled', verb: 'cancelled the transfer of' }
};

/** The recipient accepts or declines, the sender cancels. Admins can do all three. */
router.post('/transfers/:id/:decision', async (req, res, next) => {
  const { params: { id }, user } = req;
  const decision = Object.hasOwn(DECISIONS, req.params.decision) && DECISIONS[req.params.decision];
  if (!decision) return next();
  const rejection = decision.status === 'REJECTED' ? readText(req.body.rejection_reason, 'Decline reason') : '';

  await transaction(async (client) => {
    const { rows: [transfer] } = await client.query(`
      SELECT tt.*, t.title AS task_title, t.status AS task_status
      FROM public.task_transfers tt JOIN public.tasks t ON t.id = tt.task_id WHERE tt.id = $1 FOR UPDATE`, [id]);
    if (!transfer) throw httpError(404, 'Transfer request not found.');
    if (transfer[decision.by] !== user.id && !isAdmin(user)) {
      throw httpError(403, `Only the ${decision.by === 'to_user_id' ? 'recipient' : 'person who asked'} or an administrator can do this.`);
    }
    if (transfer.status !== 'PENDING') throw httpError(409, `This transfer request was already ${transfer.status.toLowerCase()}.`);
    if (decision.status === 'ACCEPTED') {
      if (CLOSED_TASK_STATUSES.includes(transfer.task_status)) throw httpError(409, `This task is already ${transfer.task_status.toLowerCase()}.`);
      await client.query('UPDATE public.tasks SET assigned_to = $2, updated_at = now() WHERE id = $1', [transfer.task_id, transfer.to_user_id]);
    }
    await client.query('UPDATE public.task_transfers SET status = $2, rejection_reason = $3, resolved_at = now() WHERE id = $1', [id, decision.status, rejection || null]);
    await recordTransferEvent(client, transfer, user, decision.status, rejection);
    const others = [transfer.from_user_id, transfer.to_user_id].filter((personId) => personId !== user.id);
    for (const recipientId of others) {
      await notify(client, {
        recipientId, sender: user, type: `TASK_TRANSFER_${decision.status}`, title: decision.title, transferId: id,
        message: `${user.full_name} ${decision.verb} "${transfer.task_title}".${rejection ? ` Reason: ${rejection}` : ''}`
      });
    }
  });
  res.json({ success: true, transfer: await getTransfer(id) });
});

router.get('/transfers/:id', async (req, res) => {
  const transfer = await getTransfer(req.params.id);
  const visible = transfer && (isLeader(req.user) || [transfer.from_user_id, transfer.to_user_id].includes(req.user.id) || await canAccessChat(transfer, req.user));
  if (!visible) throw httpError(404, 'Transfer request not found.');
  res.json({ success: true, transfer });
});

router.get('/tasks/:taskId/transfers', async (req, res) => {
  const { taskId } = req.params;
  await getTask(taskId, req.user);
  const { rows: [pendingTransfer = null] } = await query(`${SELECT_TRANSFERS} WHERE tt.task_id = $1 AND tt.status = 'PENDING' LIMIT 1`, [taskId]);
  const { rows: history } = await query(`
    SELECT h.id, h.action, h.reason, h.notes, h.created_at, ${person('actor')} AS actor, ${person('sender')} AS from_user, ${person('recipient')} AS to_user
    FROM public.task_transfer_history h
    LEFT JOIN public.profiles actor ON actor.id = h.performed_by
    LEFT JOIN public.profiles sender ON sender.id = h.from_user_id
    LEFT JOIN public.profiles recipient ON recipient.id = h.to_user_id
    WHERE h.task_id = $1 ORDER BY h.created_at`, [taskId]);
  res.json({ success: true, pendingTransfer, history });
});

export default router;
