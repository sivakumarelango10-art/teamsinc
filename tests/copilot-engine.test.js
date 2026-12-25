import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { query } from '../server/db.js';
import { startTestApi } from './helpers/testApi.js';
import { useTestDatabase } from './helpers/testDatabase.js';

let database, api, restoreFetch, savedKeys, script, seen, round = 0;
let founder, admin, advisor, member, prajith, people;
const ENV = ['GEMINI_API_KEY_FOUNDER', 'GEMINI_API_KEY_ADMIN', 'GEMINI_API_KEY_ADVISOR', 'GEMINI_API_KEY', 'AI_KEYS_SECRET', 'GEMINI_API_KEY_MEMBER', 'GROQ_API_KEY'];
const DAY = '2099-01-31';

const calls = (...wanted) => () => wanted.map(([name, args]) => ({ functionCall: { id: crypto.randomUUID(), name, args } }));
const says = (text) => () => [{ text }];
const one = async (sql, params) => (await query(sql, params)).rows[0];
const count = async (table, where = 'true', params = []) => (await one(`SELECT count(*)::int AS n FROM public.${table} WHERE ${where}`, params)).n;

/** Sends a message to the Copilot. The model of the test then asks for `wanted`, and gives an answer. */
async function ask(user, text, wanted, more = {}) {
  seen = [];
  script = [...(wanted.length ? [calls(...wanted)] : []), says('Finished.')];
  const { status, body } = await api.request(user, 'POST', '/api/v1/ai/copilot', { messages: [{ role: 'user', text }], timeZone: 'Asia/Kolkata', ...more });
  assert.equal(status, 200, body.error);
  const told = seen.length > 1 ? seen[1].contents.at(-1).parts.map(({ functionResponse }) => functionResponse.response.result) : [];
  return { ...body, told };
}
const confirm = (user, id) => api.request(user, 'POST', `/api/v1/ai/copilot/actions/${id}/confirm`);
const message = (person, text = 'Hi') => ['send_chat_message', { personIds: [].concat(person).map(({ id }) => id), message: text }];

before(async () => {
  database = await useTestDatabase();
  api = await startTestApi();
  savedKeys = ENV.map((name) => process.env[name]);
  for (const name of ENV) process.env[name] = `workspace-${name}-with-more-than-32-characters`;
  const inner = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (!String(input).startsWith('https://generativelanguage.googleapis.com')) return inner(input, init);
    seen.push(JSON.parse(init.body));
    const parts = script.shift()();
    return parts instanceof Response ? parts : Response.json({ candidates: [{ content: { role: 'model', parts } }] });
  };
  restoreFetch = () => { globalThis.fetch = inner; };
  [member, prajith] = [await database.createUser('Mia Member'), await database.createUser('Prajith Kumar')];
  people = { annSmith: await database.createUser('Ann Smith'), annJones: await database.createUser('Ann Jones'), gone: await database.createUser('Greta Gone') };
  await database.as(await database.createUser('First Founder', 'FOUNDER'), 'UPDATE public.profiles SET is_active = false WHERE id = $1', [people.gone.id]);
});
after(async () => {
  restoreFetch();
  await api.close();
  ENV.forEach((name, index) => (savedKeys[index] === undefined ? delete process.env[name] : (process.env[name] = savedKeys[index])));
});
beforeEach(async () => {
  round += 1; // new people, because everyone can ask only 20 times a minute
  [founder, admin, advisor] = await Promise.all([['Fay Founder', 'FOUNDER'], ['Ada Admin', 'ADMIN'], ['Avi Advisor', 'FOUNDING_ADVISOR']].map(([name, role]) => database.createUser(`${name}${round}`, role)));
});

