import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTestDatabase } from './helpers/testDatabase.js';
import { authHeaders, startTestApi } from './helpers/testApi.js';
import { checkBriefing } from '../server/utils/briefing.js';

describe('What a briefing may say', () => {
  const facts = [{ id: 'F1', text: '12 open tasks, 3 of them overdue', link: '/tasks' }, { id: 'F2', text: '₹14,250.50 approved, due 2026-12-20', link: '/expenses' }];
  const check = (items) => checkBriefing({ overdue: items }, facts);
  it('keeps a sentence with a source and shows that source', () => {
    const { sections, dropped } = check([{ text: '3 of 12 open tasks are overdue.', facts: ['F1'] }, { text: 'About ₹14250.50 is due on 20 December 2026.', facts: ['F2'] }]);
    assert.deepEqual([dropped, sections[0].title, sections[0].items.map(({ sources }) => sources[0].link)], [0, 'Overdue work', ['/tasks', '/expenses']]);
  });
  it('leaves out what has no source, an unknown source or a number of its own', () => {
    const { sections, dropped } = check([{ text: 'Everything is fine.' }, { text: 'Two are late.', facts: ['F9'] }, { text: '40% of the tasks are overdue.', facts: ['F1'] }, { text: '3 tasks are due on 20 December.', facts: ['F1'] }, null, { text: 5, facts: ['F1'] }]);
    assert.deepEqual([sections, dropped], [[], 6]);
    assert.deepEqual(checkBriefing('text', facts), { sections: [], dropped: 0 });
  });
});

