/** Leave, holidays and working schedules. The decision about a leave is a request in the Approval Centre. */
import { query, readAs, transaction } from '../db.js';
import { readChoice, readDay, readId, readList, readNumber, readText } from '../utils/fields.js';
import { httpError } from '../utils/httpError.js';
import { addDays, todayIn, workdaysIn, dayInWords } from '../utils/workdays.js';
import { cancelRequestIn, insertRequest, onDecision } from './requestService.js';
import { FILES_OF, getWorkspaceSettings, isManager, person, record } from './workspaceService.js';

const daysInWords = (first, last) => (first === last ? dayInWords(first) : `${dayInWords(first)} to ${dayInWords(last)}`);

const PARTS = ['FULL', 'MORNING', 'AFTERNOON'];
const EFFECTS = ['AWAY', 'REMOTE', 'OUT_OF_OFFICE'];
const COUNTED = "('APPROVED', 'WITHDRAWAL_REQUESTED')";
const MAX_RANGE_DAYS = 400;

const requireManager = (user) => { if (!isManager(user)) throw httpError(403, 'Only the Founder and Admins can change this.'); };
export const workspaceToday = async (client) => todayIn((await getWorkspaceSettings(client)).timezone);

/** The working schedule of one person: their own, or the one of the company. */
export async function scheduleOf(client, profileId) {
  const { rows: [schedule] } = await client.query(
    'SELECT weekdays, hours_per_day::float AS "hoursPerDay", profile_id IS NOT NULL AS "isOwn" FROM public.work_schedules WHERE profile_id = $1 OR profile_id IS NULL ORDER BY profile_id NULLS LAST LIMIT 1', [profileId]);
  return schedule;
}
export const holidaysIn = async (client, from, to) => (await client.query('SELECT day::text, name FROM public.holidays WHERE day BETWEEN $1 AND $2 ORDER BY day', [from, to])).rows;

/** How many working days a leave takes, and what that was worked out with. */
async function countDays(client, profileId, { startsOn, endsOn, part }) {
  const [schedule, holidays] = [await scheduleOf(client, profileId), await holidaysIn(client, startsOn, endsOn)];
  const workdays = workdaysIn(startsOn, endsOn, schedule, new Set(holidays.map(({ day }) => day)));
  return { days: workdays.length * (part === 'FULL' ? 1 : 0.5), basis: { weekdays: schedule.weekdays, holidays: holidays.map(({ day }) => day) } };
}

/** Allocated, used, pending and remaining days of a year. Without an entitlement there is no balance, only the days taken. */
export async function balancesOf(client, profileId, year) {
  const { rows } = await client.query(
    `SELECT c.id AS "categoryId", c.name, e.days::float AS allocated, e.basis, s.full_name AS "setBy", e.updated_at AS "setAt",
       COALESCE(sum(l.days) FILTER (WHERE l.status IN ${COUNTED}), 0)::float AS used, COALESCE(sum(l.days) FILTER (WHERE l.status = 'PENDING'), 0)::float AS pending
     FROM public.leave_categories c
     LEFT JOIN public.leave_entitlements e ON e.category_id = c.id AND e.profile_id = $1 AND e.year = $2
     LEFT JOIN public.profiles s ON s.id = e.set_by
     LEFT JOIN public.leaves l ON l.category_id = c.id AND l.profile_id = $1 AND extract(year FROM l.starts_on) = $2
     WHERE c.is_active OR e.id IS NOT NULL OR l.id IS NOT NULL
     GROUP BY c.id, e.id, s.full_name ORDER BY c.name`, [profileId, year]);
  return rows.map((row) => ({ ...row, remaining: row.allocated === null ? null : row.allocated - row.used - row.pending }));
}

const SELECT_LEAVES = `
  SELECT l.id, l.starts_on::text AS "startsOn", l.ends_on::text AS "endsOn", l.part, l.days::float AS days, l.basis, l.reason, l.status, l.request_id AS "requestId", l.created_at AS "createdAt",
    json_build_object('id', c.id, 'name', c.name, 'effect', c.effect) AS category, ${person('p')} AS person, l.profile_id = $1 AS "isMine", r.status AS "requestStatus", ${FILES_OF('request', 'l.request_id')} AS files
  FROM public.leaves l JOIN public.leave_categories c ON c.id = l.category_id JOIN public.profiles p ON p.id = l.profile_id LEFT JOIN public.requests r ON r.id = l.request_id`;