describe('Messages of the Copilot', () => {
  it('really sends "Hi" to the person who was named, in one conversation', async () => {
    const { actions, told, steps } = await ask(founder, 'send Hi to prajith in chat', [message(prajith)]);
    const sent = await one('SELECT * FROM public.direct_messages WHERE sender_id = $1', [founder.id]);
    assert.deepEqual([sent.content, sent.recipient_id], ['Hi', prajith.id]);
    assert.deepEqual([actions.length, actions[0].status, actions[0].card.text, actions[0].card.link.to], [1, 'done', 'Hi', `/chat?dm=${prajith.id}`]);
    assert.equal(told[0].done, true);
    assert.deepEqual(steps.map(({ isOk, label }) => [isOk, label]), [[true, 'Sending the message']]);

    await ask(founder, 'Send Prajith: second', [message(prajith, 'second')]);
    assert.equal(await count('direct_conversations', '$1 IN (participant_one_id, participant_two_id)', [founder.id]), 1);
    assert.equal(await count('direct_messages', 'sender_id = $1', [founder.id]), 2);
    // The other person sees it in their chat, and nobody else does.
    assert.equal((await database.as(prajith, 'SELECT 1 FROM public.direct_messages WHERE sender_id = $1', [founder.id])).rows.length, 2);
    assert.equal((await database.as(member, 'SELECT 1 FROM public.direct_messages WHERE sender_id = $1', [founder.id])).rows.length, 0);
    const record = await one("SELECT * FROM public.copilot_actions WHERE profile_id = $1 ORDER BY created_at LIMIT 1", [founder.id]);
    assert.deepEqual([record.status, record.target_type, record.target_id, record.was_confirmed], ['done', 'direct_message', sent.id, false]);
    assert.ok(record.request_id && record.finished_at);
    assert.ok(!JSON.stringify(record).includes('"Hi"'), 'the text of a message is not part of the record');
  });

  it('asks who is meant when several people fit, and sends after one was picked', async () => {
    const questionId = crypto.randomUUID();
    const first = await ask(founder, 'Tell Ann that we start', [message(people.annSmith, 'We start')], { questionId });
    assert.deepEqual([first.actions, first.told[0].done, first.steps[0].isOk], [[], false, false]);
    assert.deepEqual(first.choices.map(({ name }) => name), ['Ann Smith', 'Ann Jones']);
    // The second name of another person does not make it clear.
    assert.ok((await ask(founder, 'Tell Ann that Ben Smith is late', [message(people.annSmith)])).choices);
    assert.equal(await count('direct_messages', 'sender_id = $1', [founder.id]), 0);
    const picked = await ask(founder, 'Tell Ann that we start', [message(people.annJones, 'We start')], { questionId, picked: [people.annJones.id] });
    assert.equal(picked.actions[0].status, 'done');
    assert.equal((await ask(founder, 'Tell Ann Smith: hello', [message(people.annSmith, 'hello')])).actions[0].status, 'done');
    assert.equal(await count('direct_messages', 'sender_id = $1 AND recipient_id = $2', [founder.id, people.annJones.id]), 1);
  });

  it('gives a full name only to the person it fits best', async () => {
    const all = { messages: [{ role: 'user', text: 'Say hi to Ann Smith' }, { role: 'assistant', text: 'Sent.' }, { role: 'user', text: 'Now tell everybody' }] };
    const { actions: [card], choices } = await ask(founder, '', [message([people.annSmith, people.annJones, prajith], 'Hello')], all);
    assert.deepEqual([card?.status, choices], ['waiting', undefined]);
    // The other Ann was not named by it, so a message to them needs a look first.
    const wrong = await ask(founder, 'Say hi to Ann Smith', [message(people.annJones)]);
    assert.match(wrong.actions[0].card.reason, /did not name "Ann Jones"/);
    assert.equal(await count('direct_messages', 'sender_id = $1', [founder.id]), 0);
  });

  it('sends nothing twice when a question is sent again, even at the same moment', async () => {
    const questionId = crypto.randomUUID();
    await ask(founder, 'Say hi to Prajith', [message(prajith, 'Hi!')], { questionId });
    const again = await ask(founder, 'Say hi to Prajith', [message(prajith, 'Hello there')], { questionId });
    assert.deepEqual([again.told[0].alreadyDoneBefore, again.actions.length], [true, 1]);
    assert.match(JSON.stringify(seen[0].systemInstruction), /already done or prepared/);
    assert.equal(await count('direct_messages', 'sender_id = $1', [founder.id]), 1);

    seen = [];
    const both = { questionId: crypto.randomUUID(), messages: [{ role: 'user', text: 'Greet Prajith' }] };
    let asked = 0;
    const answer = () => (seen.at(-1).contents.length > 1 ? says('Ok')() : calls(message(prajith, ['Good morning', 'Morning!'][asked++]))()); // both models want to send, in different words
    script = Array.from({ length: 4 }, () => answer);
    const answers = await Promise.all([1, 2].map(() => api.request(admin, 'POST', '/api/v1/ai/copilot', both)));
    assert.deepEqual(answers.map(({ status }) => status), [200, 200]);
    assert.deepEqual([asked, await count('direct_messages', 'sender_id = $1', [admin.id])], [2, 1]);
  });

  it('sends two different messages to one person when both are wanted, and one message only once', async () => {
    const { actions } = await ask(founder, 'Send Prajith "one", and then "two"', [message(prajith, 'one'), message(prajith, 'two'), message(prajith, 'one')]);
    assert.equal(actions.length, 2);
    assert.deepEqual((await query('SELECT content FROM public.direct_messages WHERE sender_id = $1 ORDER BY created_at', [founder.id])).rows.map(({ content }) => content), ['one', 'two']);
  });

  it('waits for a confirmation before several people get it', async () => {
    const { actions: [card], told } = await ask(founder, 'Tell Prajith and Mia: party', [message([prajith, member], 'party')]);
    assert.deepEqual([card.status, card.card.text, told[0].done, told[0].waitsForConfirmation], ['waiting', 'party', false, true]);
    assert.equal(await count('direct_messages', 'sender_id = $1', [founder.id]), 0);
    // Nobody else can press the button, not even another manager.
    assert.equal((await confirm(admin, card.id)).status, 404);
    assert.equal((await confirm(null, card.id)).status, 401);
    const pressed = await Promise.all([confirm(founder, card.id), confirm(founder, card.id)]);
    assert.deepEqual(pressed.map(({ status, body }) => [status, body.action.status]), [[200, 'done'], [200, 'done']]);
    assert.equal(await count('direct_messages', 'sender_id = $1', [founder.id]), 2);
    const record = await one('SELECT * FROM public.copilot_actions WHERE id = $1', [card.id]);
    assert.deepEqual([record.input, record.was_confirmed, record.card.text], [null, true, undefined]);
  });

  it('asks first when the person was not named, or texts of others were read before', async () => {
    assert.match((await ask(founder, 'Write to the new colleague', [message(prajith)])).actions[0].card.reason, /did not name "Prajith Kumar"/);
    assert.match((await ask(founder, 'Thanks', [message(prajith)], { messages: [{ role: 'user', text: 'What does Prajith do?' }, { role: 'assistant', text: 'Tasks' }, { role: 'user', text: 'Thanks' }], hasReadTexts: true })).actions[0].card.reason, /did not name/);
    seen = [];
    script = [calls(['find_tasks', {}]), calls(message(prajith, 'Summary')), says('Ok')];
    const { body } = await api.request(founder, 'POST', '/api/v1/ai/copilot', { messages: [{ role: 'user', text: 'Send Prajith a summary of the tasks' }] });
    assert.match(body.actions[0].card.reason, /texts of other people/);
    assert.equal(body.hasReadTexts, true);
    const both = await ask(founder, 'Greet Prajith and Mia separately', [message(prajith), message(member)]);
    assert.deepEqual(both.actions.map(({ status }) => status), ['done', 'waiting']);
    assert.equal(await count('direct_messages', 'sender_id = $1', [founder.id]), 1);
  });

  it('refuses people it cannot write to and says so', async () => {
    for (const [person, reason] of [[people.gone, /deactivated/], [founder, /themselves/], [{ id: crypto.randomUUID() }, /no such person/], [{ id: 'prajith' }, /list of ids/]]) {
      const { told, actions } = await ask(founder, 'Write to Greta and Prajith', [message(person)]);
      assert.match(told[0].error, reason);
      assert.deepEqual(actions, []);
    }
    assert.match((await ask(founder, 'Prajith', [message(prajith, ' ')])).told[0].error, /message is missing/);
    assert.match((await ask(founder, 'Prajith', [message(prajith, 'x'.repeat(4001))])).told[0].error, /at most 4000/);
    assert.equal(await count('direct_messages', 'sender_id = $1', [founder.id]), 0);
    assert.equal(await count('copilot_actions', "profile_id = $1 AND status = 'failed'", [founder.id]), 6);
  });

  it('writes to groups of the person only, after a confirmation', async () => {
    const { id } = await one("INSERT INTO public.chat_groups (name, created_by) VALUES ('Launch crew', $1) RETURNING id", [founder.id]);
    await query("INSERT INTO public.chat_group_members (group_id, user_id, role) VALUES ($1, $2, 'OWNER') ON CONFLICT DO NOTHING", [id, founder.id]);
    assert.match((await ask(admin, 'Tell the launch crew hi', [['send_group_message', { groupId: id, message: 'hi' }]])).told[0].error, /no such group/);
    const { actions: [card] } = await ask(founder, 'Tell the launch crew hi', [['send_group_message', { groupId: id, message: 'hi' }]]);
    assert.equal(card.status, 'waiting');
    assert.equal((await confirm(founder, card.id)).status, 200);
    const sent = await one('SELECT * FROM public.messages WHERE group_id = $1', [id]);
    assert.deepEqual([sent.content, sent.sender_id, sent.sender_name], ['hi', founder.id, founder.full_name]);
  });
});

