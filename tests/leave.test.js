import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTestDatabase } from './helpers/testDatabase.js';
import { startTestApi } from './helpers/testApi.js';
import { addDays, mondayOf, todayIn, workdaysIn } from '../server/utils/workdays.js';

const today = todayIn('Asia/Kolkata');
// Far enough ahead to be in one year for most of the time; the year is taken from the days.
const monday = (() => { const day = mondayOf(addDays(today, 21)); return day.slice(0, 4) === addDays(day, 11).slice(0, 4) ? day : mondayOf(addDays(today, 42)); })();
const year = Number(monday.slice(0, 4));

describe('Leave and availability', () => {
  let t, api, founder, admin, lead, member, colleague;
  const categories = {};
  before(async () => {
    t = await useTestDatabase();
    api = await startTestApi();
    [founder, admin, lead, member, colleague] = await Promise.all([t.createUser('Boss', 'FOUNDER'), t.createUser('Asha', 'ADMIN'), t.createUser('Lead'), t.createUser('Mina'), t.createUser('Colleague')]);
    const { id } = (await t.query("INSERT INTO public.departments (name, manager_id) VALUES ('Design', $1) RETURNING id", [lead.id])).rows[0];
    for (const person of [lead, member]) await t.query('INSERT INTO public.department_members (department_id, user_id) VALUES ($1, $2)', [id, person.id]);
    for (const row of (await t.query('SELECT id, name FROM public.leave_categories')).rows) categories[row.name] = row.id;
  });
  after(() => api.close());

  const send = (user, method, path, body) => api.request(user, method, `/api/v1/leave${path}`, body);
  const apply = (user, input) => send(user, 'POST', '/', { categoryId: categories['Casual leave'], startsOn: monday, ...input });
  const decide = async (user, leave, decision, note = 'ok') => {
    const { stageId } = (await api.request(user, 'GET', `/api/v1/requests/${leave.requestId}`)).body.request;
    return api.request(user, 'POST', `/api/v1/requests/${leave.requestId}/decision`, { decision, note, stageId });
  };
  const statusOf = async ({ id }) => (await t.query('SELECT status FROM public.leaves WHERE id = $1', [id])).rows[0].status;

  it('counts working days only, without weekends and holidays', async () => {
    assert.deepEqual(workdaysIn('2026-12-24', '2026-12-29', { weekdays: [1, 2, 3, 4, 5] }, new Set(['2026-12-25'])), ['2026-12-24', '2026-12-28', '2026-12-29']);
    assert.equal((await send(member, 'POST', '/holidays', { days: [{ day: addDays(monday, 2), name: 'Festival' }] })).status, 403);
    assert.equal((await send(admin, 'POST', '/holidays', { days: [{ day: addDays(monday, 2), name: 'Festival' }] })).status, 201);
    const { status, body } = await apply(member, { endsOn: addDays(monday, 7), reason: 'Family' });
    assert.equal(status, 201, JSON.stringify(body));
    assert.equal(body.leave.days, 5, 'six weekdays, one of them a holiday');
    assert.deepEqual(body.leave.basis.holidays, [addDays(monday, 2)]);
    assert.equal(body.leave.status, 'PENDING');

    assert.equal((await apply(member, { startsOn: addDays(monday, 1) })).status, 409, 'the days are taken');
    assert.equal((await decide(member, body.leave, 'APPROVE')).status, 403);
    assert.equal((await decide(lead, body.leave, 'APPROVE')).status, 200);
    assert.equal(await statusOf(body.leave), 'APPROVED');
  });

  it('tells colleagues that somebody is away, but not why', async () => {
    const { body } = await send(colleague, 'GET', `/availability?from=${monday}&to=${addDays(monday, 13)}`);
    assert.deepEqual(body.away, [{ profileId: member.id, startsOn: monday, endsOn: addDays(monday, 7), part: 'FULL', effect: 'AWAY' }]);
    assert.ok(!JSON.stringify(body).includes('Casual') && !JSON.stringify(body).includes('Family'));
    assert.equal(body.holidays.length, 1);
    assert.equal((await t.as(colleague, 'SELECT 1 FROM public.leaves')).rows.length, 0);
    assert.equal((await t.as(lead, 'SELECT 1 FROM public.leaves')).rows.length, 1);
    assert.equal((await send(colleague, 'GET', `/away?person=${member.id}&from=${monday}&to=${monday}`)).body.away.length, 1);
  });

  it('withdraws approved leave only after a decision', async () => {
    const [leave] = (await send(member, 'GET', '/?who=me')).body.leaves;
    assert.equal((await send(colleague, 'POST', `/${leave.id}/withdraw`)).status, 404);
    const asked = (await send(member, 'POST', `/${leave.id}/withdraw`, { reason: 'Plans changed' })).body.leave;
    assert.equal(asked.status, 'WITHDRAWAL_REQUESTED');
    assert.equal((await send(member, 'POST', `/${leave.id}/withdraw`)).status, 409);
    await decide(lead, asked, 'REJECT', 'Too late');
    assert.equal(await statusOf(leave), 'APPROVED');
    const again = (await send(member, 'POST', `/${leave.id}/withdraw`)).body.leave;
    await decide(lead, again, 'APPROVE');
    assert.equal(await statusOf(leave), 'CANCELLED');
    assert.equal((await send(colleague, 'GET', `/availability?from=${monday}&to=${addDays(monday, 13)}`)).body.away.length, 0);
  });

  it('knows a balance only when an Admin set one, and does not exceed it', async () => {
    const balance = async () => (await send(member, 'GET', `/overview?year=${year}`)).body.balances.find(({ name }) => name === 'Casual leave');
    assert.deepEqual([(await balance()).allocated, (await balance()).remaining], [null, null]);
    const input = { year, categoryId: categories['Casual leave'], profileIds: [member.id], days: 3, basis: 'Leave policy of the company' };
    assert.equal((await send(lead, 'PUT', '/entitlements', input)).status, 403);
    assert.equal((await send(admin, 'PUT', '/entitlements', { ...input, basis: '' })).status, 400);
    assert.equal((await send(admin, 'PUT', '/entitlements', input)).status, 200);

    const half = (await apply(member, { part: 'MORNING' })).body.leave;
    assert.equal(half.days, 0.5);
    assert.deepEqual([(await balance()).pending, (await balance()).remaining, (await balance()).basis], [0.5, 2.5, input.basis]);
    assert.equal((await apply(member, { startsOn: monday, part: 'AFTERNOON' })).status, 201, 'the other half is free');
    const tooLong = await apply(member, { startsOn: addDays(monday, 7), endsOn: addDays(monday, 10) });
    assert.equal(tooLong.status, 409);
    assert.match(tooLong.body.error, /only 2 days/);
    assert.equal((await send(member, 'POST', `/${half.id}/withdraw`)).body.leave.status, 'CANCELLED', 'open leave ends at once');
    assert.equal((await balance()).remaining, 2.5);
  });

  it('books the same days once when two requests arrive together', async () => {
    const answers = await Promise.all([1, 2].map(() => apply(colleague, { endsOn: addDays(monday, 1) })));
    assert.deepEqual(answers.map(({ status }) => status).sort(), [201, 409]);
  });

  it('uses the schedule of the person', async () => {
    assert.equal((await send(admin, 'PUT', '/schedule', { profileId: lead.id, weekdays: [1, 2], hoursPerDay: 6 })).status, 200);
    assert.equal((await send(member, 'PUT', '/schedule', { weekdays: [1], hoursPerDay: 1 })).status, 403);
    const { body } = await apply(lead, { endsOn: addDays(monday, 4) });
    assert.equal(body.leave.days, 2);
    assert.equal((await decide(admin, body.leave, 'APPROVE')).status, 200, 'the manager needs an Admin');
    assert.equal((await apply(lead, { startsOn: addDays(monday, 9) })).status, 400, 'no working day');
    await send(admin, 'PUT', '/schedule', { profileId: lead.id, weekdays: null });
    assert.equal((await send(admin, 'GET', `/policies?year=${year}`)).body.people.find(({ id }) => id === lead.id).schedule, null);
  });

  it('refuses wrong input', async () => {
    for (const input of [{ startsOn: '' }, { startsOn: 'soon' }, { endsOn: addDays(monday, -1) }, { endsOn: addDays(monday, 1), part: 'MORNING' }, { categoryId: crypto.randomUUID() }, { startsOn: '2020-01-06' }]) {
      assert.ok([400, 404].includes((await apply(founder, input)).status), JSON.stringify(input));
    }
    await send(admin, 'POST', '/categories', { name: 'Medical', needsDocument: true });
    const { id } = (await t.query("SELECT id FROM public.leave_categories WHERE name = 'Medical'")).rows[0];
    assert.match((await apply(founder, { categoryId: id })).body.error, /document/);
    assert.equal((await send(admin, 'POST', '/categories', { name: 'medical' })).status, 409);
    await assert.rejects(t.as(member, "UPDATE public.leaves SET status = 'APPROVED'"), /permission denied/);
  });
});