/** The leave this person may see: their own, and for managers that of their people. */
export const listLeaves = (user, { from, to, who } = {}) => readAs(user, (run) => run(
  `${SELECT_LEAVES} WHERE ($2::date IS NULL OR l.ends_on >= $2::date) AND ($3::date IS NULL OR l.starts_on <= $3::date) AND ($4::boolean IS NULL OR (l.profile_id = $1) = $4) ORDER BY l.starts_on DESC LIMIT 300`,
  [user.id, readDay(from, 'The first day'), readDay(to, 'The last day'), who === 'me' ? true : who === 'others' ? false : null]));

const getLeave = async (user, id) => {
  const [leave] = await readAs(user, (run) => run(`${SELECT_LEAVES} WHERE l.id = $2`, [user.id, id]));
  return leave;
};

/** Everything the page shows. */
export async function getLeaveOverview(user, { year: wanted } = {}) {
  const today = await workspaceToday();
  const year = readNumber(wanted, 'The year', { min: 2020, max: 2100, whole: true, fallback: Number(today.slice(0, 4)) });
  const [balances, categories, mine, holidays, schedule] = await Promise.all([
    balancesOf({ query }, user.id, year),
    query('SELECT id, name, description, effect, needs_document AS "needsDocument", allows_half_day AS "allowsHalfDay", is_active AS "isActive" FROM public.leave_categories ORDER BY name').then(({ rows }) => rows),
    listLeaves(user, { from: `${year}-01-01`, to: `${year}-12-31`, who: 'me' }),
    query('SELECT id, day::text, name FROM public.holidays WHERE extract(year FROM day) = $1 ORDER BY day', [year]).then(({ rows }) => rows),
    scheduleOf({ query }, user.id)
  ]);
  return { today, year, balances, categories, mine, holidays, schedule };
}

/** Who is away or works from home in a period, for everybody. The kind of leave and the reason stay private. */
export async function getAvailability(user, { from, to, departmentId } = {}) {
  const first = readDay(from, 'The first day', { required: true });
  const last = readDay(to, 'The last day', { required: true });
  if (last < first || last > addDays(first, MAX_RANGE_DAYS)) throw httpError(400, 'Choose a period of at most a year.');
  const department = readId(departmentId, 'The department');
  return readAs(user, async (run) => {
    const people = await run(
      `SELECT p.id, p.full_name, p.avatar_url, COALESCE((SELECT array_agg(m.department_id) FROM public.department_members m WHERE m.user_id = p.id), '{}') AS "departmentIds"
       FROM public.profiles p WHERE p.is_active AND ($1::uuid IS NULL OR EXISTS (SELECT 1 FROM public.department_members m WHERE m.user_id = p.id AND m.department_id = $1)) ORDER BY p.full_name`, [department]);
    const wanted = new Set(people.map(({ id }) => id));
    const away = await run('SELECT profile_id AS "profileId", starts_on::text AS "startsOn", ends_on::text AS "endsOn", part, effect FROM public.get_availability($1, $2)', [first, last]);
    const holidays = await run('SELECT day::text, name FROM public.holidays WHERE day BETWEEN $1 AND $2 ORDER BY day', [first, last]);
    const [standard] = await run('SELECT weekdays, hours_per_day::float AS "hoursPerDay" FROM public.work_schedules WHERE profile_id IS NULL');
    return { people, away: away.filter(({ profileId }) => wanted.has(profileId)), holidays, schedule: standard };
  });
}

/** Whether one person is away on a day, e.g. the deadline of a task. */
export async function awayBetween(run, personId, from, to) {
  return run(`SELECT starts_on::text AS "startsOn", ends_on::text AS "endsOn", part, effect FROM public.get_availability($2, $3) WHERE profile_id = $1 AND effect <> 'REMOTE'`, [personId, from, to]);
}
export const getAway = (user, { person: personId, from, to }) => readAs(user, (run) => awayBetween(run, readId(personId, 'The person', { required: true }), readDay(from, 'The first day', { required: true }), readDay(to, 'The last day', { required: true })));