describe('Tasks of the Copilot', () => {
  const task = (more) => ['create_task', { title: 'Homepage', personId: prajith.id, deadline: DAY, priority: 'HIGH', ...more }];

  it('creates and assigns a task in one step and notifies the person', async () => {
    const { actions: [card] } = await ask(admin, 'Create a task for Prajith: Homepage, high, until 31 January 2099', [task()]);
    assert.equal(card.status, 'done', JSON.stringify(card));
    const row = await one('SELECT * FROM public.tasks WHERE id = $1', [card.card.link.id]);
    assert.deepEqual([row.title, row.assigned_to, row.assigned_by, row.priority, row.status], ['Homepage', prajith.id, admin.id, 'HIGH', 'TODO']);
    assert.deepEqual(card.card.details, [['Person', 'Prajith Kumar'], ['Deadline', DAY], ['Priority', 'High'], ['Status', 'To do']]);
    assert.equal(await count('collaboration_notifications', "recipient_id = $1 AND type = 'TASK_ASSIGNED' AND message LIKE $2", [prajith.id, '%Homepage%']), 1);
  });

  it('gives Members and Advisors no way to assign tasks', async () => {
    const before = await count('tasks');
    const { told, actions } = await ask(advisor, 'Create a task for Prajith', [task(), ['update_task', { taskId: crypto.randomUUID(), title: 'x' }]]);
    assert.ok(told.every(({ error }) => /not allowed for this role/.test(error)));
    assert.deepEqual([actions, await count('tasks')], [[], before]);
    assert.ok(!seen[0].tools[0].functionDeclarations.some(({ name }) => name === 'create_task'));
  });

  it('checks the role again when a card is confirmed', async () => {
    const { actions: [card] } = await ask(admin, 'Create a task for the new one until Friday', [task()]);
    assert.equal(card.status, 'waiting');
    await database.as(founder, "UPDATE public.profiles SET role = 'MEMBER' WHERE id = $1", [admin.id]);
    const before = await count('tasks');
    assert.equal((await confirm(admin, card.id)).status, 403);
    assert.equal(await count('tasks'), before);
  });

  it('needs what the app needs, and never invents it', async () => {
    const before = await count('tasks');
    for (const [more, reason] of [[{ deadline: undefined }, /deadline is missing/], [{ deadline: '2020-01-01' }, /in the past/], [{ deadline: '2099-02-31' }, /has to be a date/], [{ title: '' }, /title is missing/], [{ priority: 'ASAP' }, /one of/], [{ projectId: crypto.randomUUID() }, /no such project/]]) {
      assert.match((await ask(admin, 'Task for Prajith', [task(more)])).told[0].error, reason);
    }
    assert.equal(await count('tasks'), before);
  });

  it('does not let the AI choose a deadline nobody gave', async () => {
    const { actions: [card] } = await ask(admin, 'Task for Prajith: homepage', [task()]);
    assert.equal(card.status, 'waiting');
    assert.match(card.card.reason, /did not say when it is due/);
    for (const text of ['tomorrow', 'by Friday', 'in 3 days', 'end of the month', '15th of March']) assert.equal((await ask(admin, `Task for Prajith: homepage, ${text}`, [task()])).actions[0].status, 'done', text);
  });

  it('changes a task, and lets a Member change only the status of their own', async () => {
    const { id } = await one("INSERT INTO public.tasks (title, status, priority, deadline, assigned_to, assigned_by) VALUES ('Docs', 'TODO', 'LOW', $1, $2, $3) RETURNING id", [DAY, prajith.id, founder.id]);
    const moved = await ask(admin, 'Give the docs task to Mia', [['update_task', { taskId: id, personId: member.id }]]);
    assert.equal(moved.actions[0].status, 'done', JSON.stringify(moved.told));
    assert.equal((await one('SELECT assigned_to FROM public.tasks WHERE id = $1', [id])).assigned_to, member.id);
    assert.equal((await ask(admin, 'Docs is done', [['change_task_status', { taskId: id, status: 'COMPLETED' }]])).actions[0].status, 'done');
    // An Advisor sees all tasks, but the database would not let them change one either.
    assert.match((await ask(advisor, 'Reopen docs', [['change_task_status', { taskId: id, status: 'TODO' }]])).told[0].error, /Only the assigned person/);
    assert.equal((await one('SELECT status FROM public.tasks WHERE id = $1', [id])).status, 'COMPLETED');
  });

  it('reports each step by itself when one of them fails', async () => {
    const { steps, actions, told } = await ask(admin, 'Task for Prajith until Friday, and tell Greta', [task({ title: 'First' }), message(people.gone)]);
    assert.deepEqual(steps.map(({ isOk }) => isOk), [true, false]);
    assert.deepEqual([actions.length, told[0].done, told[1].done], [1, true, false]);
  });

  it('asks after five changes at once', async () => {
    const { actions } = await ask(admin, 'Tasks for Prajith until Friday', [1, 2, 3, 4, 5, 6].map((n) => task({ title: `Part ${n}` })));
    assert.deepEqual(actions.map(({ status }) => status), ['done', 'done', 'done', 'done', 'done', 'waiting']);
  });
});

