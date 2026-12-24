/** Recorded hours and weekly timesheets. Only what a person starts or writes is recorded; nothing is watched. */
import { query, readAs, transaction } from '../db.js';
import { readDay, readId, readNumber, readText } from '../utils/fields.js';
import { httpError } from '../utils/httpError.js';
import { addDays, mondayOf } from '../utils/workdays.js';
import { workspaceToday } from './leaveService.js';
import { cancelRequestIn, insertRequest, onDecision, resubmitRequestIn } from './requestService.js';
import { isInProject, notify, person, record } from './workspaceService.js';

const DAY_SECONDS = 86_400;
const REMIND_AFTER_HOURS = 10;
const LINK = '/time';

/** The seconds of an entry up to now. */
const SECONDS = "LEAST(86400, e.seconds + CASE WHEN e.running_since IS NULL THEN 0 ELSE extract(epoch FROM now() - e.running_since)::int END)";
const SELECT_ENTRIES = `
  SELECT e.id, e.work_date::text AS "workDate", e.seconds, e.timer, e.running_since AS "runningSince", e.description, e.is_billable AS "isBillable", e.profile_id AS "profileId",
    e.task_id AS "taskId", t.title AS "taskTitle", e.project_id AS "projectId", x.name AS "projectName"
  FROM public.time_entries e LEFT JOIN public.tasks t ON t.id = e.task_id LEFT JOIN public.projects x ON x.id = e.project_id`;

/** The database refuses changes to a week that was sent. Its message is written for people. */
const asAnswer = (err) => (err.code === 'P0001' ? httpError(409, err.message) : err);
const change = async (run) => {
  try {
    return await transaction(run);
  } catch (err) {
    throw asAnswer(err);
  }
};

/** The task and project of an entry. Only ones this person can see; a task brings its project. */
async function readTarget(user, { taskId, projectId }) {
  const task = readId(taskId, 'The task');
  const project = readId(projectId, 'The project');
  if (!task && !project) return { task: null, project: null };
  if (task) {
    const [row] = await readAs(user, (run) => run('SELECT id, project_id FROM public.tasks WHERE id = $1', [task]));
    if (!row) throw httpError(404, 'This task does not exist or you do not have access to it.');
    return { task, project: row.project_id };
  }
  if (!await isInProject({ query }, user, project)) throw httpError(404, 'This project does not exist or you are not in its team.');
  return { task: null, project };
}

// ---------------------------------------------------------------------------
// The timer: one per person
// ---------------------------------------------------------------------------
export const getTimer = async (user) => (await query(`${SELECT_ENTRIES} WHERE e.profile_id = $1 AND e.timer IS NOT NULL`, [user.id])).rows[0] || null;

export async function startTimer(user, input = {}) {
  const { task, project } = await readTarget(user, input);
  const today = await workspaceToday();
  try {
    await change((client) => client.query(
      "INSERT INTO public.time_entries (profile_id, task_id, project_id, description, work_date, is_billable, timer, running_since) VALUES ($1, $2, $3, $4, $5, $6, 'RUNNING', now())",
      [user.id, task, project, readText(input.description, 'The description', { max: 1000 }), today, Boolean(input.isBillable)]));
  } catch (err) {
    if (err.code === '23505') throw httpError(409, 'You already have a timer. Stop it before you start another one.');
    throw err;
  }
  return getTimer(user);
}

const TIMER_STEPS = {
  pause: ["timer = 'PAUSED', running_since = NULL", "timer = 'RUNNING'", 'Your timer is not running.'],
  resume: ["timer = 'RUNNING', running_since = now()", "timer = 'PAUSED'", 'You have no paused timer.'],
  stop: ['timer = NULL, running_since = NULL', 'timer IS NOT NULL', 'You have no timer.']
};
export async function changeTimer(user, step) {
  if (!Object.hasOwn(TIMER_STEPS, step)) throw httpError(400, 'A timer can be paused, resumed or stopped.');
  const [set, where, message] = TIMER_STEPS[step];
  const keep = step === 'resume' ? '' : `seconds = ${SECONDS.replaceAll('e.', '')}, `;
  const { rows: [entry] } = await change((client) => client.query(`UPDATE public.time_entries SET ${keep}${set}, updated_at = now() WHERE profile_id = $1 AND ${where} RETURNING id, seconds`, [user.id]));
  if (!entry) throw httpError(409, message);
  return { timer: await getTimer(user), entry };
}