/** Checks a wish for leave without saving it. The Copilot shows the result before it asks. */
export async function prepareLeave(client, user, input) {
  const { rows: [category] } = await client.query('SELECT * FROM public.leave_categories WHERE id = $1', [readId(input.categoryId, 'The kind of leave', { required: true })]);
  if (!category?.is_active) throw httpError(404, 'This kind of leave does not exist or is switched off.');
  const startsOn = readDay(input.startsOn, 'The first day', { required: true });
  const endsOn = readDay(input.endsOn, 'The last day') || startsOn;
  const part = readChoice(input.part, PARTS, 'The part of the day', 'FULL');
  if (endsOn < startsOn) throw httpError(400, 'The last day is before the first one.');
  if (part !== 'FULL' && startsOn !== endsOn) throw httpError(400, 'Half a day is possible for a single day only.');
  if (part !== 'FULL' && !category.allows_half_day) throw httpError(400, `"${category.name}" is possible for whole days only.`);
  if (startsOn.slice(0, 4) !== endsOn.slice(0, 4)) throw httpError(400, 'Make one request for each year, because balances belong to a year.');
  const today = await workspaceToday(client);
  if (startsOn < addDays(today, -60) || endsOn > addDays(today, 540)) throw httpError(400, 'Choose days from two months ago up to about a year and a half ahead.');
  if (category.needs_document && !(Array.isArray(input.files) && input.files.length)) throw httpError(400, `"${category.name}" needs a document.`);

  const { days, basis } = await countDays(client, user.id, { startsOn, endsOn, part });
  if (!days) throw httpError(400, 'There is no working day in this period.');
  const { rows: [other] } = await client.query(
    `SELECT starts_on::text AS "startsOn", ends_on::text AS "endsOn" FROM public.leaves WHERE profile_id = $1 AND status IN ('PENDING', 'APPROVED', 'WITHDRAWAL_REQUESTED') AND starts_on <= $3 AND ends_on >= $2
       AND (part = 'FULL' OR $4 = 'FULL' OR part = $4) LIMIT 1`, [user.id, startsOn, endsOn, part]);
  if (other) throw httpError(409, `You already have leave from ${other.startsOn} to ${other.endsOn}.`);
  const balance = (await balancesOf(client, user.id, Number(startsOn.slice(0, 4)))).find(({ categoryId }) => categoryId === category.id);
  if (balance?.remaining !== null && balance?.remaining !== undefined && days > balance.remaining) {
    throw httpError(409, `This takes ${days} days, but only ${Math.max(0, balance.remaining)} days of "${category.name}" are left this year.`);
  }
  return { category, startsOn, endsOn, part, days, basis, reason: readText(input.reason, 'The reason', { max: 2000 }) };
}

export async function applyForLeave(user, input) {
  const id = await transaction(async (client) => {
    // Two requests at the same moment would both find the days free.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`leave:${user.id}`]);
    const wish = await prepareLeave(client, user, input);
    const { rows: [leave] } = await client.query(
      'INSERT INTO public.leaves (profile_id, category_id, starts_on, ends_on, part, days, basis, reason) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id',
      [user.id, wish.category.id, wish.startsOn, wish.endsOn, wish.part, wish.days, JSON.stringify(wish.basis), wish.reason]);
    const when = daysInWords(wish.startsOn, wish.endsOn);
    const request = await insertRequest(client, user, {
      kind: 'LEAVE', subjectId: leave.id, title: `${wish.category.name}, ${when}`,
      description: `${wish.days} working ${wish.days === 1 ? 'day' : 'days'}${wish.part === 'FULL' ? '' : ` (${wish.part.toLowerCase()})`}.${wish.reason ? `\n\n${wish.reason}` : ''}`, files: input.files
    });
    await client.query('UPDATE public.leaves SET request_id = $2 WHERE id = $1', [leave.id, request.id]);
    await record(client, user, 'leave.requested', 'leave', leave.id, { days: wish.days });
    return leave.id;
  });
  return getLeave(user, id);
}

