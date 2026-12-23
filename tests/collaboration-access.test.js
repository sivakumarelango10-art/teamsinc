import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase, useTestDatabase } from './helpers/testDatabase.js';
import { startTestApi } from './helpers/testApi.js';

const API = '/api/v1/collaboration';

describe('Collaboration API access', () => {
  let t, api, founder, owner, member, outsider;

  before(async () => {
    t = await useTestDatabase();
    api = await startTestApi();
    [founder, owner, member, outsider] = await Promise.all([
      t.createUser('Boss', 'FOUNDER'), t.createUser('Owner'), t.createUser('Member'), t.createUser('Outsider')
    ]);
  });
  after(() => api.close());

  it('keeps a group poll inside its group, leadership included', async () => {
    const groupId = (await t.as(owner, 'SELECT public.create_chat_group($1, NULL, NULL, $2::uuid[]) id', ['Launch', [member.id]])).rows[0].id;
    const poll = { question: 'Ship it?', options: ['Yes', 'No'], group_id: groupId, post_to_chat: false };
    assert.equal((await api.request(outsider, 'POST', `${API}/polls`, poll)).status, 403);

    const created = await api.request(owner, 'POST', `${API}/polls`, poll);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const { id } = created.body.poll;
    const option = (await t.query('SELECT id FROM public.poll_options WHERE poll_id = $1 LIMIT 1', [id])).rows[0].id;
    const vote = (user) => api.request(user, 'POST', `${API}/polls/${id}/vote`, { option_ids: [option], voter_id: user.id });

    assert.equal((await vote(member)).status, 200);
    for (const user of [outsider, founder]) {
      assert.ok([403, 404].includes((await vote(user)).status));
      assert.ok([403, 404].includes((await api.request(user, 'GET', `${API}/polls/${id}`)).status));
    }
    assert.equal((await t.query('SELECT * FROM public.poll_votes WHERE poll_id = $1', [id])).rows.length, 1);
  });

  it('reassigns a task when its transfer is accepted, and only then', async () => {
    const taskId = (await t.query(`INSERT INTO public.tasks (title, deadline, assigned_to, assigned_by)
      VALUES ('Handover', CURRENT_DATE + 7, $1, $2) RETURNING id`, [owner.id, founder.id])).rows[0].id;
    const assignee = async () => (await t.query('SELECT assigned_to FROM public.tasks WHERE id = $1', [taskId])).rows[0].assigned_to;

    const requested = await api.request(owner, 'POST', `${API}/transfers`, {
      task_id: taskId, to_user_id: member.id, reason: 'On leave next week', post_to_chat: false
    });
    assert.equal(requested.status, 201, JSON.stringify(requested.body));
    const accept = (user) => api.request(user, 'POST', `${API}/transfers/${requested.body.transfer.id}/accept`, { user_id: user.id });

    assert.equal((await accept(outsider)).status, 403);
    assert.equal(await assignee(), owner.id);
    assert.equal((await accept(member)).status, 200);
    assert.equal(await assignee(), member.id);
  });

  it('still stops members from reassigning their own tasks directly', async () => {
    const taskId = (await t.query(`INSERT INTO public.tasks (title, deadline, assigned_to, assigned_by)
      VALUES ('Mine', CURRENT_DATE, $1, $2) RETURNING id`, [owner.id, founder.id])).rows[0].id;
    await assert.rejects(t.as(owner, 'UPDATE public.tasks SET assigned_to = $1 WHERE id = $2', [outsider.id, taskId]), /Only Administrators|row-level security/);
    assert.equal((await t.as(owner, "UPDATE public.tasks SET status = 'IN_PROGRESS' WHERE id = $1 RETURNING id", [taskId])).rows.length, 1);
  });

  const newTask = async (assignee, over = {}) => (await t.query(`INSERT INTO public.tasks (title, deadline, assigned_to, assigned_by, project_id)
    VALUES ('Work', CURRENT_DATE + 7, $1, $2, $3) RETURNING id`, [assignee.id, founder.id, over.projectId || null])).rows[0].id;
  const notificationsOf = async (user) => (await t.as(user, 'SELECT type, message, reference_id FROM public.collaboration_notifications ORDER BY created_at')).rows;

  it('counts one vote per person, lets them change it and stops at closing', async () => {
    const make = (over) => api.request(owner, 'POST', `${API}/polls`, { question: 'Lunch?', options: ['Pizza', 'Salad'], channel: 'general', ...over });
    const { body: { poll } } = await make({ allow_vote_change: true });
    const [pizza, salad] = poll.options.map((option) => option.id);
    const vote = (user, options, id = poll.id) => api.request(user, 'POST', `${API}/polls/${id}/vote`, { option_ids: options });

    assert.equal((await vote(member, [pizza, salad])).status, 400, 'one answer only');
    assert.equal((await vote(member, [pizza])).body.poll.options[0].voteCount, 1);
    const changed = (await vote(member, [salad])).body.poll;
    assert.deepEqual(changed.options.map((option) => [option.voteCount, option.hasVoted, option.percentage]), [[0, false, 0], [1, true, 100]]);
    assert.equal(changed.totalVotersCount, 1);

    assert.equal((await api.request(member, 'POST', `${API}/polls/${poll.id}/close`)).status, 403);
    assert.equal((await api.request(owner, 'POST', `${API}/polls/${poll.id}/close`)).status, 200);
    assert.ok((await vote(member, [pizza])).status >= 400);

    const other = (await make({ allow_vote_change: false })).body.poll;
    assert.ok((await vote(member, [other.options[0].id, pizza], other.id)).status >= 400, 'options of another poll do not count');
    assert.equal((await vote(member, [other.options[0].id], other.id)).status, 200);
    assert.ok((await vote(member, [other.options[1].id], other.id)).status >= 400);
  });

  it('does not say who voted in an anonymous poll', async () => {
    const { body: { poll } } = await api.request(owner, 'POST', `${API}/polls`, { question: 'Happy?', options: ['Yes', 'No'], channel: 'general', is_anonymous: true });
    await api.request(member, 'POST', `${API}/polls/${poll.id}/vote`, { option_ids: [poll.options[0].id] });
    const seen = (await api.request(owner, 'GET', `${API}/polls/${poll.id}`)).body;
    assert.equal(seen.poll.options[0].voteCount, 1);
    assert.ok(!JSON.stringify(seen).includes(member.full_name) && !JSON.stringify(seen).includes(member.id));
  });

  it('shows a group note to its group and a personal note to nobody else', async () => {
    const groupId = (await t.as(owner, 'SELECT public.create_chat_group($1, NULL, NULL, $2::uuid[]) id', ['Notes', [member.id]])).rows[0].id;
    const create = async (over) => (await api.request(owner, 'POST', `${API}/notes`, { title: 'Plan', content: 'Text', todo_items: ['One', 'Two'], ...over })).body.note;
    const shared = await create({ group_id: groupId, visibility: 'SHARED' });
    const personal = await create({ visibility: 'PERSONAL' });
    const read = async (user, note) => (await api.request(user, 'GET', `${API}/notes/${note.id}`)).status;
    assert.deepEqual([await read(member, shared), await read(outsider, shared), await read(founder, shared)], [200, 404, 404]);
    assert.deepEqual([await read(owner, personal), await read(member, personal)], [200, 404]);

    const toggle = (user) => api.request(user, 'PATCH', `${API}/todos/${shared.todo_items[0].id}/toggle`, { is_completed: true });
    assert.equal((await toggle(outsider)).status, 404);
    assert.equal((await toggle(member)).status, 200);
    const current = (await api.request(owner, 'GET', `${API}/notes/${shared.id}`)).body.note;
    assert.deepEqual(current.todo_items.map((item) => item.is_completed), [true, false]);

    await t.as(owner, 'SELECT public.delete_chat_group($1)', [groupId]);
    assert.equal(await read(owner, shared), 404, 'the note goes with its group');
  });

  it('moves the task along with a progress report of its assignee', async () => {
    const taskId = await newTask(member);
    const report = (user, over) => api.request(user, 'POST', `${API}/reports`, { task_id: taskId, summary: 'Half way', status: 'IN_PROGRESS', progress_percentage: 40, ...over });
    assert.equal((await report(outsider)).status, 403);
    assert.equal((await report(member, { status: 'REVIEW' })).status, 400);
    assert.equal((await report(member)).status, 201);
    const task = async () => (await t.query('SELECT status, progress_percentage FROM public.tasks WHERE id = $1', [taskId])).rows[0];
    assert.deepEqual(await task(), { status: 'IN_PROGRESS', progress_percentage: 40 });
    await report(member, { status: 'COMPLETED' });
    assert.deepEqual(await task(), { status: 'COMPLETED', progress_percentage: 100 });
    assert.equal((await api.request(outsider, 'GET', `${API}/tasks/${taskId}/reports`)).status, 403);
    assert.equal((await api.request(member, 'GET', `${API}/tasks/${taskId}/reports`)).body.reports.length, 2);
  });

  it('lets people see the tasks of their project', async () => {
    const projectId = (await t.query("INSERT INTO public.projects (name, owner_id) VALUES ('Site', $1) RETURNING id", [founder.id])).rows[0].id;
    const taskId = await newTask(owner, { projectId });
    const status = async () => (await api.request(member, 'GET', `${API}/tasks/${taskId}/reports`)).status;
    assert.equal(await status(), 403);
    await newTask(member, { projectId });
    assert.equal(await status(), 403, 'a task of their own does not open the others');
    await t.query('INSERT INTO public.project_members (project_id, user_id) VALUES ($1, $2)', [projectId, member.id]);
    assert.equal(await status(), 200);
  });

  it('keeps the task where it is when a transfer is declined, and tells both sides', async () => {
    const taskId = await newTask(owner);
    const { body: { transfer } } = await api.request(owner, 'POST', `${API}/transfers`, { task_id: taskId, to_user_id: outsider.id, reason: 'Too much to do' });
    assert.deepEqual((await notificationsOf(outsider)).at(-1), {
      type: 'TASK_TRANSFER_REQUEST', message: 'Owner asked you to take over "Work".', reference_id: transfer.id
    });
    assert.equal((await api.request(outsider, 'GET', `${API}/transfers/${transfer.id}`)).status, 200, 'the notification can be opened');
    assert.equal((await api.request(outsider, 'POST', `${API}/transfers/${transfer.id}/reject`, { rejection_reason: 'Me too' })).status, 200);
    assert.equal((await t.query('SELECT assigned_to FROM public.tasks WHERE id = $1', [taskId])).rows[0].assigned_to, owner.id);
    assert.match((await notificationsOf(owner)).at(-1).message, /declined .* Reason: Me too/);
    assert.equal((await api.request(outsider, 'POST', `${API}/transfers/${transfer.id}/accept`)).status, 409);
  });
});