/** Reminds once when a timer runs for very long. It is not stopped: only the person changes their time. */
export async function remindOfLongTimers(client) {
  const { rows } = await client.query(
    `UPDATE public.time_entries SET reminded_at = now() WHERE timer = 'RUNNING' AND reminded_at IS NULL AND running_since < now() - interval '${REMIND_AFTER_HOURS} hours' RETURNING profile_id, id`);
  for (const { profile_id: to, id } of rows) {
    await notify(client, { to, kind: 'time', type: 'TIMER_LONG', title: 'Your timer is still running', message: `It has been running for more than ${REMIND_AFTER_HOURS} hours. Stop it if you forgot it.`, link: LINK, referenceId: id });
  }
  return rows.length;
}

// ---------------------------------------------------------------------------
// Entries written by hand
// ---------------------------------------------------------------------------
export async function saveEntry(user, id, input) {
  const { task, project } = await readTarget(user, input);
  const day = readDay(input.workDate, 'The day', { required: true });
  const seconds = readNumber(input.seconds, 'The time', { min: 60, max: DAY_SECONDS, whole: true, required: true });
  if (day > await workspaceToday()) throw httpError(400, 'Time can be entered up to today.');
  const values = [user.id, task, project, readText(input.description, 'The description', { max: 1000 }), day, seconds, Boolean(input.isBillable)];
  const entryId = id && readId(id, 'The entry', { required: true });
  return change(async (client) => {
    // Without the lock two entries at the same moment could make a day longer than it is.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`time:${user.id}`]);
    const { rows: [{ total }] } = await client.query('SELECT COALESCE(sum(seconds), 0)::int AS total FROM public.time_entries WHERE profile_id = $1 AND work_date = $2 AND id IS DISTINCT FROM $3', [user.id, day, entryId]);
    if (total + seconds > DAY_SECONDS) throw httpError(400, 'This day would have more than 24 hours.');
    const { rows: [saved] } = entryId
      ? await client.query('UPDATE public.time_entries SET task_id = $2, project_id = $3, description = $4, work_date = $5, seconds = $6, is_billable = $7, updated_at = now() WHERE id = $8 AND profile_id = $1 AND timer IS NULL RETURNING id', [...values, entryId])
      : await client.query('INSERT INTO public.time_entries (profile_id, task_id, project_id, description, work_date, seconds, is_billable) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id', values);
    if (!saved) throw httpError(404, 'This entry does not exist, is not yours, or its timer is still open.');
    return saved.id;
  });
}

export async function deleteEntry(user, id) {
  const { rowCount } = await change((client) => client.query('DELETE FROM public.time_entries WHERE id = $1 AND profile_id = $2', [readId(id, 'The entry', { required: true }), user.id]));
  if (!rowCount) throw httpError(404, 'This entry does not exist or is not yours.');
}

// ---------------------------------------------------------------------------
// Weeks
// ---------------------------------------------------------------------------
const SELECT_SHEETS = `
  SELECT s.id, s.week_start::text AS "weekStart", s.status, s.seconds, s.request_id AS "requestId", s.submitted_at AS "submittedAt", s.decided_at AS "decidedAt", r.status AS "requestStatus", ${person('p')} AS person
  FROM public.timesheets s JOIN public.profiles p ON p.id = s.profile_id LEFT JOIN public.requests r ON r.id = s.request_id`;

/** One week of a person: entries, the state of the timesheet and what changed after it was sent. `sheet` opens a week from its request. */
export async function getWeek(user, { week, person: wanted, sheet: sheetId } = {}) {
  const today = await workspaceToday();
  return readAs(user, async (run) => {
    let sheet = null;
    if (sheetId) {
      [sheet] = await run(`${SELECT_SHEETS} WHERE s.id = $1`, [readId(sheetId, 'The timesheet')]);
      if (!sheet) throw httpError(404, 'This timesheet does not exist or you do not have access to it.');
    }
    const personId = sheet?.person.id || readId(wanted, 'The person') || user.id;
    const from = sheet?.weekStart || mondayOf(readDay(week, 'The week') || today);
    sheet ||= (await run(`${SELECT_SHEETS} WHERE s.profile_id = $1 AND s.week_start = $2`, [personId, from]))[0] || null;
    const entries = await run(`${SELECT_ENTRIES} WHERE e.profile_id = $1 AND e.work_date BETWEEN $2 AND $3 ORDER BY e.work_date, e.created_at`, [personId, from, addDays(from, 6)]);
    const changes = sheet ? await run('SELECT id::int, action, before, after, created_at AS "at" FROM public.time_entry_changes WHERE timesheet_id = $1 ORDER BY id DESC LIMIT 100', [sheet.id]) : [];
    const [about] = await run(`SELECT ${person('p')} AS person FROM public.profiles p WHERE p.id = $1`, [personId]);
    return { today, weekStart: from, weekEnd: addDays(from, 6), person: about?.person || null, isMine: personId === user.id, entries, sheet, changes };
  });
}