/** An open request is cancelled at once. Approved leave needs a decision again, unless it is over. */
export async function withdrawLeave(user, id, { reason } = {}) {
  const text = readText(reason, 'The reason', { max: 2000 });
  await transaction(async (client) => {
    const { rows: [leave] } = await client.query('SELECT l.*, l.starts_on::text AS first, l.ends_on::text AS last, c.name FROM public.leaves l JOIN public.leave_categories c ON c.id = l.category_id WHERE l.id = $1 FOR UPDATE OF l', [readId(id, 'The leave', { required: true })]);
    if (!leave || leave.profile_id !== user.id) throw httpError(404, 'This leave does not exist or is not yours.');
    if (leave.status === 'PENDING') {
      await cancelRequestIn(client, user, leave.request_id);
      return;
    }
    if (leave.status !== 'APPROVED') throw httpError(409, 'This leave cannot be cancelled any more.');
    if (leave.last < await workspaceToday(client)) throw httpError(409, 'This leave is over.');
    const request = await insertRequest(client, user, { kind: 'LEAVE', subjectId: id, title: `Withdraw ${leave.name}, ${daysInWords(leave.first, leave.last)}`, description: text });
    await client.query("UPDATE public.leaves SET status = 'WITHDRAWAL_REQUESTED', request_id = $2, updated_at = now() WHERE id = $1", [id, request.id]);
    await record(client, user, 'leave.withdrawal_requested', 'leave', id);
  });
  return getLeave(user, id);
}

onDecision('LEAVE', async (client, { request, outcome, user }) => {
  const { rows: [leave] } = await client.query('SELECT status FROM public.leaves WHERE id = $1 FOR UPDATE', [request.subject_id]);
  if (!leave) throw httpError(409, 'The leave of this request no longer exists.');
  const isWithdrawal = leave.status === 'WITHDRAWAL_REQUESTED';
  const status = isWithdrawal
    ? { APPROVED: 'CANCELLED', REJECTED: 'APPROVED', CANCELLED: 'APPROVED' }[outcome]
    : { APPROVED: 'APPROVED', REJECTED: 'REJECTED', CANCELLED: 'CANCELLED' }[outcome];
  if (!status) return; // questions leave it as it is
  await client.query('UPDATE public.leaves SET status = $2, updated_at = now() WHERE id = $1', [request.subject_id, status]);
  await record(client, user, `leave.${status.toLowerCase()}`, 'leave', request.subject_id);
});

// ---------------------------------------------------------------------------
// What Admins configure
// ---------------------------------------------------------------------------
export async function saveLeaveCategory(user, id, input) {
  requireManager(user);
  const values = [readText(input.name, 'The name', { required: true, max: 60 }), readText(input.description, 'The description', { max: 300 }), readChoice(input.effect, EFFECTS, 'The effect', 'AWAY'),
    Boolean(input.needsDocument), input.allowsHalfDay !== false, input.isActive !== false];
  try {
    const { rows: [saved] } = id
      ? await query('UPDATE public.leave_categories SET name = $1, description = $2, effect = $3, needs_document = $4, allows_half_day = $5, is_active = $6 WHERE id = $7 RETURNING id', [...values, readId(id, 'The kind of leave')])
      : await query('INSERT INTO public.leave_categories (name, description, effect, needs_document, allows_half_day, is_active) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', values);
    if (!saved) throw httpError(404, 'This kind of leave does not exist.');
    return saved.id;
  } catch (err) {
    if (err.code === '23505') throw httpError(409, 'There is already a kind of leave with this name.');
    if (err.code === '23514') throw httpError(400, 'The name must have at least 2 characters.');
    throw err;
  }
}

export async function saveHolidays(user, input) {
  requireManager(user);
  const days = readList(input.days, 'The holidays', { max: 60 }).map(({ day, name }) => ({ day: readDay(day, 'The day', { required: true }), name: readText(name, 'The name of the holiday', { required: true, max: 120 }) }));
  if (!days.length) throw httpError(400, 'Add at least one holiday.');
  if (days.some(({ name }) => name.length < 2)) throw httpError(400, 'The name must have at least 2 characters.');
  await transaction(async (client) => {
    for (const { day, name } of days) await client.query('INSERT INTO public.holidays (day, name, created_by) VALUES ($1, $2, $3) ON CONFLICT (day) DO UPDATE SET name = EXCLUDED.name', [day, name, user.id]);
  });
  return days.length;
}
export async function removeHoliday(user, id) {
  requireManager(user);
  const { rowCount } = await query('DELETE FROM public.holidays WHERE id = $1', [readId(id, 'The holiday')]);
  if (!rowCount) throw httpError(404, 'This holiday does not exist.');
}

