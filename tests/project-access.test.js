import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from './helpers/testDatabase.js';

const DENIED = /permission denied|row-level security|Only|not a member/i;

for (const liveLike of [false, true]) {
  describe(`Project access and project chats (${liveLike ? 'live-like policies' : 'repository schema'})`, () => {
    let t, founder, admin, advisor, ann, ben, cat, project;

    const createProject = async (user, name, members = [], id = null) => (await t.as(user, "SELECT public.save_project($1, $2, '{}', $3) AS id",
      [id, { name, description: 'About it', status: 'ACTIVE', priority: 'HIGH' }, members.map((m) => m.id)])).rows[0].id;
    const addTask = async (user, projectId, assignee, over = {}) => (await t.as(user,
      `INSERT INTO public.tasks (title, status, deadline, assigned_to, assigned_by, project_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [over.title || 'Work', over.status || 'TODO', over.deadline || '2099-01-01', assignee.id, (over.assignedBy || user).id, projectId])).rows[0];
    const seen = async (user, sql, params = []) => (await t.as(user, sql, params)).rows;
    const tasksOf = async (user) => (await seen(user, 'SELECT title FROM public.tasks WHERE project_id = $1 ORDER BY title', [project])).map((r) => r.title);
    const overview = async (user, id = project) => (await seen(user, "SELECT * FROM public.get_project_overview('2026-12-23') WHERE project_id = $1", [id]))[0];
    const chatOf = async (id) => (await t.query('SELECT * FROM public.chat_groups WHERE project_id = $1', [id])).rows[0];
    const peopleIn = async (groupId) => Object.fromEntries((await t.query(
      'SELECT p.full_name, m.role FROM public.chat_group_members m JOIN public.profiles p ON p.id = m.user_id WHERE m.group_id = $1 ORDER BY 1', [groupId])).rows.map((r) => [r.full_name, r.role]));

    before(async () => {
      t = await createTestDatabase({ liveLike });
      founder = await t.createUser('Fay', 'FOUNDER');
      admin = await t.createUser('Adam', 'ADMIN');
      advisor = await t.createUser('Ava', 'FOUNDING_ADVISOR');
      ann = await t.createUser('Ann');
      ben = await t.createUser('Ben');
      cat = await t.createUser('Cat');
      project = await createProject(admin, 'Rover', [ann]);
      await addTask(admin, project, ann, { title: 'A', status: 'COMPLETED' });
      await addTask(admin, project, ann, { title: 'B', status: 'IN_PROGRESS', deadline: '2026-12-01' });
      await addTask(admin, project, ben, { title: 'C' });
      await addTask(admin, project, ann, { title: 'D', status: 'CANCELLED' });
    });
    after(() => t.close());

    it('shows every project to everyone, but its inside only to the team and leadership', async () => {
      await t.query("INSERT INTO public.project_milestones (project_id, title, created_by) VALUES ($1, 'Secret step', $2)", [project, admin.id]);
      for (const user of [founder, admin, advisor, ann, ben, cat]) {
        assert.equal((await seen(user, 'SELECT name, description, status FROM public.projects WHERE id = $1', [project])).length, 1, user.full_name);
      }
      for (const table of ['project_members', 'project_milestones']) {
        const count = async (user) => (await seen(user, `SELECT 1 FROM public.${table} WHERE project_id = $1`, [project])).length;
        assert.deepEqual([await count(founder), await count(advisor), await count(ann), await count(ben), await count(cat)], [1, 1, 1, 0, 0], table);
      }
      await assert.rejects(t.as(null, 'SELECT * FROM public.projects'), DENIED);
      await assert.rejects(t.as(null, 'SELECT * FROM public.get_project_overview()'), DENIED);
    });

    it('shows someone outside the team only the task they were given', async () => {
      assert.deepEqual(await tasksOf(founder), ['A', 'B', 'C', 'D']);
      assert.deepEqual(await tasksOf(ann), ['A', 'B', 'C', 'D']);
      assert.deepEqual(await tasksOf(ben), ['C']);
      assert.deepEqual(await tasksOf(cat), []);
      await t.as(ben, "UPDATE public.tasks SET status = 'IN_PROGRESS' WHERE title = 'C'");
      await t.as(cat, "UPDATE public.tasks SET status = 'COMPLETED' WHERE title = 'C'");
      assert.equal((await t.query("SELECT status FROM public.tasks WHERE title = 'C'")).rows[0].status, 'IN_PROGRESS');
    });

    it('gives everyone the progress as totals', async () => {
      const totals = { todo: 0, started: 2, completed: 1, overdue: 1 };
      const pick = ({ todo, started, completed, overdue }) => ({ todo, started, completed, overdue });
      assert.deepEqual(pick(await overview(cat)), totals);
      assert.deepEqual(pick(await overview(founder)), totals);
      const flags = async (user) => { const o = await overview(user); return [o.can_open, o.is_mine, Boolean(o.chat_group_id)]; };
      assert.deepEqual(await flags(founder), [true, false, true]);
      assert.deepEqual(await flags(admin), [true, true, true]);
      assert.deepEqual(await flags(advisor), [true, false, false]);
      assert.deepEqual(await flags(ann), [true, true, true]);
      assert.deepEqual(await flags(ben), [false, true, false]);
      assert.deepEqual(await flags(cat), [false, false, false]);
    });

    it('lets leadership assign tasks to anyone active, and records who really did it', async () => {
      const task = await addTask(founder, project, cat, { title: 'E', assignedBy: ann });
      assert.equal(task.assigned_by, founder.id);
      const { rows } = await t.as(admin, 'UPDATE public.tasks SET assigned_to = $1 WHERE id = $2 RETURNING assigned_by', [ben.id, task.id]);
      assert.equal(rows[0].assigned_by, admin.id);
      await assert.rejects(addTask(ann, project, ann, { title: 'F' }), DENIED);
      await t.as(founder, 'UPDATE public.profiles SET is_active = false WHERE id = $1', [cat.id]);
      await assert.rejects(addTask(founder, project, cat, { title: 'F' }), /active account/);
      await t.as(founder, 'UPDATE public.profiles SET is_active = true WHERE id = $1', [cat.id]);
      await t.query('DELETE FROM public.tasks WHERE id = $1', [task.id]);
    });

    it('creates one chat per project with the owner, the team and the Founder', async () => {
      const chat = await chatOf(project);
      assert.equal(chat.name, 'Rover');
      assert.deepEqual(await peopleIn(chat.id), { Adam: 'OWNER', Ann: 'MEMBER', Fay: 'ADMIN' });
      await createProject(admin, 'Rover', [ben], project);
      await createProject(founder, 'Rover two', [], project);
      const { rows } = await t.query('SELECT id, name FROM public.chat_groups WHERE project_id = $1', [project]);
      assert.deepEqual(rows, [{ id: chat.id, name: 'Rover two' }]);
      assert.deepEqual(Object.keys(await peopleIn(chat.id)), ['Adam', 'Ann', 'Ben', 'Fay']);
      await assert.rejects(t.query('INSERT INTO public.chat_groups (name, project_id) VALUES ($1, $2)', ['Second', project]), /unique/i);

      const long = await createProject(founder, 'x'.repeat(120), [ann]);
      assert.equal((await chatOf(long)).name.length, 80);
      assert.deepEqual(await peopleIn((await chatOf(long)).id), { Ann: 'MEMBER', Fay: 'OWNER' });
      await t.query('DELETE FROM public.projects WHERE id = $1', [long]);
    });

    it('creates the chat for a team chosen by department too', async () => {
      const department = (await t.query("INSERT INTO public.departments (name) VALUES ('Robotics') RETURNING id")).rows[0].id;
      const { rows } = await t.as(admin, 'SELECT public.save_project(NULL, $1, $2, $3) AS id',
        [{ name: 'By department', status: 'ACTIVE', priority: 'LOW' }, [department], [ben.id, cat.id]]);
      assert.deepEqual(await peopleIn((await chatOf(rows[0].id)).id), { Adam: 'OWNER', Ben: 'MEMBER', Cat: 'MEMBER', Fay: 'ADMIN' });
      assert.equal((await seen(ann, 'SELECT 1 FROM public.project_departments WHERE project_id = $1', [rows[0].id])).length, 1, 'the department is basic information');
      await t.query('DELETE FROM public.projects WHERE id = $1', [rows[0].id]);
    });

    it('keeps a chosen chat name when the project is renamed', async () => {
      const id = await createProject(admin, 'Alpha', [ann]);
      const chat = await chatOf(id);
      await t.as(admin, "SELECT public.update_chat_group($1, 'Our corner', '', NULL)", [chat.id]);
      await createProject(admin, 'Beta', [], id);
      assert.equal((await chatOf(id)).name, 'Our corner');
      await t.query('DELETE FROM public.projects WHERE id = $1', [id]);
    });

    it('follows the project team, and only the project team', async () => {
      const chat = await chatOf(project);
      const say = (user) => t.as(user, `INSERT INTO public.messages (channel, group_id, sender_id, sender_name, sender_email, content)
        VALUES ('group', $1, $2, 'x', 'x', 'Hi')`, [chat.id, user.id]);
      await say(ben);
      await say(founder);
      await t.as(admin, 'DELETE FROM public.project_members WHERE project_id = $1 AND user_id = $2', [project, ben.id]);
      await assert.rejects(say(ben), DENIED);
      assert.equal((await seen(ben, 'SELECT 1 FROM public.messages WHERE group_id = $1', [chat.id])).length, 0);
      assert.equal((await seen(ann, 'SELECT 1 FROM public.messages WHERE group_id = $1', [chat.id])).length, 2, 'the history stays');

      // The Founder can be on the team; leaving the team does not take them out of the chat.
      await t.as(admin, 'INSERT INTO public.project_members (project_id, user_id) VALUES ($1, $2)', [project, founder.id]);
      await t.as(admin, 'DELETE FROM public.project_members WHERE project_id = $1 AND user_id = $2', [project, founder.id]);
      assert.deepEqual(await peopleIn(chat.id), { Adam: 'OWNER', Ann: 'MEMBER', Fay: 'ADMIN' });

      await assert.rejects(t.as(admin, 'SELECT public.add_chat_group_members($1, $2)', [chat.id, [cat.id]]), /project team/);
      await assert.rejects(t.as(admin, 'SELECT public.remove_chat_group_member($1, $2)', [chat.id, ann.id]), /project team/);
      await assert.rejects(t.as(founder, 'SELECT public.leave_chat_group($1)', [chat.id]), /project/);
      await assert.rejects(t.as(admin, 'SELECT public.delete_chat_group($1)', [chat.id]), /project/);
      await assert.rejects(t.as(cat, 'SELECT public.add_chat_group_members($1, $2)', [chat.id, [cat.id]]), DENIED);
      await assert.rejects(t.as(cat, 'UPDATE public.chat_groups SET project_id = NULL WHERE id = $1', [chat.id]), DENIED);
      const { rows } = await t.as(ann, 'SELECT project_id FROM public.get_my_chat_groups() WHERE project_id IS NOT NULL');
      assert.deepEqual(rows, [{ project_id: project }]);
    });

    it('adds a new Founder to every project chat and removes a former one', async () => {
      const chat = await chatOf(project);
      await t.as(founder, "UPDATE public.profiles SET role = 'FOUNDER' WHERE id = $1", [cat.id]);
      assert.equal((await peopleIn(chat.id)).Cat, 'ADMIN');
      await t.as(founder, "UPDATE public.profiles SET role = 'MEMBER' WHERE id = $1", [cat.id]);
      assert.equal((await peopleIn(chat.id)).Cat, undefined);
    });

    it('keeps the messages as an ordinary group when the project is deleted', async () => {
      const chat = await chatOf(project);
      await t.as(admin, 'DELETE FROM public.projects WHERE id = $1', [project]);
      const { rows } = await t.query('SELECT project_id FROM public.chat_groups WHERE id = $1', [chat.id]);
      assert.deepEqual(rows, [{ project_id: null }]);
      assert.deepEqual(await peopleIn(chat.id), { Adam: 'OWNER', Ann: 'MEMBER', Fay: 'ADMIN' });
      await t.as(admin, 'SELECT public.delete_chat_group($1)', [chat.id]);
    });
  });
}