export const listSheets = (user, { status } = {}) => readAs(user, (run) => run(
  `${SELECT_SHEETS} WHERE s.profile_id <> $1 AND ($2::text IS NULL OR s.status = $2) ORDER BY s.week_start DESC, p.full_name LIMIT 200`, [user.id, readText(status, 'The status', { max: 20 }) || null]));

/** Sends a week for approval, the first time or again after a correction. */
export async function submitWeek(user, { week, note }) {
  const from = mondayOf(readDay(week, 'The week', { required: true }));
  await change(async (client) => {
    if (from > await workspaceToday(client)) throw httpError(400, 'This week has not started yet.');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`time:${user.id}`]);
    const { rows: [sum] } = await client.query(
      'SELECT COALESCE(sum(seconds), 0)::int AS seconds, bool_or(timer IS NOT NULL) AS "hasTimer" FROM public.time_entries WHERE profile_id = $1 AND work_date BETWEEN $2 AND $3', [user.id, from, addDays(from, 6)]);
    if (sum.hasTimer) throw httpError(409, 'Stop your timer before you send this week.');
    if (!sum.seconds) throw httpError(400, 'There is no time in this week.');
    const { rows: [sheet] } = await client.query(
      'SELECT s.*, r.status AS "requestStatus" FROM public.timesheets s LEFT JOIN public.requests r ON r.id = s.request_id WHERE s.profile_id = $1 AND s.week_start = $2 FOR UPDATE OF s', [user.id, from]);
    if (sheet && ['SUBMITTED', 'APPROVED'].includes(sheet.status)) throw httpError(409, 'This week was already sent.');
    const { rows: [{ id }] } = await client.query(
      `INSERT INTO public.timesheets (profile_id, week_start, seconds) VALUES ($1, $2, $3)
       ON CONFLICT (profile_id, week_start) DO UPDATE SET seconds = EXCLUDED.seconds, status = 'SUBMITTED', submitted_at = now(), decided_at = NULL RETURNING id`, [user.id, from, sum.seconds]);
    const description = `${(sum.seconds / 3600).toFixed(1)} hours from ${from} to ${addDays(from, 6)}.${readText(note, 'The note', { max: 1000 }) ? `\n\n${note.trim()}` : ''}`;
    // The approver asked for changes: the same request goes on, so its history stays together.
    if (sheet?.requestStatus === 'CHANGES_REQUESTED') {
      await resubmitRequestIn(client, user, sheet.request_id, { description });
      return;
    }
    const request = await insertRequest(client, user, { kind: 'TIMESHEET', subjectId: id, title: `Timesheet, week of ${from}`, description });
    await client.query('UPDATE public.timesheets SET request_id = $2 WHERE id = $1', [id, request.id]);
    await record(client, user, 'timesheet.submitted', 'timesheet', id, { seconds: sum.seconds });
  });
  return getWeek(user, { week: from });
}

/** Opens a week again: at once while nobody decided, and after a decision when it was approved. */
export async function reopenWeek(user, { week, reason }) {
  const from = mondayOf(readDay(week, 'The week', { required: true }));
  await change(async (client) => {
    const { rows: [sheet] } = await client.query(
      'SELECT s.*, r.status AS "requestStatus" FROM public.timesheets s LEFT JOIN public.requests r ON r.id = s.request_id WHERE s.profile_id = $1 AND s.week_start = $2 FOR UPDATE OF s', [user.id, from]);
    if (!sheet) throw httpError(404, 'This week was not sent yet.');
    if (sheet.status === 'SUBMITTED') {
      await cancelRequestIn(client, user, sheet.request_id);
      return;
    }
    if (sheet.status !== 'APPROVED') throw httpError(409, 'This week is open already.');
    if (['PENDING', 'CHANGES_REQUESTED'].includes(sheet.requestStatus)) throw httpError(409, 'You already asked for a correction of this week.');
    const text = readText(reason, 'The reason', { required: true, max: 2000 });
    const request = await insertRequest(client, user, { kind: 'TIMESHEET', subjectId: sheet.id, title: `Correct the timesheet, week of ${from}`, description: text });
    await client.query('UPDATE public.timesheets SET request_id = $2 WHERE id = $1', [sheet.id, request.id]);
    await record(client, user, 'timesheet.correction_requested', 'timesheet', sheet.id, { reason: text });
  });
  return getWeek(user, { week: from });
}