/** People with their schedule and entitlements of a year, for the Founder and Admins. */
export async function getPolicies(user, year) {
  requireManager(user);
  const wanted = readNumber(year, 'The year', { min: 2020, max: 2100, whole: true, required: true });
  const [standard, people] = await Promise.all([
    query('SELECT weekdays, hours_per_day::float AS "hoursPerDay", updated_by IS NOT NULL AS "isConfirmed" FROM public.work_schedules WHERE profile_id IS NULL').then(({ rows }) => rows[0]),
    query(`SELECT p.id, p.full_name, p.avatar_url, (SELECT json_build_object('weekdays', w.weekdays, 'hoursPerDay', w.hours_per_day::float) FROM public.work_schedules w WHERE w.profile_id = p.id) AS schedule,
        COALESCE((SELECT json_agg(json_build_object('categoryId', e.category_id, 'days', e.days::float, 'basis', e.basis)) FROM public.leave_entitlements e WHERE e.profile_id = p.id AND e.year = $1), '[]') AS entitlements
      FROM public.profiles p WHERE p.is_active ORDER BY p.full_name`, [wanted]).then(({ rows }) => rows)
  ]);
  return { standard, people };
}

/** The schedule of the company (without a person) or of one person. `null` weekdays give them the one of the company again. */
export async function saveSchedule(user, { profileId, weekdays, hoursPerDay }) {
  requireManager(user);
  const id = readId(profileId, 'The person');
  if (id && weekdays === null) {
    await query('DELETE FROM public.work_schedules WHERE profile_id = $1', [id]);
    return;
  }
  const days = [...new Set(readList(weekdays, 'The working days', { max: 7 }))].sort();
  if (!days.length || !days.every((day) => Number.isInteger(day) && day >= 1 && day <= 7)) throw httpError(400, 'Choose at least one working day.');
  const hours = readNumber(hoursPerDay, 'The hours per day', { min: 0.5, max: 24, required: true });
  await transaction(async (client) => {
    await client.query(
      `INSERT INTO public.work_schedules (profile_id, weekdays, hours_per_day, updated_by) VALUES ($1, $2, $3, $4)
       ON CONFLICT ((COALESCE(profile_id, '00000000-0000-0000-0000-000000000000'::uuid))) DO UPDATE SET weekdays = EXCLUDED.weekdays, hours_per_day = EXCLUDED.hours_per_day, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [id, days, hours, user.id]);
    if (id) await record(client, user, 'schedule.changed', 'profile', id, { weekdays: days, hours });
  });
}

/** Gives people a number of days of one kind for a year. `basis` says why, e.g. the policy of the company. */
export async function saveEntitlements(user, input) {
  requireManager(user);
  const year = readNumber(input.year, 'The year', { min: 2020, max: 2100, whole: true, required: true });
  const categoryId = readId(input.categoryId, 'The kind of leave', { required: true });
  const people = readList(input.profileIds, 'The people', { max: 500 }).map((id) => readId(id, 'The person', { required: true }));
  const days = readNumber(input.days, 'The days', { min: 0, max: 366, required: true });
  const basis = readText(input.basis, 'The reason for this number', { required: true, max: 500 });
  if (basis.length < 3) throw httpError(400, 'Say what the number is based on, for example the policy.');
  if (!people.length) throw httpError(400, 'Choose at least one person.');
  await transaction(async (client) => {
    await client.query(
      `INSERT INTO public.leave_entitlements (profile_id, category_id, year, days, basis, set_by) SELECT p.id, $2, $3, $4, $5, $6 FROM public.profiles p WHERE p.id = ANY($1::uuid[])
       ON CONFLICT (profile_id, category_id, year) DO UPDATE SET days = EXCLUDED.days, basis = EXCLUDED.basis, set_by = EXCLUDED.set_by, updated_at = now()`, [people, categoryId, year, days, basis, user.id]);
    for (const id of people) await record(client, user, 'entitlement.set', 'profile', id, { categoryId, year, days, basis });
  });
}
