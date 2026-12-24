import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { query } from '../server/db.js';
import { SEARCH_KINDS } from '../server/services/searchService.js';
import { startTestApi } from './helpers/testApi.js';
import { useTestDatabase } from './helpers/testDatabase.js';

describe('Search over the whole workspace', () => {
  let t, api, founder, admin, member, other;
  const one = async (sql, params) => (await query(sql, params)).rows[0].id;
  const search = async (user, q, kind) => {
    const { status, body } = await api.request(user, 'GET', `/api/v1/search?${new URLSearchParams({ q, ...(kind && { kind }) })}`);
    assert.equal(status, 200, body.error);
    return Object.fromEntries(body.groups.map((group) => [group.kind, group]));
  };
  const titles = (group) => (group?.items || []).map(({ title }) => title);

  before(async () => {
    t = await useTestDatabase();
    api = await startTestApi();
    [founder, admin, member, other] = [await t.createUser('Fay', 'FOUNDER'), await t.createUser('Ada', 'ADMIN'), await t.createUser('Zebra Mia'), await t.createUser('Otto')];
    const department = await one("INSERT INTO public.departments (name) VALUES ('Zebra department') RETURNING id");
    await query("INSERT INTO public.tasks (title, status, priority, deadline, assigned_to, assigned_by, department_id) VALUES ('Paint the zebra', 'TODO', 'LOW', '2099-01-31', $1, $2, $3), ('Secret zebra plan', 'TODO', 'LOW', '2099-01-31', $4, $2, NULL)", [member.id, admin.id, department, other.id]);
    await query("INSERT INTO public.projects (name, owner_id, description) VALUES ('Safari', $1, 'With a zebra')", [admin.id]);
    const meeting = await one("INSERT INTO public.meetings (title, start_time, end_time, created_by) VALUES ('Planning', now(), now() + interval '1 hour', $1) RETURNING id", [admin.id]);
    await query("INSERT INTO public.meeting_workspaces (meeting_id, notes) VALUES ($1, 'We talked about the zebra')", [meeting]);
    const [open, closed] = [await one("INSERT INTO public.kb_spaces (name, access, created_by) VALUES ('Handbook', 'WORKSPACE', $1) RETURNING id", [admin.id]), await one("INSERT INTO public.kb_spaces (name, access, created_by) VALUES ('Board', 'RESTRICTED', $1) RETURNING id", [founder.id])];
    await query("INSERT INTO public.kb_articles (space_id, owner_id, title, body, version, published_at) VALUES ($1, $3, 'Zebra care', 'Water', 1, now()), ($2, $3, 'Zebra budget', 'Money', 1, now()), ($1, $3, 'Zebra draft', '', 0, NULL)", [open, closed, admin.id]);
    const category = await one("SELECT id FROM public.request_categories WHERE key = 'other'");
    await query("INSERT INTO public.requests (category_id, requester_id, title, due_at) VALUES ($1, $2, 'Buy a zebra', now()), ($1, $3, 'My own zebra', now())", [category, member.id, other.id]);
    await query("INSERT INTO public.incidents (title, type, severity, reporter_id) VALUES ('Zebra escaped', 'SECURITY', 'P1', $1), ('Zebra page is slow', 'PERFORMANCE', 'P3', $1)", [admin.id]);
    await query("INSERT INTO public.goals (level, title, owner_id, created_by, starts_on, target_on, visibility) VALUES ('INDIVIDUAL', 'Ride a zebra', $1, $1, '2026-01-01', '2026-12-31', 'PRIVATE')", [member.id]);
    await query("INSERT INTO public.clients (name, owner_id, created_by) VALUES ('Zebra Foods', $1, $1), ('Secret zebra client', $2, $2)", [member.id, admin.id]);
    await query("INSERT INTO public.journeys (kind, status, full_name, email, role, day, profile_id, requested_by) VALUES ('ONBOARDING', 'ACTIVE', 'Zebra Mia', 'mia@example.com', 'MEMBER', '2026-01-05', $1, $2)", [member.id, admin.id]);
    await query("INSERT INTO public.skills (name, kind, created_by) VALUES ('Zebra care', 'TECHNICAL', $1)", [admin.id]);
    await query("INSERT INTO public.learning_paths (title, owner_id, is_shared) VALUES ('Become a zebra expert', $1, true), ('Private zebra notes', $2, false)", [admin.id, other.id]);
    await query("INSERT INTO public.expenses (profile_id, category_id, title, amount, currency, spent_on) SELECT x, (SELECT id FROM public.expense_categories LIMIT 1), 'Zebra food', 12, 'INR', '2026-01-05' FROM unnest($1::uuid[]) x", [[member.id, admin.id]]);
    await query("INSERT INTO public.time_entries (profile_id, description, work_date, seconds) VALUES ($1, 'Fed the zebra', '2026-01-05', 5400)", [member.id]);
  });
  after(() => api.close());

  it('finds every kind of record, with a page to open', async () => {
    const found = await search(member, 'zebra');
    assert.deepEqual(Object.keys(found), SEARCH_KINDS);
    assert.deepEqual(['tasks', 'people', 'meetings', 'articles', 'goals', 'time'].map((kind) => titles(found[kind])), [['Paint the zebra'], ['Zebra Mia'], ['Planning'], ['Zebra care'], ['Ride a zebra'], ['Fed the zebra']]);
    for (const { items } of Object.values(found)) for (const { link } of items) assert.match(link, /^\/[a-z]+[/?]/);
    assert.equal(found.time.items[0].detail, 'Zebra Mia, 05 Jan 2026, 1.5 h');
  });

  it('shows nobody what they may not open', async () => {
    const found = await search(other, 'zebra');
    assert.deepEqual([titles(found.tasks), titles(found.requests), titles(found.articles), found.goals, found.time, found.clients, found.journeys, found.expenses], [['Secret zebra plan'], ['My own zebra'], ['Zebra care'], undefined, undefined, undefined, undefined, undefined]);
    assert.deepEqual([titles(found.learning).sort(), found.skills.items[0].detail], [['Become a zebra expert', 'Private zebra notes'], '0 people']);
    const mine = await search(member, 'zebra');
    assert.deepEqual([titles(mine.clients), titles(mine.learning), mine.expenses.items.length], [['Zebra Foods'], ['Become a zebra expert'], 1]);
    assert.deepEqual(titles(found.incidents), ['Zebra page is slow']); // a security incident is not for everybody
    assert.equal(titles((await search(founder, 'zebra')).articles).length, 2);
    await t.as(founder, 'UPDATE public.profiles SET is_active = false WHERE id = $1', [other.id]);
    assert.notEqual((await api.request(other, 'GET', '/api/v1/search?q=zebra')).status, 200);
    assert.equal((await api.request(null, 'GET', '/api/v1/search?q=zebra')).status, 401);
  });

  it('needs every word, puts the best title first and takes signs as text', async () => {
    assert.deepEqual(Object.keys(await search(member, 'care water')), ['articles']);
    assert.deepEqual(await search(member, "%_' OR 1=1 --"), {});
    assert.deepEqual(titles((await search(admin, 'req-', 'requests')).requests).length, 2);
    assert.deepEqual(titles((await search(admin, 'zebra', 'articles')).articles), ['Zebra care']);
    for (const [q, kind] of [['z'], [''], ['zebra', 'constructor'], ['zebra', 'secrets']]) assert.equal((await api.request(admin, 'GET', `/api/v1/search?${new URLSearchParams({ q, ...(kind && { kind }) })}`)).status, 400, `${q} ${kind}`);
  });
});
