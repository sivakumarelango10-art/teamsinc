import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { saveWorkflow } from '../server/services/workflowService.js';
import { joinTransaction, query, readAs, transaction } from '../server/db.js';
import { areasIn } from '../server/services/copilotAreas.js';
import { addDays, mondayOf, todayIn } from '../server/utils/workdays.js';
import { startTestApi } from './helpers/testApi.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const today = todayIn('Asia/Kolkata');
const monday = addDays(mondayOf(today), 14);
const ENV = ['GEMINI_API_KEY_FOUNDER', 'GEMINI_API_KEY_ADMIN', 'GEMINI_API_KEY_ADVISOR', 'GEMINI_API_KEY', 'AI_KEYS_SECRET', 'GEMINI_API_KEY_MEMBER', 'GROQ_API_KEY'];
let database, api, restoreFetch, savedKeys, script, seen, round = 0, label;
let founder, admin, manager, member, other, department;

const calls = (...wanted) => () => wanted.map(([name, args]) => ({ functionCall: { id: crypto.randomUUID(), name, args } }));
const one = async (sql, params) => (await query(sql, params)).rows[0];
const count = async (table, where = 'true', params = []) => (await one(`SELECT count(*)::int AS n FROM public.${table} WHERE ${where}`, params)).n;
const turnsOf = (text) => [{ role: 'user', text }];

/** The person writes `text`, and the model of the test wants these tools, in one round after the other. */
async function ask(user, text, wanted, more = {}) {
  seen = [];
  script = [...wanted.map((call) => calls(call)), () => [{ text: 'Finished.' }]];
  const { status, body } = await api.request(user, 'POST', '/api/v1/ai/copilot', { messages: turnsOf(text), timeZone: 'Asia/Kolkata', ...more });
  assert.equal(status, 200, body.error);
  const told = seen.slice(1).map(({ contents }) => contents.at(-1).parts[0].functionResponse.response.result);
  return { ...body, told };
}
const confirm = (user, id) => api.request(user, 'POST', `/api/v1/ai/copilot/actions/${id}/confirm`);
const done = async (user, text, call) => {
  const { actions: [card], told } = await ask(user, text, [call]);
  assert.equal(card?.status, 'done', JSON.stringify(told));
  return card;
};
const waiting = async (user, text, call) => {
  const { actions: [card], told } = await ask(user, text, [call]);
  assert.equal(card?.status, 'waiting', JSON.stringify(told));
  return card;
};
const refused = async (user, text, call, reason) => {
  const { actions, told } = await ask(user, text, [call]);
  assert.deepEqual(actions, []);
  assert.match(told[0].error, reason);
};

before(async () => {
  database = await useTestDatabase();
  api = await startTestApi();
  savedKeys = ENV.map((name) => process.env[name]);
  for (const name of ENV) process.env[name] = `workspace-${name}-with-more-than-32-characters`;
  const inner = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (!String(input).startsWith('https://generativelanguage.googleapis.com')) return inner(input, init);
    if (!init?.body) return Response.json({ models: [{ name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }] }); // a key is checked
    seen.push(JSON.parse(init.body));
    return Response.json({ candidates: [{ content: { role: 'model', parts: (script.shift() || (() => [{ text: 'ok' }]))() } }] });
  };
  restoreFetch = () => { globalThis.fetch = inner; };
});
after(async () => {
  restoreFetch();
  await api.close();
  ENV.forEach((name, index) => (savedKeys[index] === undefined ? delete process.env[name] : (process.env[name] = savedKeys[index])));
});
beforeEach(async () => {
  round += 1;
  label = `Number${100 + round}`; // new people, because everyone can ask only 20 times a minute
  [founder, admin, manager, member, other] = await Promise.all([['Fay', 'FOUNDER'], ['Ada', 'ADMIN'], ['Lena'], ['Mia'], ['Omar']].map(([name, role]) => database.createUser(`${name} ${label}`, role)));
  [script, seen] = [[], []];
  // Members use the Copilot with a key of their own.
  for (const person of [manager, member, other]) assert.equal((await api.request(person, 'POST', '/api/v1/ai/keys', { provider: 'gemini', key: 'AIza-personal-gemini-key-GEM1' })).status, 200);
  department = (await one('INSERT INTO public.departments (name, manager_id) VALUES ($1, $2) RETURNING id', [`Backend${round}`, manager.id])).id;
  await query('INSERT INTO public.department_members (department_id, user_id) VALUES ($1, $2)', [department, member.id]);
  await one('INSERT INTO public.projects (name, owner_id) VALUES ($1, $2) RETURNING id', [`Orbit${round}`, founder.id]);
});
const addTask = async (values = {}) => (await one('INSERT INTO public.tasks (title, status, priority, deadline, assigned_to, assigned_by, department_id, estimated_hours) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id',
  ['Repair the gateway', 'TODO', 'HIGH', values.deadline || addDays(today, 5), values.person || member.id, admin.id, department, values.hours || 10])).id;