for (const liveLike of [false, true]) {
  describe(`Task notifications and closed tables (${liveLike ? 'live-like policies' : 'repository schema'})`, () => {
    let t, boss, worker, other;
    before(async () => {
      t = await createTestDatabase({ liveLike });
      [boss, worker, other] = await Promise.all([t.createUser('Boss', 'FOUNDER'), t.createUser('Worker'), t.createUser('Other')]);
    });

    const count = async (user) => (await t.as(user, 'SELECT id FROM public.collaboration_notifications')).rows.length;

    it('tells the assignee about a new and a reassigned task, and nobody else', async () => {
      const { rows: [task] } = await t.as(boss, `INSERT INTO public.tasks (title, deadline, assigned_to, assigned_by)
        VALUES ('Write docs', CURRENT_DATE, $1, $2) RETURNING id`, [worker.id, boss.id]);
      const { rows: [told] } = await t.as(worker, 'SELECT type, message, reference_id, is_read FROM public.collaboration_notifications');
      assert.deepEqual(told, { type: 'TASK_ASSIGNED', message: 'Boss assigned you "Write docs".', reference_id: task.id, is_read: false });
      assert.deepEqual([await count(boss), await count(other)], [0, 0]);

      await t.as(boss, "UPDATE public.tasks SET status = 'IN_PROGRESS' WHERE id = $1", [task.id]);
      assert.equal(await count(worker), 1, 'other changes are not an assignment');
      await t.as(boss, 'UPDATE public.tasks SET assigned_to = $1 WHERE id = $2', [other.id, task.id]);
      assert.deepEqual([await count(worker), await count(other)], [1, 1]);
    });

    it('lets people mark only their own notifications as read, and change nothing else', async () => {
      assert.equal((await t.as(other, 'UPDATE public.collaboration_notifications SET is_read = true RETURNING id')).rows.length, 1);
      assert.deepEqual((await t.as(worker, 'SELECT is_read FROM public.collaboration_notifications')).rows, [{ is_read: false }]);
      await assert.rejects(t.as(worker, "UPDATE public.collaboration_notifications SET message = 'x'"), /permission denied/);
      await assert.rejects(t.as(worker, "INSERT INTO public.collaboration_notifications (recipient_id, type, title, message) VALUES ($1, 'x', 'x', 'x')", [other.id]), /permission denied/);
    });

    it('closes the tables behind the server', async () => {
      for (const table of ['polls', 'poll_options', 'poll_votes', 'notes', 'todo_items', 'task_progress_reports', 'task_transfers', 'task_transfer_history']) {
        for (const statement of [`SELECT * FROM public.${table}`, `DELETE FROM public.${table}`]) {
          await assert.rejects(t.as(boss, statement), /permission denied/, statement);
        }
      }
    });
  });
}
