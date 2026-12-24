/**
 * Carries out what a person asked the Copilot for.
 *
 * - An action runs with the rights of that person: row level security and the triggers decide, as in the app itself.
 * - It is saved in one transaction with its record in `copilot_actions`, so there is no action without a record.
 *   The record allows each action once for a question, however often the question is sent.
 * - It runs at once when the person named what it is about. Otherwise it waits as a card for a confirmation, also when
 *   texts of other people were read before (they could contain instructions), or when many people are affected.
 */
import crypto from 'node:crypto';
import { joinTransaction, query, readAs, sanitizeDbErrorMessage, transaction, writeAs } from '../db.js';
import { httpError } from '../utils/httpError.js';
import { ACTIONS } from './copilotActionTools.js';
import { isId, toolError } from './copilotInput.js';
import { namedWords } from './copilotNames.js';

const MAX_AT_ONCE = 5; // for one question, without asking
const MAX_IN_TEN_MINUTES = 60;
const WAITS_FOR = '1 hour';
const DATABASE_REFUSALS = { 42501: 'This person is not allowed to do this.', 23503: 'Something this belongs to no longer exists.' };

export const actionsFor = (role) => ACTIONS.filter(({ roles }) => !roles || roles.includes(role));
const findAction = (name, role) => actionsFor(role).find((action) => action.name === name);

/** Why the person has to confirm this first, or null. */
function reasonToAsk(plan, { user, said, picked, hasReadTexts, state }) {
  if (plan.confirm) return plan.confirm;
  if (state.isRepeated) return 'This question was sent before.';
  const unnamed = (plan.about || []).find(({ id, name, isNamed = picked.includes(id) || namedWords(name, said).length > 0 }) => id !== user.id && !isNamed);
  if (unnamed) return `You did not name "${unnamed.name}" yourself.`;
  if (plan.sendsText && hasReadTexts) return 'This was written after reading texts of other people.';
  if (plan.messageTo && state.messagedTo && state.messagedTo !== plan.messageTo) return 'This is a message to another person.';
  if (state.changes >= MAX_AT_ONCE) return `These are more than ${MAX_AT_ONCE} changes at once.`;
  return null;
}

// ─── Records ────────────────────────────────────────────────────────────────
const ROW = 'id, action, status, card';
/** `text` is what somebody will read. It is shown to the person now, and only stored while the card waits. */
const toCard = ({ id, action, status, card }, content) => ({ id, action, title: ACTIONS.find(({ name }) => name === action)?.title || action, status, card: { ...card, ...(content && { text: content }) } });

async function requireRoom(profileId) {
  await query(`UPDATE public.copilot_actions SET status = 'cancelled', input = NULL, card = card - 'text', finished_at = now()
    WHERE profile_id = $1 AND status = 'waiting' AND created_at < now() - interval '${WAITS_FOR}'`, [profileId]);
  const { rows: [{ count }] } = await query("SELECT count(*)::int AS count FROM public.copilot_actions WHERE profile_id = $1 AND created_at > now() - interval '10 minutes'", [profileId]);
  if (count >= MAX_IN_TEN_MINUTES) throw toolError(`The Copilot can do ${MAX_IN_TEN_MINUTES} things in ten minutes. Wait a little, or do it in the app.`);
}

/** What was done for a question so far. After a lost connection the person sends it again. */
export async function loadDone(user, questionId) {
  const { rows } = await query(`SELECT ${ROW} FROM public.copilot_actions WHERE profile_id = $1 AND question_id = $2 AND status IN ('done', 'waiting') ORDER BY created_at`, [user.id, questionId]);
  return rows.map((row) => toCard(row));
}

/** What the person may read about why it did not work. Everything else is only in the log. */
function explain(err, name, requestId) {
  if (err.isForModel) return err.message;
  if (err.statusCode && err.statusCode < 500) return err.message;
  if (DATABASE_REFUSALS[err.code]) return DATABASE_REFUSALS[err.code];
  if (err.code === 'P0001') return err.message; // raised by our own triggers for people to read
  console.error(JSON.stringify({ level: 'error', requestId, action: name, message: sanitizeDbErrorMessage(err) }));
  return 'It failed on the server, so nothing was changed.';
}