describe('Services inside a transaction of the caller', () => {
  it('saves everything or nothing, and gives each part its own rights', async () => {
    const work = (shouldFail) => transaction((client) => joinTransaction(client, async () => {
      await transaction((inner) => inner.query("INSERT INTO public.departments (name) VALUES ('Joined')"));
      // A part that fails is undone alone, also its change of rights.
      await assert.rejects(readAs(member, async () => { throw new Error('stop'); }), /stop/);
      await assert.rejects(transaction(async (inner) => { await inner.query("INSERT INTO public.departments (name) VALUES ('Half')"); throw new Error('half'); }), /half/);
      const [roles, seenByMember] = await Promise.all([query('SELECT current_user AS name'), readAs(member, (run) => run('SELECT current_user AS name'))]);
      assert.deepEqual([roles.rows[0].name === 'authenticated', seenByMember[0].name], [false, 'authenticated']);
      if (shouldFail) throw new Error('all');
    }));
    await assert.rejects(work(true), /all/);
    assert.equal(await count('departments', "name IN ('Joined', 'Half')"), 0);
    await work(false);
    assert.equal(await count('departments', "name IN ('Joined', 'Half')"), 1);
  });
});

describe('Which tools the AI gets', () => {
  const offered = () => seen.map(({ tools }) => tools[0].functionDeclarations.map(({ name }) => name));

  it('gets the tools of what the person writes about, and can open more', async () => {
    assert.deepEqual(areasIn(turnsOf('Say hi to Mia')), []);
    assert.deepEqual(areasIn(turnsOf('Whenever a Backend task becomes overdue, notify the assignee and Admin.')), ['automation']);
    assert.ok(areasIn(turnsOf('Who has capacity for another Backend task?')).includes('capacity'));
    await ask(member, 'Say hi to Omar', [['open_area', { area: 'goals' }], ['find_goals', {}]]);
    assert.ok(!offered()[0].includes('find_goals') && offered()[0].includes('open_area'));
    assert.ok(offered()[1].includes('find_goals') && !offered()[1].includes('request_leave'));
  });

  it('shows a member only their own automations, whatever the model asks for', async () => {
    const save = (user, values) => saveWorkflow(user, null, { trigger: 'TASK_CREATED', actions: [{ type: 'notify', config: { people: ['me'], title: 'x', text: 'y' } }], ...values });
    await save(admin, { name: 'Of the workspace', scope: 'WORKSPACE' });
    await save(member, { name: 'Of the member', scope: 'PERSONAL' });
    const { told } = await ask(member, 'Show the automations', [['find_automations', {}]]);
    assert.match(JSON.stringify(told[0]), /Of the member/);
    assert.doesNotMatch(JSON.stringify(told[0]), /Of the workspace/);
  });
});