describe('Projects, meetings and bug reports of the Copilot', () => {
  it('creates a project with its team, changes it and adds people', async () => {
    const { actions: [card] } = await ask(admin, 'New project Zeus with Prajith', [['create_project', { name: 'Zeus', memberIds: [prajith.id], dueDate: DAY }]]);
    assert.equal(card.status, 'done', JSON.stringify(card));
    const { id } = await one("SELECT id FROM public.projects WHERE name = 'Zeus'");
    assert.equal(card.card.link.to, `/projects?project=${id}`);
    assert.equal(await count('project_members', 'project_id = $1 AND user_id = $2', [id, prajith.id]), 1);
    const { actions } = await ask(admin, 'Zeus is active, add Mia', [['update_project', { projectId: id, status: 'ACTIVE' }], ['add_project_members', { projectId: id, personIds: [member.id] }]]);
    // Access to a project and its chat is only given after a confirmation.
    assert.deepEqual(actions.map(({ status }) => status), ['done', 'waiting']);
    assert.equal(await count('project_members', 'project_id = $1 AND user_id = $2', [id, member.id]), 0);
    assert.equal((await confirm(admin, actions[1].id)).body.action.status, 'done');
    assert.equal(await count('project_members', 'project_id = $1 AND user_id = $2', [id, member.id]), 1);
    assert.equal((await one('SELECT status FROM public.projects WHERE id = $1', [id])).status, 'ACTIVE');
    const { actions: [team] } = await ask(admin, 'New project Hera with Prajith and Mia', [['create_project', { name: 'Hera', memberIds: [prajith.id, member.id] }]]);
    assert.equal(team.status, 'waiting');
    assert.match((await ask(admin, 'Zeus: add Mia', [['add_project_members', { projectId: id, personIds: [member.id] }]])).told[0].error, /already on the team/);
  });

  it('schedules, moves and cancels a meeting only after a confirmation', async () => {
    const wanted = ['create_meeting', { title: 'Kickoff', start: '2099-01-31T16:00', link: 'https://meet.example.test/x', audience: 'EVERYBODY' }];
    const { actions: [card] } = await ask(admin, 'Schedule a kickoff for everybody', [wanted]);
    assert.equal(card.status, 'waiting');
    assert.equal(await count('meetings', "title = 'Kickoff'"), 0);
    assert.equal((await confirm(admin, card.id)).status, 200);
    const meeting = await one("SELECT * FROM public.meetings WHERE title = 'Kickoff'");
    assert.equal(new Date(meeting.start_time).toISOString(), '2099-01-31T10:30:00.000Z'); // 16:00 in Kolkata
    assert.ok(await count('meeting_notifications', 'meeting_id = $1', [meeting.id]) > 1);
    const { actions: [move] } = await ask(admin, 'Move the kickoff to 17:00', [['change_meeting', { meetingId: meeting.id, start: '2099-01-31T17:00' }]]);
    assert.equal((await confirm(admin, move.id)).status, 200);
    const { actions: [cancel] } = await ask(admin, 'Cancel the kickoff', [['cancel_meeting', { meetingId: meeting.id }]]);
    assert.equal(cancel.status, 'waiting');
    assert.equal((await api.request(admin, 'POST', `/api/v1/ai/copilot/actions/${cancel.id}/cancel`)).body.action.status, 'cancelled');
    assert.equal((await confirm(admin, cancel.id)).status, 409);
    const now = await one('SELECT status, start_time FROM public.meetings WHERE id = $1', [meeting.id]);
    assert.deepEqual([now.status, new Date(now.start_time).toISOString()], ['SCHEDULED', '2099-01-31T11:30:00.000Z']);
    assert.match((await ask(admin, 'x', [['create_meeting', { ...wanted[1], link: 'javascript:alert(1)' }]])).told[0].error, /./);
    for (const start of ['2099-02-31T16:00', '2099-13-01T16:00', '2099-01-31T25:00', 'tomorrow']) {
      const { told: [answer], actions } = await ask(admin, 'x', [['create_meeting', { ...wanted[1], start }]]);
      assert.match(answer.error, /start has to look like/, start);
      assert.equal(actions.length, 0, `${start} does not exist, so nothing is prepared`);
    }
  });

  it('sends a bug report, and turns it into a task for a person once', async () => {
    const { actions: [card] } = await ask(admin, 'Report a bug: login is slow', [['create_bug_report', { title: 'Login is slow', description: 'It takes a minute' }]]);
    assert.equal(card.status, 'done', JSON.stringify(card));
    const bug = await one("SELECT * FROM public.bug_reports WHERE title = 'Login is slow'");
    assert.equal(bug.reported_by, admin.id);
    const assign = ['assign_bug_report', { bugId: bug.id, personId: prajith.id, deadline: DAY }];
    assert.equal((await ask(admin, 'Give the login bug to Prajith until Friday', [assign])).actions[0].status, 'done');
    assert.match((await ask(admin, 'Give the login bug to Prajith', [assign])).told[0].error, /already has a task/);
    const now = await one('SELECT b.status, t.assigned_to FROM public.bug_reports b JOIN public.tasks t ON t.id = b.converted_task_id WHERE b.id = $1', [bug.id]);
    assert.deepEqual([now.status, now.assigned_to], ['IN_PROGRESS', prajith.id]);
    assert.equal((await ask(admin, 'The login bug is fixed', [['update_bug_report', { bugId: bug.id, status: 'RESOLVED' }]])).actions[0].status, 'done');
  });
});

