import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTestDatabase } from './helpers/testDatabase.js';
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
});