describe('Leave and time with the Copilot', () => {
  const leave = async () => one("SELECT id, name FROM public.leave_categories WHERE is_active AND NOT needs_document ORDER BY name LIMIT 1");

  it('asks for the own leave once, and says why it does not work', async () => {
    const { name } = await leave();
    const call = ['request_leave', { kind: name, from: monday, to: addDays(monday, 1), reason: 'Family' }];
    const card = await done(member, `I need ${name} next Monday and Tuesday`, call);
    const saved = await one('SELECT l.status, l.reason, l.days::int, l.profile_id, r.requester_id, r.status AS request FROM public.leaves l JOIN public.requests r ON r.id = l.request_id WHERE l.profile_id = $1', [member.id]);
    assert.deepEqual(saved, { status: 'PENDING', reason: 'Family', days: 2, profile_id: member.id, requester_id: member.id, request: 'PENDING' });
    assert.ok(!JSON.stringify(await one('SELECT * FROM public.copilot_actions WHERE id = $1', [card.id])).includes('Family'), 'the reason is private');
    await refused(member, 'The same again for Monday', call, /already have leave/);
    await refused(member, 'I want Moon leave on Monday', ['request_leave', { kind: 'Moon leave', from: monday }], /no kind of leave "Moon leave".*Choose from/);
    // Nobody said a day, so it only proposes one.
    await waiting(other, 'I need some rest', ['request_leave', { kind: name, from: monday }]);
    assert.equal(await count('leaves', 'profile_id = $1', [other.id]), 0);
  });

  it('shows who is away without the reason, and takes leave back after a confirmation', async () => {
    const { name } = await leave();
    await done(member, 'Leave on Monday please', ['request_leave', { kind: name, from: monday, reason: 'Secret surgery' }]);
    const { id, request_id: requestId } = await one('SELECT id, request_id FROM public.leaves WHERE profile_id = $1', [member.id]);
    await refused(other, 'Withdraw that leave', ['withdraw_leave', { leaveId: id }], /no such leave/);
    while ((await one('SELECT status FROM public.requests WHERE id = $1', [requestId])).status === 'PENDING') assert.equal((await api.request(founder, 'POST', `/api/v1/requests/${requestId}/decision`, { decision: 'APPROVE' })).status, 200);
    const { told: [found] } = await ask(other, 'Who is away on Monday?', [['find_availability', { from: monday, department: `backend${round}` }]]);
    assert.deepEqual([found.notAvailable.map(({ person }) => person), found.availableAllTheTime], [[member.full_name], []]);
    assert.ok(!JSON.stringify(found).includes('surgery') && !JSON.stringify(found).includes(name));
    const card = await waiting(member, 'Withdraw my leave', ['withdraw_leave', { leaveId: id }]);
    assert.equal((await confirm(member, card.id)).body.action.status, 'done');
    assert.equal((await one('SELECT status FROM public.leaves WHERE id = $1', [id])).status, 'WITHDRAWAL_REQUESTED');
  });

  it('runs the own timer, writes down time and sends the week only after a confirmation', async () => {
    const task = await addTask();
    const start = ['start_timer', { taskId: task }];
    assert.equal((await done(member, 'Start my timer for the gateway', start)).card.title, 'Repair the gateway');
    await refused(member, 'Start a timer for the gateway again', start, /already have a timer/);
    await refused(other, 'Stop the timer', ['change_timer', { step: 'stop' }], /no timer/);
    await refused(other, 'Start the timer for the gateway', start, /no such task/); // not their task
    await done(member, 'Stop the timer', ['change_timer', { step: 'stop' }]);
    await done(member, 'Log 90 minutes for the gateway today', ['log_time', { taskId: task, minutes: 90 }]);
    await refused(member, 'Log 30 minutes for tomorrow', ['log_time', { minutes: 30, date: addDays(today, 1) }], /up to today/);
    const { told: [sheet] } = await ask(member, 'My timesheet', [['get_timesheet', {}]]);
    assert.deepEqual([sheet.person, sheet.totalHours, sheet.state, sheet.timer], [member.full_name, 1.5, 'NOT_SENT', undefined]);
    // Somebody else sees none of it.
    const { told: [foreign] } = await ask(other, `Timesheet of Mia ${label}`, [['get_timesheet', { person: member.full_name }]]);
    assert.deepEqual([foreign.totalHours, foreign.entries], [0, []]);
    const card = await waiting(member, 'Send my timesheet', ['submit_timesheet', { week: today }]);
    assert.equal(await count('timesheets', 'profile_id = $1', [member.id]), 0);
    assert.equal((await confirm(member, card.id)).body.action.status, 'done');
    assert.equal((await one('SELECT status FROM public.timesheets WHERE profile_id = $1', [member.id])).status, 'SUBMITTED');
  });

  it('answers who has time from real plans', async () => {
    const task = await addTask({ hours: 60 });
    const { told: [load, free] } = await ask(admin, `Workload of the Backend${round} department, and who could take the gateway task?`, [['get_workload', { department: `Backend${round}`, weeks: 2 }], ['suggest_people', { taskId: task }]]);
    assert.deepEqual(load.people.map(({ name, openTasks }) => [name, openTasks]), [[member.full_name, 1]]);
    assert.ok(load.people[0].weeks.some(({ plannedHours }) => plannedHours > 0));
    assert.deepEqual([free.task, free.people.map(({ name }) => name)], ['Repair the gateway', [member.full_name]]);
    const { told: [unknown] } = await ask(admin, 'Workload of the Moon department', [['get_workload', { department: 'Moon' }]]);
    assert.match(unknown.error, /no department "Moon"/);
  });
});