describe('The leadership page', () => {
  let t, api, founder, admin, advisor, member, other, project;
  const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const load = async (user) => { const { status, body } = await api.request(user, 'GET', '/api/v1/insights'); assert.equal(status, 200, body.error); return body.insights; };
  before(async () => {
    t = await useTestDatabase();
    api = await startTestApi();
    [founder, admin, advisor, member, other] = await Promise.all([t.createUser('Boss', 'FOUNDER'), t.createUser('Asha', 'ADMIN'), t.createUser('Advisor', 'FOUNDING_ADVISOR'), t.createUser('Mina'), t.createUser('Omar')]);
    const department = (await t.query("INSERT INTO public.departments (name) VALUES ('Events') RETURNING id")).rows[0].id;
    project = (await t.query("INSERT INTO public.projects (name, owner_id, status, due_date) VALUES ('Meetup', $1, 'ACTIVE', $2) RETURNING id", [member.id, day(-3)])).rows[0].id;
    await t.query("INSERT INTO public.projects (name, owner_id, status) VALUES ('Old one', $1, 'COMPLETED'), ('Calm one', $1, 'ACTIVE')", [member.id]);
    const task = (title, status, deadline, departmentId = null) => t.query('INSERT INTO public.tasks (title, status, deadline, assigned_to, assigned_by, department_id, project_id) VALUES ($1, $2, $3, $4, $5, $6, $7)', [title, status, deadline, member.id, founder.id, departmentId, project]);
    await task('Late one', 'TODO', day(-2), department);
    await task('Stuck one', 'BLOCKED', day(3), department);
    await task('Free one', 'IN_PROGRESS', day(30));
    await task('Done one', 'COMPLETED', day(-9), department);
    await task('Dropped one', 'CANCELLED', day(-9), department);
    await t.query("INSERT INTO public.project_milestones (project_id, title, due_date, created_by) VALUES ($1, 'Book the hall', $2, $3)", [project, day(-1), member.id]);
    await t.query("INSERT INTO public.incidents (title, type, severity, service, reporter_id, status, detected_at, resolved_at, resolution) VALUES ('Site down', 'AVAILABILITY', 'P0', 'Website', $1, 'DETECTED', now(), NULL, ''), ('Slow', 'PERFORMANCE', 'P2', 'website', $1, 'RESOLVED', now() - interval '3 days', now() - interval '3 days' + interval '2 hours', 'More memory'), ('Leak', 'SECURITY', 'P1', '', $1, 'DETECTED', now(), NULL, '')", [founder.id]);
    const send = async (user, url, body) => { const { status, body: answer } = await api.request(user, 'POST', `/api/v1${url}`, body); assert.ok(status < 300, answer.error); return answer; };
    const { body: { categories } } = await api.request(member, 'GET', '/api/v1/expenses/settings');
    await send(member, '/expenses', { title: 'Train', categoryId: categories[0].id, amount: 500, currency: 'INR', spentOn: day(0), purpose: 'Visit', projectId: project, paidBy: 'PERSON', submit: true });
    await send(member, '/expenses', { title: 'Private draft', categoryId: categories[0].id, amount: 999, currency: 'INR', spentOn: day(0), purpose: 'Visit', paidBy: 'PERSON' });
    await t.query("INSERT INTO public.workflows (name, scope, owner_id, status, version, trigger, draft, live) VALUES ('Private wish', 'PERSONAL', $1, 'ACTIVE', 1, 'TASK_CREATED', '{}', '{}')", [member.id]);
  });
  after(() => api.close());

  it('is closed to members and visitors', async () => {
    for (const [method, url] of [['GET', ''], ['POST', '/briefing']]) {
      assert.equal((await api.request(member, method, `/api/v1/insights${url}`)).status, 403);
      assert.equal((await api.request(null, method, `/api/v1/insights${url}`)).status, 401);
    }
  });

  it('shows the figures of the records', async () => {
    const { tasks, projects, incidents, approvals, money, organization, at } = await load(founder);
    assert.deepEqual([tasks.open, tasks.overdue, tasks.completed, tasks.dueSoon], [3, 1, 1, 1]);
    assert.deepEqual(tasks.byDepartment.map(({ name, open, overdue }) => [name, open, overdue]), [['Events', 2, 1], ['No department', 1, 0]]);
    assert.deepEqual(tasks.blocked.map(({ title }) => title), ['Stuck one']);
    assert.deepEqual([projects.active, projects.offTrack, projects.onTrack, projects.completed, projects.overdueMilestones.map(({ title }) => title)], [2, 1, 1, 1, ['Book the hall']]);
    assert.deepEqual([incidents.open.length, incidents.bySeverity.map(({ count }) => count), incidents.repeated.map(({ count }) => count), incidents.minutesToResolve], [2, [1, 1, 0, 0], [2], 120]);
    assert.deepEqual([approvals.pending, approvals.byKind], [1, [{ name: 'Expense', count: 1 }]]);
    assert.deepEqual(money.totals, [{ currency: 'INR', approved: 0, waiting: 500, payable: 0 }], 'a draft is not counted');
    assert.equal(organization.people, (await t.query('SELECT count(*)::int AS n FROM public.profiles WHERE is_active')).rows[0].n);
    assert.ok(Date.now() - new Date(at) < 60_000);
  });

  it('names what needs somebody, the most serious first, each with its place', async () => {
    const { concerns } = await load(admin);
    assert.match(concerns[0].text, /^INC-\d+ Site down$/);
    for (const { link, text } of concerns) assert.match(link, /^\/[a-z]/, text);
    assert.ok(concerns.some(({ text }) => text === 'Meetup is off track') && concerns.some(({ text }) => text === '1 task is overdue') && concerns.some(({ text }) => text === '"Stuck one" is blocked'));
  });

  it('shows each role only what it may read elsewhere', async () => {
    const seen = await load(advisor);
    assert.deepEqual([seen.approvals, seen.money, seen.automations], [null, null, null], 'not a zero that would be wrong');
    assert.equal(seen.tasks.open, 3);
    assert.equal(seen.tasks.link, '/founding-advisor/tasks');
    assert.equal((await load(founder)).automations.active, 0, 'a personal automation of somebody else is not counted');
    assert.ok(!JSON.stringify(await load(founder)).includes('Private draft'));
  });

  it('finds missing skills of a team', async () => {
    const skill = (await t.query("INSERT INTO public.skills (name, kind) VALUES ('Sound', 'TECHNICAL') RETURNING id")).rows[0].id;
    await t.query('INSERT INTO public.skill_needs (skill_id, project_id, level, people) VALUES ($1, $2, 2, 2)', [skill, project]);
    await t.query('INSERT INTO public.person_skills (skill_id, profile_id, self_level) VALUES ($1, $2, 3), ($1, $3, 4)', [skill, member.id, other.id]);
    const { people } = await load(founder);
    assert.deepEqual(people.skillGaps.map(({ team, skill: name, have, missing }) => [team, name, have, missing]), [['Meetup', 'Sound', 1, 1]], 'somebody outside of the project does not count');
  });

  it('counts briefings towards the limit of AI requests', async () => {
    const response = await fetch(`${api.baseUrl}/api/v1/insights/briefing`, { method: 'POST', headers: authHeaders(member) });
    assert.deepEqual([response.status, response.headers.get('x-ratelimit-limit')], [403, '20']);
  });

  it('writes a briefing from the records only', async () => {
    const inner = globalThis.fetch;
    const key = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'a-test-key-for-the-shared-ai';
    let asked = '';
    let write = () => ({});
    globalThis.fetch = async (input, init) => {
      if (!String(input).startsWith('https://generativelanguage.googleapis.com')) return inner(input, init);
      if (!init?.body) return Response.json({ models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }] });
      asked = init.body;
      return Response.json({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(write(JSON.parse(init.body).contents[0].parts[0].text)) }] } }] });
    };
    try {
      write = (material) => { const id = material.match(/(F\d+) \[overdue\] 1 task is overdue/)[1]; return { overdue: [{ text: '1 task is overdue.', facts: [id] }], risks: [{ text: 'Sales fell by 70%.', facts: [id] }] }; };
      const { status, body } = await api.request(founder, 'POST', '/api/v1/insights/briefing');
      assert.equal(status, 200, body.error);
      assert.deepEqual(body.briefing.sections.map(({ key: area, items }) => [area, items.map(({ text, sources }) => [text, sources[0].link])]), [['overdue', [['1 task is overdue.', '/admin/tasks']]]]);
      assert.equal(body.briefing.dropped, 1);
      assert.ok(!asked.includes('Private draft') && !asked.includes('Private wish'));
      await api.request(advisor, 'POST', '/api/v1/insights/briefing');
      assert.ok(!asked.includes('REQ-') && !asked.includes('paid back'), 'the AI of an advisor gets nothing an advisor may not read');
      write = () => ({ risks: [{ text: 'All is well.' }] });
      assert.equal((await api.request(founder, 'POST', '/api/v1/insights/briefing')).status, 502);
    } finally {
      globalThis.fetch = inner;
      if (key === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = key;
    }
  });
});