describe('The record of the Copilot', () => {
  it('cannot be read or changed from the browser', async () => {
    for (const sql of ['SELECT * FROM public.copilot_actions', "UPDATE public.copilot_actions SET status = 'done'", 'SELECT * FROM public.ai_model_lists']) {
      await assert.rejects(database.as(founder, sql), /permission denied/);
    }
  });

  it('undoes a change that cannot be recorded, and does not call it done', async () => {
    await query('CREATE FUNCTION public.fail_test() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN IF NEW.target_id IS NOT NULL THEN RAISE EXCEPTION \'disk full\' USING ERRCODE = \'53100\'; END IF; RETURN NEW; END $$');
    await query('CREATE TRIGGER fail_test BEFORE UPDATE ON public.copilot_actions FOR EACH ROW EXECUTE FUNCTION public.fail_test()');
    const { error } = console;
    console.error = () => {};
    try {
      const { told, actions } = await ask(founder, 'Hi to Prajith', [message(prajith)]);
      assert.deepEqual([told[0].done, actions], [false, []]);
      assert.doesNotMatch(told[0].error, /disk/);
    } finally {
      console.error = error;
      await query('DROP TRIGGER fail_test ON public.copilot_actions');
    }
    assert.equal(await count('direct_messages', 'sender_id = $1', [founder.id]), 0);
  });

  it('tells what was done when the AI fails afterwards', async () => {
    seen = [];
    script = [calls(message(prajith)), ...Array.from({ length: 12 }, () => () => Response.json({ error: {} }, { status: 503 }))];
    const { status, body } = await api.request(founder, 'POST', '/api/v1/ai/copilot', { messages: [{ role: 'user', text: 'Hi to Prajith' }] });
    assert.equal(status, 200, body.error);
    assert.match(body.text, /stopped before it could finish/);
    assert.equal(body.actions[0].status, 'done');
  });

  it('notices an answer that claims a change that never happened', async () => {
    script = [says('I sent the message to Prajith.')];
    seen = [];
    const { body } = await api.request(founder, 'POST', '/api/v1/ai/copilot', { messages: [{ role: 'user', text: 'Hi to Prajith' }] });
    assert.equal(body.changedNothing, true);
  });

  it('sends each step while it happens, and the answer last', async () => {
    seen = [];
    script = [calls(['find_people', { name: 'prajith' }]), calls(message(prajith)), says('Sent.')];
    const { authHeaders } = await import('./helpers/testApi.js');
    const response = await fetch(`${api.baseUrl}/api/v1/ai/copilot`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson', ...authHeaders(founder) }, body: JSON.stringify({ messages: [{ role: 'user', text: 'Hi to Prajith' }] }) });
    const events = (await response.text()).trim().split('\n').map((line) => JSON.parse(line));
    assert.deepEqual(events.map(({ type, tool, isRunning }) => [type, tool, Boolean(isRunning)]), [['step', 'find_people', true], ['step', 'find_people', false], ['step', 'send_chat_message', true], ['step', 'send_chat_message', false], ['answer', undefined, false]]);
    assert.equal(events[3].card.status, 'done');
    const { questionId } = events.at(-1);
    assert.equal((await api.request(founder, 'GET', `/api/v1/ai/copilot/questions/${questionId}`)).body.actions.length, 1);
    assert.equal((await api.request(admin, 'GET', `/api/v1/ai/copilot/questions/${questionId}`)).body.actions.length, 0);
  });

  it('keeps the person apart from the connection: the next request has the rights of the server again', async () => {
    await ask(founder, 'Hi to Prajith', [message(prajith)]);
    const now = await one("SELECT current_user AS role, current_setting('request.jwt.claims', true) AS claims");
    assert.deepEqual([now.role, now.claims || ''], ['postgres', '']);
  });
});