describe('Requests, goals and knowledge with the Copilot', () => {
  it('creates a request, explains it, and lets nobody decide their own', async () => {
    const { kinds } = (await ask(member, 'Which requests are there?', [['find_requests', { list: 'mine' }]])).told[0];
    const kind = kinds.find(({ name }) => /something else/i.test(name)).name;
    const card = await done(member, 'Please request a new chair', ['create_request', { kind, title: 'A new chair' }]);
    const { id } = await one('SELECT id FROM public.requests WHERE requester_id = $1', [member.id]);
    assert.equal(card.card.link.to, `/requests?request=${id}`);
    assert.equal((await ask(member, 'What happens to my request?', [['get_request', { requestId: id }]])).told[0].status, 'PENDING');
    assert.match((await ask(other, 'Show the chair request', [['get_request', { requestId: id }]])).told[0].error, /does not exist or you do not have access/);
    await refused(member, 'Approve my chair request', ['decide_request', { requestId: id, decision: 'APPROVE' }], /Somebody else has to decide/);
    await refused(founder, 'Reject the chair', ['decide_request', { requestId: id, decision: 'REJECT' }], /reason/);
    const decision = await waiting(founder, 'Approve the chair', ['decide_request', { requestId: id, decision: 'APPROVE' }]);
    assert.equal((await confirm(member, decision.id)).status, 404);
    assert.equal((await confirm(founder, decision.id)).body.action.status, 'done');
    assert.equal((await one('SELECT status FROM public.requests WHERE id = $1', [id])).status, 'APPROVED');
    assert.equal(await count('collaboration_notifications', "recipient_id = $1 AND type = 'REQUEST_APPROVED'", [member.id]), 1);
    assert.ok(await count('workspace_audit', "entity_id = $1 AND actor_kind = 'COPILOT'", [id]) >= 2, 'the history says that the Copilot was used');
  });

  it('creates a goal with its key results and moves it on', async () => {
    const keyResults = [{ title: 'New members', kind: 'NUMERIC', start: 0, target: 200, unit: 'members' }, { title: 'Prepare', kind: 'STEPS', steps: ['Plan', 'Invite'] }];
    const goal = { title: 'More members', level: 'INDIVIDUAL', targetDate: addDays(today, 60), keyResults };
    await waiting(member, 'A goal: more members', ['create_goal', goal]); // nobody said until when
    const card = await done(member, 'A goal for me: more members until next month', ['create_goal', goal]);
    await refused(member, 'The goal of the whole organisation: more members until March', ['create_goal', { ...goal, title: 'Everybody', level: 'ORGANIZATION' }].map((part, index) => (index ? { ...part, level: 'DEPARTMENT' } : part)), /department is required/i);
    const goalId = card.card.link.to.split('=')[1];
    const { told: [{ items: [found] }] } = await ask(member, 'My goals', [['find_goals', { mineOnly: true }]]);
    const [numeric, steps] = found.keyResults;
    const change = await done(member, 'Add 50 to New members of my goal More members', ['update_key_result', { goalId, resultId: numeric.resultId, add: 50 }]);
    assert.deepEqual(change.card.details.map(([name]) => name), ['Before', 'Now', 'Progress of the goal']);
    await done(member, 'More members: Prepare, the plan is finished', ['update_key_result', { goalId, resultId: steps.resultId, finishedSteps: [1] }]);
    assert.deepEqual((await query('SELECT current_value::int AS value, steps FROM public.key_results WHERE goal_id = $1 ORDER BY sort_order', [goalId])).rows, [{ value: 50, steps: [] }, { value: 0, steps: [{ title: 'Plan', isDone: true }, { title: 'Invite', isDone: false }] }]);
    await refused(other, 'More members is at 200', ['update_key_result', { goalId, resultId: numeric.resultId, value: 200 }], /not change it|do not have access/);
    await done(member, 'Check in for More members: medium, no blockers', ['check_in_goal', { goalId, confidence: 'MEDIUM' }]);
    assert.equal(await count('goal_checkins', 'goal_id = $1', [goalId]), 1);
  });

  it('answers from articles the person may read, and only drafts new ones', async () => {
    const space = (await one("INSERT INTO public.kb_spaces (name, access, created_by) VALUES ($1, 'WORKSPACE', $2) RETURNING id", [`Handbook${round}`, admin.id])).id;
    const hidden = (await one("INSERT INTO public.kb_spaces (name, access, created_by) VALUES ($1, 'RESTRICTED', $2) RETURNING id", [`Board${round}`, founder.id])).id;
    const add = (spaceId, title, body) => query('INSERT INTO public.kb_articles (space_id, owner_id, title, body, version, published_at) VALUES ($1, $2, $3, $4, 1, now())', [spaceId, admin.id, title, body]);
    await add(space, `Refunds${round}`, '## Who decides\n\nThe treasurer decides about a refund.');
    await add(hidden, `Secret refunds${round}`, '## Who decides\n\nOnly the board knows about this refund.');
    const { told: [answer] } = await ask(member, 'How does a refund work?', [['search_knowledge', { question: 'refund who decides' }]]);
    assert.ok(answer.articles.some(({ title, link }) => title === `Refunds${round}` && link.startsWith('/knowledge?article=')));
    assert.ok(!JSON.stringify(answer).includes('Only the board'));
    await refused(member, 'Write an article about chairs', ['draft_article', { space: `Handbook${round}`, title: 'Chairs', body: 'Sit.' }], /no space where this person may write/i);
    await done(admin, `Draft an article about chairs in Handbook${round}`, ['draft_article', { space: `Handbook${round}`, title: 'Chairs', body: 'Sit.' }]);
    assert.deepEqual(await one("SELECT a.version, d.body FROM public.kb_articles a JOIN public.kb_drafts d ON d.article_id = a.id WHERE a.title = 'Chairs' AND a.space_id = $1", [space]), { version: 0, body: 'Sit.' });
  });
});