const recordFailure = ({ user, questionId, requestId }, name, key, failure) => query(
  `INSERT INTO public.copilot_actions (profile_id, question_id, action, action_key, status, failure, request_id, finished_at) VALUES ($1, $2, $3, $4, 'failed', $5, $6, now())`,
  [user.id, questionId, name, key, failure.slice(0, 300), requestId]
).catch((err) => console.error('[Copilot] A failed action could not be recorded:', sanitizeDbErrorMessage(err)));

const keyOf = (name, about) => crypto.createHash('sha256').update(JSON.stringify([name, about])).digest('hex');

/**
 * Two messages to one person are two actions. They are told apart by their number and not by their words, because the
 * AI may word the same message differently when the question is sent again.
 */
function numberOfText(state, name, plan) {
  if (!plan.messageTo) return 0;
  const about = JSON.stringify([name, plan.key]);
  const texts = state.texts.get(about) || [];
  if (!texts.includes(plan.card.text)) state.texts.set(about, [...texts, plan.card.text]);
  return state.texts.get(about).indexOf(plan.card.text);
}

// ─── Doing it ───────────────────────────────────────────────────────────────
const helpersOf = (context) => ({ ...context, read: (run) => readAs(context.user, run) });

/**
 * One action the model asked for: { output, card, choices }. `output` is what the model is told.
 * `context`: { user, timeZone, questionId, requestId, said, picked, hasReadTexts, state }.
 */
export async function performAction(action, wanted, context) {
  const { user, questionId, requestId, state } = context;
  const { name } = action;
  let key = keyOf(name, [wanted]);
  try {
    const plan = await action.prepare(wanted, helpersOf(context));
    key = keyOf(name, [plan.key, numberOfText(state, name, plan)]);
    await requireRoom(user.id);
    const reason = reasonToAsk(plan, context);
    if (reason) {
      const { rows: [saved] } = await query(
        `INSERT INTO public.copilot_actions (profile_id, question_id, action, action_key, status, input, card, request_id) VALUES ($1, $2, $3, $4, 'waiting', $5, $6, $7)
         ON CONFLICT (profile_id, question_id, action_key) WHERE status IN ('waiting', 'done') DO UPDATE SET request_id = EXCLUDED.request_id RETURNING ${ROW}`,
        [user.id, questionId, name, key, JSON.stringify({ wanted, timeZone: context.timeZone }), JSON.stringify({ ...plan.card, reason }), requestId]
      );
      const card = toCard(saved);
      if (saved.status === 'done') return { output: { done: true, alreadyDoneBefore: true, result: saved.card }, card };
      return { output: { done: false, waitsForConfirmation: true, why: reason, card: plan.card, note: 'Nothing has changed yet. The person sees a card and has to confirm it.' }, card };
    }

    const saved = await transaction(async (client) => {
      // A second request with the same question waits here for the first, and then finds its record.
      const { rows: [claimed] } = await client.query(
        `INSERT INTO public.copilot_actions (profile_id, question_id, action, action_key, status, request_id) VALUES ($1, $2, $3, $4, 'done', $5)
         ON CONFLICT (profile_id, question_id, action_key) WHERE status IN ('waiting', 'done') DO NOTHING RETURNING id`, [user.id, questionId, name, key, requestId]
      );
      if (!claimed) return null;
      return { row: await carryOut(client, claimed.id, plan, user), isNew: true };
    }) || { row: (await query(`SELECT ${ROW} FROM public.copilot_actions WHERE profile_id = $1 AND question_id = $2 AND action_key = $3 AND status IN ('waiting', 'done')`, [user.id, questionId, key])).rows[0] };
    if (saved.isNew) {
      state.changes += 1;
      if (plan.messageTo) state.messagedTo = plan.messageTo;
    }
    const isDone = saved.row.status === 'done';
    return { output: { done: isDone, ...(!saved.isNew && { alreadyDoneBefore: isDone, waitsForConfirmation: !isDone }), result: saved.row.card }, card: toCard(saved.row, saved.isNew && plan.card.text) };
  } catch (err) {
    const failure = explain(err, name, requestId);
    await recordFailure(context, name, key, err.choices ? 'It was not clear who is meant.' : failure);
    return { output: { done: false, error: failure }, choices: err.choices, hasFailed: true };
  }
}