onDecision('TIMESHEET', async (client, { request, outcome, user }) => {
  const { rows: [sheet] } = await client.query('SELECT status, profile_id, week_start::text AS week FROM public.timesheets WHERE id = $1 FOR UPDATE', [request.subject_id]);
  if (!sheet) throw httpError(409, 'The timesheet of this request no longer exists.');
  if (sheet.status === 'APPROVED') { // The question was whether it may be corrected.
    if (outcome !== 'APPROVED') return;
  } else if (outcome === 'RESUBMITTED') {
    const { rows: [{ seconds }] } = await client.query(
      'SELECT COALESCE(sum(seconds), 0)::int AS seconds FROM public.time_entries WHERE profile_id = $1 AND work_date BETWEEN $2 AND $3 AND timer IS NULL', [sheet.profile_id, sheet.week, addDays(sheet.week, 6)]);
    await client.query("UPDATE public.timesheets SET status = 'SUBMITTED', seconds = $2, submitted_at = now(), decided_at = NULL WHERE id = $1", [request.subject_id, seconds]);
    return;
  }
  const status = sheet.status === 'APPROVED' ? 'CORRECTION' : { APPROVED: 'APPROVED', REJECTED: 'REJECTED', CHANGES_REQUESTED: 'CORRECTION', CANCELLED: 'WITHDRAWN' }[outcome];
  await client.query('UPDATE public.timesheets SET status = $2, decided_at = now() WHERE id = $1', [request.subject_id, status]);
  await record(client, user, `timesheet.${status.toLowerCase()}`, 'timesheet', request.subject_id);
});

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------
/** Hours of a period by project, task, person and day, and estimated against recorded hours. Only entries this person may see. */
export async function getTimeReport(user, { from, to, person: personId, project, department } = {}) {
  const first = readDay(from, 'The first day', { required: true });
  const last = readDay(to, 'The last day', { required: true });
  if (last < first || last > addDays(first, 400)) throw httpError(400, 'Choose a period of at most a year.');
  const values = [first, last, readId(personId, 'The person'), readId(project, 'The project'), readId(department, 'The department')];
  const where = `e.work_date BETWEEN $1 AND $2 AND ($3::uuid IS NULL OR e.profile_id = $3) AND ($4::uuid IS NULL OR e.project_id = $4)
    AND ($5::uuid IS NULL OR EXISTS (SELECT 1 FROM public.department_members m WHERE m.user_id = e.profile_id AND m.department_id = $5))`;
  return readAs(user, async (run) => {
    const group = (select, by, joins = '') => run(`SELECT ${select}, sum(${SECONDS})::int AS seconds FROM public.time_entries e ${joins} WHERE ${where} GROUP BY ${by} ORDER BY seconds DESC LIMIT 200`, values);
    const [totals] = await run(`SELECT COALESCE(sum(${SECONDS}), 0)::int AS seconds, COALESCE(sum(${SECONDS}) FILTER (WHERE e.is_billable), 0)::int AS "billableSeconds", count(DISTINCT e.profile_id)::int AS people FROM public.time_entries e WHERE ${where}`, values);
    return {
      totals,
      projects: await group('x.id, x.name', 'x.id', 'LEFT JOIN public.projects x ON x.id = e.project_id'),
      people: await group(`${person('p')} AS person`, 'p.id', 'JOIN public.profiles p ON p.id = e.profile_id'),
      days: (await group('e.work_date::text AS day', 'e.work_date')).sort((a, b) => a.day.localeCompare(b.day)),
      // The estimate covers the whole task, so it is compared with all hours of the task and not only with this period.
      tasks: await run(
        `SELECT t.id, t.title, t.status, x.name AS "projectName", t.estimated_hours::float AS "estimatedHours", w.seconds,
           (SELECT COALESCE(sum(${SECONDS}), 0) FROM public.time_entries e WHERE e.task_id = t.id)::int AS "totalSeconds"
         FROM (SELECT e.task_id, sum(${SECONDS})::int AS seconds FROM public.time_entries e WHERE ${where} AND e.task_id IS NOT NULL GROUP BY e.task_id) w
         JOIN public.tasks t ON t.id = w.task_id LEFT JOIN public.projects x ON x.id = t.project_id ORDER BY w.seconds DESC LIMIT 200`, values)
    };
  });
}