describe('Meetings, incidents and recognition with the Copilot', () => {
  it('adds what was decided to a meeting the person can open', async () => {
    const id = (await one("INSERT INTO public.meetings (title, start_time, end_time, created_by) VALUES ($1, now() - interval '1 hour', now(), $2) RETURNING id", [`Launch${round}`, admin.id])).id;
    await done(admin, `In Launch${round} we decided: start in May`, ['add_meeting_item', { meetingId: id, kind: 'DECISION', text: 'Start in May' }]);
    const { told: [notes] } = await ask(admin, `What did Launch${round} decide?`, [['get_meeting_notes', { meetingId: id }]]);
    assert.deepEqual(notes.items.map(({ kind, text }) => [kind, text]), [['DECISION', 'Start in May']]);
  });

  it('reports an incident and closes it only with a confirmed resolution', async () => {
    const card = await done(member, 'Report an incident: sign-in is slow', ['report_incident', { title: 'Sign-in is slow', type: 'PERFORMANCE', severity: 'P2' }]);
    const incidentId = card.card.link.to.split('=')[1];
    assert.ok(await count('collaboration_notifications', "recipient_id = $1 AND type = 'INCIDENT_CREATED'", [admin.id]));
    await refused(member, 'Sign-in incident: investigating', ['update_incident', { incidentId, status: 'INVESTIGATING' }], /Only the owner/);
    await done(admin, `I look after the sign-in incident, set it to investigating`, ['update_incident', { incidentId, status: 'INVESTIGATING', personId: admin.id, note: 'Perhaps the pool', isGuess: true }]);
    assert.deepEqual((await query("SELECT kind, origin FROM public.incident_updates WHERE incident_id = $1 AND kind = 'HYPOTHESIS'", [incidentId])).rows, [{ kind: 'HYPOTHESIS', origin: 'AI' }]);
    await refused(admin, 'The sign-in incident is resolved', ['update_incident', { incidentId, status: 'RESOLVED' }], /how it was resolved/);
    const resolved = await waiting(admin, 'Sign-in is resolved, we made the pool larger', ['update_incident', { incidentId, status: 'RESOLVED', resolution: 'Larger pool' }]);
    assert.equal((await confirm(admin, resolved.id)).body.action.status, 'done');
    assert.deepEqual(await one('SELECT status, resolution, owner_id FROM public.incidents WHERE id = $1', [incidentId]), { status: 'RESOLVED', resolution: 'Larger pool', owner_id: admin.id });
  });

  it('never sends a recognition before the person has read it', async () => {
    const card = await waiting(member, `Thank Omar ${label} for the help`, ['send_kudos', { personIds: [other.id], message: 'Thank you for the help!' }]);
    assert.deepEqual([card.card.text, await count('kudos', 'sender_id = $1', [member.id])], ['Thank you for the help!', 0]);
    assert.equal((await confirm(member, card.id)).body.action.status, 'done');
    assert.equal((await confirm(member, card.id)).body.action.status, 'done'); // pressed twice
    assert.equal(await count('kudos', 'sender_id = $1', [member.id]), 1);
    await refused(member, 'Give me kudos', ['send_kudos', { personIds: [member.id], message: 'I am great' }], /./).catch(async () => {
      // It is only refused when it is sent, because nothing happens before.
      const own = await one("SELECT id FROM public.copilot_actions WHERE profile_id = $1 AND status = 'waiting'", [member.id]);
      assert.equal((await confirm(member, own.id)).status, 400);
    });
    assert.equal(await count('kudos', 'sender_id = $1', [member.id]), 1);
  });
});