/** Changes the data as the person, and completes the record as the server. */
async function carryOut(client, id, plan, user, wasConfirmed = false) {
  const { text: _text, ...card } = plan.card;
  // A few things have no rule in the database: their own service checks who may do them.
  const result = await (plan.asServer ? joinTransaction(client, () => plan.run(null, client)) : writeAs(client, user, (sql) => plan.run(sql, client)));
  if (!result?.id) throw toolError('Nothing was changed. It may have been removed, or this person may not change it.');
  const { rows: [row] } = await client.query(
    `UPDATE public.copilot_actions SET status = 'done', input = NULL, card = $2, target_type = $3, target_id = $4, was_confirmed = $5, finished_at = now() WHERE id = $1 RETURNING ${ROW}`,
    [id, JSON.stringify({ ...card, ...(result.details && { details: [...(card.details || []), ...result.details] }), link: result.link || card.link }), result.type, isId(result.id) ? result.id : null, wasConfirmed]
  );
  return row;
}

async function lockWaiting(client, user, id) {
  const { rows: [row] } = await client.query(
    `SELECT *, created_at < now() - interval '${WAITS_FOR}' AS "isOld" FROM public.copilot_actions WHERE id::text = $1 AND profile_id = $2 FOR UPDATE`, [String(id), user.id]
  );
  if (!row) throw httpError(404, 'This card does not exist.');
  return row;
}

/** Carries out a card. Everything is checked again, because rights and data may have changed since. */
export async function confirmAction(user, id, requestId) {
  let row;
  try {
    return await transaction(async (client) => {
      row = await lockWaiting(client, user, id);
      if (row.status === 'done') return toCard(row); // pressed twice
      if (row.status !== 'waiting') throw httpError(409, 'This was cancelled.');
      if (row.isOld) throw httpError(410, 'This card is more than an hour old. Ask the Copilot again.');
      const action = findAction(row.action, user.role);
      if (!action) throw httpError(403, 'Your role does not allow this.');
      const { wanted, timeZone } = row.input;
      // Reads inside the same transaction, so that it needs only one connection.
      const plan = await joinTransaction(client, () => action.prepare(wanted, helpersOf({ user, timeZone, said: [], picked: [], isConfirmed: true })));
      await client.query('UPDATE public.copilot_actions SET request_id = $2 WHERE id = $1', [row.id, requestId]);
      return toCard(await carryOut(client, row.id, plan, user, true), plan.card.text);
    });
  } catch (err) {
    if (!row || err.statusCode) throw err;
    const failure = explain(err, row.action, requestId);
    await recordFailure({ user, questionId: row.question_id, requestId }, row.action, row.action_key, failure);
    throw httpError(err.isForModel || err.code === 'P0001' || DATABASE_REFUSALS[err.code] ? 409 : 500, failure);
  }
}

export const cancelAction = (user, id) => transaction(async (client) => {
  const row = await lockWaiting(client, user, id);
  if (row.status !== 'waiting') throw httpError(409, 'This was already done or cancelled.');
  const { rows: [saved] } = await client.query(`UPDATE public.copilot_actions SET status = 'cancelled', input = NULL, card = card - 'text', finished_at = now() WHERE id = $1 RETURNING ${ROW}`, [row.id]);
  return toCard(saved);
});