describe('Automations with the Copilot', () => {
  const definition = (more = {}) => JSON.stringify({
    name: `Overdue backend ${round}`, trigger: 'TASK_OVERDUE', conditions: { match: 'ALL', groups: [{ match: 'ALL', rules: [{ field: 'department', operator: 'is', value: department }] }] },
    actions: [{ type: 'notify', config: { people: ['ref:person', 'role:ADMIN'], title: 'Overdue', text: '"{{name}}" is overdue.' } }], ...more
  });

  it('turns a sentence into a draft, and switches it on only after a confirmation', async () => {
    const text = 'Whenever a Backend task becomes overdue, notify the assignee and Admin.';
    const { actions: [draft], told: [parts, saved] } = await ask(admin, text, [['get_automation_parts', { trigger: 'TASK_OVERDUE' }], ['draft_automation', { definition: definition() }]]);
    assert.ok(parts.fields.some(({ field }) => field === 'department') && parts.people['ref:person'] && parts.departments.some(({ id }) => id === department));
    assert.equal(saved.done, true);
    assert.deepEqual(draft.card.details.map(([name]) => name), ['When', 'Only if', 'Then', 'State']);
    const { id, status, owner_id: owner } = await one('SELECT id, status, owner_id FROM public.workflows WHERE name = $1', [`Overdue backend ${round}`]);
    assert.deepEqual([status, owner], ['DRAFT', admin.id]);

    const card = await waiting(admin, `Switch on Overdue backend ${round}`, ['switch_automation', { automationId: id, isOn: true }]);
    assert.equal((await one('SELECT status FROM public.workflows WHERE id = $1', [id])).status, 'DRAFT');
    assert.equal((await confirm(admin, card.id)).body.action.status, 'done');
    assert.equal((await one('SELECT status FROM public.workflows WHERE id = $1', [id])).status, 'ACTIVE');
    const { told: [{ items }] } = await ask(founder, 'Which automations are on?', [['find_automations', {}]]);
    assert.ok(items.some(({ automationId, status: state, does }) => automationId === id && state === 'ACTIVE' && does.startsWith('When: ')));
  });

  it('tells the model what is wrong and saves nothing', async () => {
    const wrong = [[definition({ trigger: 'constructor' }), /Choose when it starts/], [definition({ actions: [{ type: 'run_sql', config: { sql: 'DROP TABLE tasks' } }] }), /choose what to do/], ['{broken', /not valid JSON/], ['[]', /one JSON object/],
      [definition({ actions: [{ type: 'notify', config: { people: ['ref:nobody'], title: 'x', text: 'y' } }] }), /not valid/]];
    for (const [value, reason] of wrong) await refused(admin, 'Whenever something happens, automate it', ['draft_automation', { definition: value }], reason);
    assert.equal(await count('workflows', 'name = $1', [`Overdue backend ${round}`]), 0);
  });
});

describe('The organization with the Copilot', () => {
  const link = (card) => card.card.link.to;

  it('offers the overview only to the leadership, and refuses it when the model asks anyway', async () => {
    assert.deepEqual(['Give me the organizational briefing for today.', 'Which Backend skills are missing in the current project team?', 'Suggest a learning path for a developer who wants to learn Spring Boot.'].map((text) => areasIn(turnsOf(text)).filter((area) => ['overview', 'learning'].includes(area))), [['overview'], ['learning'], ['learning']]);
    const { told: [facts] } = await ask(founder, 'Give me the organizational briefing for today.', [['get_organization_briefing', {}]]);
    assert.ok(facts.readAt && facts.facts.length > 4 && facts.facts.every(({ fact, link: to }) => fact && to.startsWith('/')));
    const { told: [refusal] } = await ask(member, 'Give me the organizational briefing for today.', [['get_organization_briefing', {}]]);
    assert.match(refusal.error, /not allowed for this role/);
  });

  it('shows clients to the people who look after them, and sets a follow-up', async () => {
    const id = (await one("INSERT INTO public.clients (name, owner_id, created_by, notes) VALUES ($1, $2, $3, 'Likes short mails') RETURNING id", [`Acme${round}`, member.id, admin.id])).id;
    await query("INSERT INTO public.client_contacts (client_id, full_name, email, phone) VALUES ($1, 'Carl Contact', 'carl@acme.example', '+49 30 1234')", [id]);
    const { told: [{ items }, client] } = await ask(member, `Summarize the client Acme${round}`, [['find_clients', { name: 'acme' }], ['get_client', { clientId: id }]]);
    assert.ok(items.some(({ clientId }) => clientId === id));
    assert.deepEqual([client.name, client.contacts], [`Acme${round}`, [{ name: 'Carl Contact', position: '' }]]);
    assert.doesNotMatch(JSON.stringify(client), /carl@acme|1234/); // the model does not need them
    const { told: [{ items: none }, hidden] } = await ask(other, `Summarize the client Acme${round}`, [['find_clients', {}], ['get_client', { clientId: id }]]);
    assert.ok(!none.length && /does not exist/.test(hidden.error));
    const day = addDays(today, 7);
    await done(member, `Follow up with the client Acme${round} next week about the offer`, ['add_client_note', { clientId: id, text: 'Ask about the offer', followUpOn: day }]);
    const note = await one('SELECT follow_up_on::text AS day, follow_up_by AS who, author_id AS author FROM public.client_notes WHERE client_id = $1', [id]);
    assert.deepEqual(note, { day, who: member.id, author: member.id });
    const card = await waiting(member, `Follow up with the client Acme${round} about the price`, ['add_client_note', { clientId: id, text: 'Ask about the price', followUpOn: day }]);
    assert.match(card.confirm || card.warning || JSON.stringify(card), /You did not say a day/);
    await refused(other, `Write a note about the client Acme${round}`, ['add_client_note', { clientId: id, text: 'x' }], /does not exist/);
    await refused(member, 'Follow up with the client yesterday', ['add_client_note', { clientId: id, text: 'x', followUpOn: addDays(today, -1) }], /in the past/);
    assert.equal(await count('client_notes', 'client_id = $1', [id]), 1);
  });

  it('names what a team is missing from recorded skills, and keeps certificates private', async () => {
    const skill = (await one("INSERT INTO public.skills (name, kind, created_by) VALUES ($1, 'TECHNICAL', $2) RETURNING id", [`Spring Boot ${round}`, admin.id])).id;
    await query('INSERT INTO public.skill_needs (skill_id, department_id, level, people) VALUES ($1, $2, 2, 2)', [skill, department]);
    await query('INSERT INTO public.person_skills (skill_id, profile_id, self_level) VALUES ($1, $2, 3), ($1, $3, 4)', [skill, member.id, other.id]);
    await query("INSERT INTO public.certificates (profile_id, title) VALUES ($1, 'Certified in private')", [member.id]);
    const { told: [team, people] } = await ask(member, 'Which Backend skills are missing in the team?', [['get_skill_gaps', { team: `Backend${round}` }], ['find_people_by_skill', { skill: `Spring Boot ${round}` }]]);
    const [need] = team.needs;
    assert.deepEqual([need.skill, need.needed, need.missing, need.have.map(({ name }) => name), need.outsideTheTeam.map(({ name }) => name)], [`Spring Boot ${round}`, 2, 1, [member.full_name], [other.full_name]]);
    assert.equal(people.skills[0].people.length, 2);
    const certificates = async (user) => (await ask(user, `Which certificates does ${member.full_name} have?`, [['get_skills_of_person', { person: member.full_name }]])).told[0].certificates;
    assert.match(await certificates(other), /Only the person/);
    for (const user of [manager, member, founder]) assert.deepEqual((await certificates(user)).map(({ title }) => title), ['Certified in private']);
    assert.match((await ask(other, 'Which skills are missing?', [['get_skill_gaps', { team: `Backend${round}` }]])).told[0].error, /There is no|Choose from/);
  });

  it('saves a learning path only for the person, and never twice', async () => {
    const questionId = crypto.randomUUID();
    const path = ['draft_learning_path', { title: `Spring Boot ${round}`, goal: 'Build a small service alone', steps: [{ kind: 'COURSE', title: 'Basics of Java', hours: 10 }, { kind: 'PRACTICE', title: 'Write a small service', hours: 8 }] }];
    const text = 'Suggest a learning path for a developer who wants to learn Spring Boot.';
    const { actions: [card] } = await ask(member, text, [path], { questionId });
    assert.equal(card.status, 'done');
    await ask(member, text, [path], { questionId });
    const { rows } = await query('SELECT id, is_shared, owner_id, (SELECT count(*)::int FROM public.learning_steps s WHERE s.path_id = p.id) AS steps FROM public.learning_paths p WHERE title = $1', [`Spring Boot ${round}`]);
    assert.deepEqual(rows.map(({ id, ...rest }) => rest), [{ is_shared: false, owner_id: member.id, steps: 2 }]);
    assert.equal(link(card), `/skills?tab=learning&path=${rows[0].id}`);
    assert.deepEqual((await ask(other, text, [['get_learning', { about: `Spring Boot ${round}` }]])).told[0].items, []);
    await refused(member, text, ['draft_learning_path', { title: 'Empty', goal: 'x', steps: [] }], /1 to 20 steps/);
    await refused(member, text, ['draft_learning_path', { title: 'Wrong', goal: 'x', steps: [{ kind: 'VIDEO', title: 'x y' }] }], /kind of step/);
  });

  it('writes an expense down as a draft and adds up only what the person may see', async () => {
    const category = await one("SELECT name FROM public.expense_categories WHERE is_active ORDER BY name LIMIT 1");
    const draft = { title: `Train ${round}`, amount: 450, currency: 'inr', day: today, category: category.name };
    const card = await done(member, 'Draft an expense: I paid 450 INR for the train today', ['draft_expense', draft]);
    const saved = await one('SELECT id, status, amount::float8 AS amount, currency, profile_id AS who FROM public.expenses WHERE title = $1', [draft.title]);
    assert.deepEqual(saved, { id: saved.id, status: 'DRAFT', amount: 450, currency: 'INR', who: member.id });
    assert.equal(link(card), `/expenses?expense=${saved.id}`);
    assert.equal(await count('requests', 'subject_id = $1', [saved.id]), 0);
    await waiting(member, 'Draft an expense: I paid 450 INR for the train', ['draft_expense', { ...draft, title: `Bus ${round}` }]);
    await refused(member, 'Draft an expense for the train today', ['draft_expense', { ...draft, amount: undefined }], /amount/);
    await query("INSERT INTO public.expenses (profile_id, category_id, title, amount, currency, spent_on, status, submitted_at, decided_at) SELECT x, (SELECT id FROM public.expense_categories LIMIT 1), 'Accepted', 70, 'INR', $2, 'REIMBURSEMENT_PENDING', now(), now() FROM unnest($1::uuid[]) x", [[member.id, other.id], today]);
    const { told: [mine, sum] } = await ask(member, 'What is the status of my expenses?', [['find_expenses', {}], ['get_expense_summary', { from: today }]]);
    assert.deepEqual([mine.items.map(({ title }) => title).sort(), sum.sums.filter(({ group }) => group === 'status').map(({ amount }) => amount)], [['Accepted', draft.title], [70]]);
    const { told: [everybody, payable] } = await ask(member, 'Expenses of the whole workspace', [['get_expense_summary', { from: today, of: 'all' }], ['find_expenses', { whose: 'payable' }]]);
    assert.match(everybody.error, /Only the Founder and Admins/);
    assert.match(payable.error, /Only the Founder and Admins/);
    assert.doesNotMatch(JSON.stringify((await ask(founder, 'Show the expenses of the team', [['find_expenses', { whose: 'team' }]])).told), new RegExp(draft.title)); // a draft is private
  });

  it('shows who joins to the right people, and prepares a checklist only after a confirmation', async () => {
    const id = (await one("INSERT INTO public.journeys (kind, status, full_name, email, role, day, profile_id, department_id, requested_by) VALUES ('ONBOARDING', 'ACTIVE', $1, 'joins@example.com', 'MEMBER', $2, $3, $4, $5) RETURNING id", [member.full_name, today, member.id, department, admin.id])).id;
    await query("INSERT INTO public.journey_items (journey_id, position, kind, title, doer, due_on) VALUES ($1, 0, 'STEP', 'Read the handbook', 'PERSON', $2)", [id, today]);
    for (const user of [admin, manager, member]) {
      const { told: [{ items }, journey] } = await ask(user, 'How far is the onboarding?', [['find_journeys', { person: member.full_name }], ['get_journey', { journeyId: id }]]);
      assert.deepEqual([items.map(({ steps, stepsDone }) => [stepsDone, steps]), journey.steps.map(({ title }) => title)], [[[0, 1]], ['Read the handbook']]);
    }
    const { told: [{ items: none }, hidden] } = await ask(other, 'How far is the onboarding?', [['find_journeys', {}], ['get_journey', { journeyId: id }]]);
    assert.ok(!none.length && hidden.error);

    const steps = ['add_checklist_steps', { kind: 'OFFBOARDING', department: `Backend${round}`, steps: [{ title: 'Hand over the servers', doer: 'PERSON', days: 5 }] }];
    const card = await waiting(admin, `Prepare the offboarding tasks of Backend${round}: hand over the servers`, steps);
    const template = () => one("SELECT items FROM public.journey_templates WHERE kind = 'OFFBOARDING' AND department_id = $1", [department]);
    assert.equal(await template(), undefined);
    assert.equal((await confirm(admin, card.id)).body.action.status, 'done');
    const general = await one("SELECT items FROM public.journey_templates WHERE kind = 'OFFBOARDING' AND department_id IS NULL");
    const { items } = await template();
    assert.deepEqual([items.length, items.at(-1).title, items.at(-1).days], [general.items.length + 1, 'Hand over the servers', 5]);
    await refused(admin, 'Add it to the offboarding again', steps, /on the list already/);
    const { told: [notAllowed] } = await ask(member, `Prepare the offboarding tasks of Backend${round}`, [steps]);
    assert.match(notAllowed.error, /not allowed for this role/);
  });
});
