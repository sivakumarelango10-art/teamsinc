import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from './helpers/testDatabase.js';

const DENIED = /permission denied|access denied|row-level security|Only|not a member/i;

for (const liveLike of [false, true]) {
  describe(`Groups, mentions, profiles and cleanup (${liveLike ? 'live-like policies' : 'repository schema'})`, () => {
    let t, founder, admin, advisor, ann, ben, cat, outsider;

    const createGroup = async (creator, members, name = 'Launch crew') =>
      (await t.as(creator, "SELECT public.create_chat_group($1, '', NULL, $2) AS id", [name, members.map((m) => m.id)])).rows[0].id;
    const send = async (user, groupId, extra = {}) => (await t.as(user,
      `INSERT INTO public.messages (channel, group_id, sender_id, sender_name, sender_email, content, file_url, mentions, metadata)
       VALUES ($1, $2, $3, 'x', 'x', $4, $5, $6, $7) RETURNING *`,
      [groupId ? 'group' : extra.channel || 'general', groupId, user.id, extra.content || 'Hello', extra.fileUrl || null, extra.mentions || [], extra.metadata || {}])).rows[0];
    const count = async (sql, params) => Number((await t.query(`SELECT count(*) AS n FROM ${sql}`, params)).rows[0].n);
    const addFile = async (user, bucket, name, days = 0) => t.query(
      `INSERT INTO storage.objects (bucket_id, name, owner_id, metadata, created_at) VALUES ($1, $2, $3, '{"size": 100}', now() - make_interval(days => $4))`,
      [bucket, name, user.auth_user_id, days]);
    const linkTo = (bucket, name, kind = 'sign') => `https://x.supabase.co/storage/v1/object/${kind}/${bucket}/${name}?token=abc`;
    const pending = async (user) => (await t.as(user, 'SELECT name FROM public.get_pending_file_deletions()')).rows.map((r) => r.name);
    const visibleFiles = async (user, name) => (await t.as(user, 'SELECT 1 FROM storage.objects WHERE name = $1', [name])).rows.length;

    before(async () => {
      t = await createTestDatabase({ liveLike });
      founder = await t.createUser('Fay Founder', 'FOUNDER');
      admin = await t.createUser('Adam Admin', 'ADMIN');
      advisor = await t.createUser('Ava Advisor', 'FOUNDING_ADVISOR');
      ann = await t.createUser('Ann');
      ben = await t.createUser('Ben');
      cat = await t.createUser('Cat');
      outsider = await t.createUser('Otto');
    });
    after(() => t.close());

    it('lets only the owner delete a group, with everything in it', async () => {
      const id = await createGroup(ann, [ben]);
      await t.as(ann, "SELECT public.set_chat_group_member_role($1, $2, 'ADMIN')", [id, ben.id]);
      await send(ben, id);
      await t.query("INSERT INTO public.call_history (room_id, caller_name, caller_email) VALUES ($1, 'a', 'a')", [`group_${id}`]);
      for (const user of [ben, outsider, founder]) await assert.rejects(t.as(user, 'SELECT public.delete_chat_group($1)', [id]), DENIED);
      await t.as(ann, 'SELECT public.delete_chat_group($1)', [id]);
      for (const table of ['chat_group_members', 'messages']) assert.equal(await count(`public.${table} WHERE group_id = $1`, [id]), 0, table);
      assert.equal(await count('public.chat_groups WHERE id = $1', [id]), 0);
      assert.equal(await count('public.call_history WHERE room_id = $1', [`group_${id}`]), 0);
    });

    it('hands the group to an admin when the owner leaves and removes it after the last person', async () => {
      const id = await createGroup(ann, [ben, cat]);
      await t.as(ann, "SELECT public.set_chat_group_member_role($1, $2, 'ADMIN')", [id, cat.id]);
      await t.as(ann, 'SELECT public.leave_chat_group($1)', [id]);
      assert.equal((await t.query("SELECT user_id FROM public.chat_group_members WHERE group_id = $1 AND role = 'OWNER'", [id])).rows[0].user_id, cat.id);
      await t.as(cat, 'SELECT public.leave_chat_group($1)', [id]);
      await send(ben, id);
      await t.as(ben, 'SELECT public.leave_chat_group($1)', [id]);
      assert.equal(await count('public.chat_groups WHERE id = $1', [id]), 0);
      assert.equal(await count('public.messages WHERE group_id = $1', [id]), 0);
    });

    it('applies group permissions in the database', async () => {
      const id = await createGroup(ann, [ben]);
      const settings = (user, edit, post, add) => t.as(user, 'SELECT public.update_chat_group_settings($1, $2, $3, $4)', [id, edit, post, add]);
      const rename = (user) => t.as(user, "SELECT public.update_chat_group($1, 'Renamed', '', NULL)", [id]);
      const add = (user, who) => t.as(user, 'SELECT public.add_chat_group_members($1, $2)', [id, [who.id]]);

      await assert.rejects(rename(ben), DENIED);
      await assert.rejects(add(ben, cat), DENIED);
      await assert.rejects(settings(ben, 'EVERYONE', 'EVERYONE', 'EVERYONE'), DENIED);
      await assert.rejects(settings(ann, 'ANYBODY', 'EVERYONE', 'EVERYONE'), /check constraint/);
      await send(ben, id);

      await settings(ann, 'EVERYONE', 'ADMINS', 'EVERYONE');
      await rename(ben);
      await add(ben, cat);
      await assert.rejects(send(ben, id), DENIED);
      await send(ann, id);
      const [group] = (await t.as(ben, 'SELECT * FROM public.get_my_chat_groups()')).rows.filter((g) => g.id === id);
      assert.deepEqual([group.name, group.who_can_send, group.member_count], ['Renamed', 'ADMINS', 3]);
    });

    it('keeps mentions of people in the chat only and counts unread ones', async () => {
      const id = await createGroup(ann, [ben, cat]);
      const message = await send(ann, id, { mentions: [ben.id, outsider.id, ann.id] });
      assert.deepEqual(message.mentions, [ben.id]);
      const unread = async (user) => (await t.as(user, 'SELECT * FROM public.get_my_chat_groups()')).rows.find((g) => g.id === id);
      assert.deepEqual([(await unread(ben)).unread_mentions, (await unread(cat)).unread_mentions, (await unread(cat)).unread_count], [1, 0, 1]);
      await t.as(ben, 'SELECT public.mark_chat_group_read($1)', [id]);
      assert.equal((await unread(ben)).unread_mentions, 0);
      assert.deepEqual((await send(founder, null, { channel: 'leadership', mentions: [ben.id, admin.id] })).mentions, [admin.id]);
      assert.deepEqual((await send(ann, null, { mentions: [advisor.id, ben.id] })).mentions, [ben.id]);
    });

    it('opens private Realtime topics to the people of that room only', async () => {
      const id = await createGroup(ann, [ben]);
      const canJoin = (user, topic) => t.db.transaction(async (tx) => {
        await tx.query("SELECT set_config('request.jwt.claims', $1, true), set_config('realtime.topic', $2, true)",
          [JSON.stringify(user ? { sub: user.auth_user_id } : { role: 'anon' }), topic]);
        await tx.exec(`SET LOCAL ROLE ${user ? 'authenticated' : 'anon'}`);
        return tx.query("INSERT INTO realtime.messages (topic, extension) VALUES ($1, 'broadcast')", [topic]);
      }).then(() => true, () => false);
      for (const kind of ['call', 'chat']) {
        assert.equal(await canJoin(ben, `${kind}:group_${id}`), true);
        for (const user of [outsider, founder, null]) assert.equal(await canJoin(user, `${kind}:group_${id}`), false);
        assert.equal(await canJoin(ann, `${kind}:leadership`), false);
        assert.equal(await canJoin(admin, `${kind}:leadership`), true);
      }
      assert.equal(await canJoin(ann, 'online-presence'), true);
      assert.equal(await canJoin(null, 'online-presence'), false);
      assert.equal(await canJoin(ann, 'anything-else'), false);
    });

    it('names the real host of a call and closes calls nobody is in', async () => {
      const { rows: [call] } = await t.as(ann,
        "INSERT INTO public.call_history (room_id, caller_name, caller_email, status) VALUES ('general', 'Fay Founder', $1, 'ongoing') RETURNING *", [founder.email]);
      assert.deepEqual([call.caller_name, call.caller_email], ['Ann', ann.email]);
      await assert.rejects(t.as(ben, "UPDATE public.call_history SET caller_name = 'x' WHERE id = $1", [call.id]), DENIED);
      const status = async () => (await t.query('SELECT status FROM public.call_history WHERE id = $1', [call.id])).rows[0].status;
      await t.as(ben, 'SELECT public.close_stale_calls()');
      assert.equal(await status(), 'ongoing');
      await t.query('ALTER TABLE public.call_history DISABLE TRIGGER trg_stamp_call');
      await t.query("UPDATE public.call_history SET last_active_at = now() - interval '3 minutes' WHERE id = $1", [call.id]);
      await t.query('ALTER TABLE public.call_history ENABLE TRIGGER trg_stamp_call');
      await t.as(ben, 'SELECT public.close_stale_calls()');
      assert.equal(await status(), 'ended');
    });

    it('measures calls on the server and never reopens a finished one', async () => {
      const { rows: [call] } = await t.as(ann,
        "INSERT INTO public.call_history (room_id, caller_name, caller_email, status, started_at) VALUES ('general', 'a', 'a', 'ongoing', '2020-01-01') RETURNING *");
      assert.ok(Date.now() - new Date(call.started_at).getTime() < 60_000);
      const { rows: [ended] } = await t.as(ben, "UPDATE public.call_history SET status = 'ended' WHERE id = $1 RETURNING *", [call.id]);
      assert.ok(ended.ended_at);
      assert.ok(ended.duration_seconds < 60);
      await t.as(ben, "UPDATE public.call_history SET status = 'ongoing' WHERE id = $1", [call.id]);
      assert.equal((await t.query('SELECT status FROM public.call_history WHERE id = $1', [call.id])).rows[0].status, 'ended');
    });

    it('keeps the user directory read-only for Members', async () => {
      await assert.rejects(t.as(ann, "INSERT INTO public.profiles (full_name, email, role) VALUES ('New', 'new@example.test', 'MEMBER')"), DENIED);
      await assert.rejects(t.as(ann, "UPDATE public.profiles SET role = 'ADMIN' WHERE id = $1", [ann.id]), DENIED);
      for (const sql of ["UPDATE public.profiles SET role = 'ADMIN'", 'UPDATE public.profiles SET is_active = false', 'DELETE FROM public.profiles']) {
        assert.equal((await t.as(ann, `${sql} WHERE id = $1`, [ben.id])).affectedRows, 0);
      }
    });

    it('stops an Admin from granting or taking the Founder role', async () => {
      const setRole = (user, target, role) => t.as(user, 'UPDATE public.profiles SET role = $2 WHERE id = $1', [target.id, role]);
      await assert.rejects(setRole(admin, admin, 'FOUNDER'), DENIED);
      await assert.rejects(setRole(admin, founder, 'MEMBER'), DENIED);
      await assert.rejects(t.as(admin, 'UPDATE public.profiles SET is_active = false WHERE id = $1', [founder.id]), DENIED);
      await assert.rejects(t.as(admin, "INSERT INTO public.profiles (full_name, email, role) VALUES ('New', 'new@example.test', 'FOUNDER')"), DENIED);
      await setRole(admin, cat, 'ADMIN');
      await setRole(founder, cat, 'MEMBER');
    });

    it('keeps at least one active Founder', async () => {
      for (const sql of ['DELETE FROM public.profiles', "UPDATE public.profiles SET role = 'MEMBER'", 'UPDATE public.profiles SET is_active = false']) {
        await assert.rejects(t.as(founder, `${sql} WHERE id = $1`, [founder.id]), /at least one active Founder/);
      }
    });

    it('lets a person who was removed and added again use their old sign-in account', async () => {
      const add = (user, email) => t.as(user, "INSERT INTO public.profiles (full_name, email, auth_user_id) VALUES ('Rae', $1, $2) RETURNING *", [email, ann.auth_user_id]);
      const rae = await t.createUser('Rae');
      await t.query(`UPDATE auth.users SET raw_user_meta_data = '{"picture": "https://x.test/rae.jpg"}' WHERE id = $1`, [rae.auth_user_id]);
      await t.as(founder, 'DELETE FROM public.profiles WHERE id = $1', [rae.id]);
      const { rows: [again] } = await add(admin, rae.email.toUpperCase());
      assert.deepEqual([again.auth_user_id, again.avatar_url], [rae.auth_user_id, 'https://x.test/rae.jpg']);

      // Neither an unconfirmed email nor the person who adds the profile can claim an account.
      await t.query('UPDATE auth.users SET email_confirmed_at = NULL WHERE id = $1', [rae.auth_user_id]);
      await t.as(founder, 'DELETE FROM public.profiles WHERE id = $1', [again.id]);
      const { rows: [unlinked] } = await add(admin, rae.email);
      assert.equal(unlinked.auth_user_id, null);
      await t.query('DELETE FROM public.profiles WHERE id = $1', [unlinked.id]);
    });

    it('accepts bug reports only in the reporter’s own name and hides who has an account', async () => {
      const report = (user, by) => t.as(user, `INSERT INTO public.bug_reports (title, description, reported_by, reporter_name, reporter_email)
        VALUES ('Broken', 'It broke', $1, 'x', 'x')`, [by.id]);
      await report(ann, ann);
      await assert.rejects(report(ann, ben), DENIED);
      for (const user of [null, ann]) await assert.rejects(t.as(user, 'SELECT public.check_email_registered($1)', [ben.email]), DENIED);
    });

    it('shows profile fields and files according to the owner’s choices', async () => {
      const resume = `${ann.id}/resume/cv.pdf`;
      await addFile(ann, 'profile-media', resume);
      await t.as(ann, `INSERT INTO public.profile_details (profile_id, phone, github, resume_path, resume_name, college, study_year, skills, experience)
        VALUES ($1, '+919876543210', 'ann', $2, 'cv.pdf', 'IIT Madras', 3, '{SQL,React}', $3)`,
      [ann.id, resume, JSON.stringify([{ kind: 'INTERNSHIP', title: 'Developer', organization: 'Acme' }])]);
      const profile = async (user) => (await t.as(user, 'SELECT public.get_profile($1) AS p', [ann.id])).rows[0].p;

      const forBen = await profile(ben);
      assert.deepEqual([forBen.phone, forBen.resume, forBen.github, forBen.background, forBen.visibility], [null, null, 'ann', null, null]);
      const forAdmin = await profile(admin);
      assert.deepEqual([forAdmin.phone, forAdmin.background.college, forAdmin.background.skills, forAdmin.background.experience[0].organization],
        ['+919876543210', 'IIT Madras', ['SQL', 'React'], 'Acme']);
      assert.deepEqual((await profile(ann)).visibility, { phone: 'LEADERSHIP', links: 'EVERYONE', resume: 'LEADERSHIP', background: 'LEADERSHIP' });
      assert.deepEqual([await visibleFiles(ben, resume), await visibleFiles(admin, resume)], [0, 1]);

      await t.as(ann, "UPDATE public.profile_details SET resume_visibility = 'EVERYONE', links_visibility = 'ONLY_ME', background_visibility = 'EVERYONE' WHERE profile_id = $1", [ann.id]);
      const after = await profile(ben);
      assert.deepEqual([after.resume.name, after.github, after.background.study_year], ['cv.pdf', null, 3]);
      assert.equal(await visibleFiles(ben, resume), 1);
      await t.as(ann, "UPDATE public.profile_details SET background_visibility = 'ONLY_ME' WHERE profile_id = $1", [ann.id]);
      assert.equal((await profile(founder)).background, null);

      assert.equal((await t.as(ben, 'SELECT * FROM public.profile_details')).rows.length, 0);
      assert.equal((await t.as(ben, "UPDATE public.profile_details SET bio = 'x' RETURNING 1")).rows.length, 0);
      await assert.rejects(t.as(null, 'SELECT public.get_profile($1)', [ann.id]), DENIED);
      await assert.rejects(t.as(ben, "INSERT INTO public.profile_details (profile_id) VALUES ($1)", [cat.id]), DENIED);
      await assert.rejects(t.as(ben, "INSERT INTO storage.objects (bucket_id, name) VALUES ('profile-media', $1)", [`${ann.id}/resume/b.pdf`]), DENIED);
    });

    it('refuses profile values that could mislead or break another person’s page', async () => {
      for (const [column, value] of [
        ['resume_path', `${ann.id}/resume/cv.pdf`], ['github', 'javascript:alert(1)'], ['phone', '98765 43210'], ['phone', '+91 98765 43210'],
        ['study_year', 0], ['graduation_year', 20], ['experience', '{}'], ['experience', '["text"]'], ['projects', '[{"title": {"a": 1}}]'],
        ['skills', Array(61).fill('x')], ['skills', [null]]
      ]) {
        await assert.rejects(t.as(ben, `INSERT INTO public.profile_details (profile_id, ${column}) VALUES ($1, $2)`, [ben.id, value]), /check constraint/, `${column} ${value}`);
      }
    });

    it('keeps personal photos and videos out, and resumes to 10 MB documents', async () => {
      assert.equal((await t.query("SELECT to_regclass('public.profile_media') AS found")).rows[0].found, null);
      const { rows: [bucket] } = await t.query("SELECT * FROM storage.buckets WHERE id = 'profile-media'");
      assert.equal(bucket.public, false);
      assert.equal(Number(bucket.file_size_limit), 10 * 1024 * 1024);
      assert.ok(bucket.allowed_mime_types.every((type) => type.startsWith('application/')));
    });

    it('saves a project with several departments and its team, or not at all', async () => {
      const departments = [];
      for (const name of ['Robotics', 'Outreach', 'Finance']) {
        departments.push((await t.query('INSERT INTO public.departments (name) VALUES ($1) RETURNING id', [name])).rows[0].id);
      }
      const save = (user, id, name, departmentIds, memberIds = []) => t.as(user, 'SELECT public.save_project($1, $2, $3, $4) AS id',
        [id, { name, status: 'ACTIVE', priority: 'HIGH', start_date: '2026-12-23', due_date: null }, departmentIds, memberIds]).then((r) => r.rows[0].id);
      const projectsOf = async (user) => (await t.as(user, "SELECT name FROM public.projects WHERE name LIKE 'P%' ORDER BY name")).rows.map((r) => r.name);

      const one = await save(admin, null, 'P1', departments.slice(0, 2), [ann.id, ben.id, admin.id, ann.id]);
      const two = await save(admin, null, 'P2', [], [ann.id]);
      assert.deepEqual([await projectsOf(ann), await projectsOf(ben), await projectsOf(cat)], [['P1', 'P2'], ['P1', 'P2'], ['P1', 'P2']]);
      assert.deepEqual([await count('public.project_departments WHERE project_id = $1', [one]), await count('public.project_members WHERE project_id = $1', [one])], [2, 2]);
      assert.equal((await t.as(cat, 'SELECT 1 FROM public.project_members')).rows.length, 0);

      await save(founder, one, 'P1 renamed', departments.slice(1), [cat.id]);
      const { rows } = await t.as(ann, 'SELECT department_id FROM public.project_departments WHERE project_id = $1', [one]);
      assert.deepEqual(rows.map((r) => r.department_id).sort(), departments.slice(1).sort());
      assert.equal(await count('public.project_members WHERE project_id = $1', [one]), 3);
      assert.equal((await t.query('SELECT owner_id FROM public.projects WHERE id = $1', [one])).rows[0].owner_id, admin.id);

      await assert.rejects(save(ann, null, 'P3', [], [ann.id]), DENIED);
      await assert.rejects(save(ann, two, 'Taken over', []), DENIED);
      await assert.rejects(t.as(ann, 'INSERT INTO public.project_departments VALUES ($1, $2)', [two, departments[0]]), DENIED);
      await assert.rejects(save(admin, null, 'P4', [crypto.randomUUID()], [ann.id]), /foreign key/);
      await t.as(founder, 'UPDATE public.profiles SET is_active = false WHERE id = $1', [cat.id]);
      await assert.rejects(save(admin, null, 'P5', [], [cat.id]), /active account/);
      await t.as(founder, 'UPDATE public.profiles SET is_active = true WHERE id = $1', [cat.id]);
      assert.equal(await count("public.projects WHERE name IN ('P3', 'P4', 'P5')"), 0);
      await t.query('DELETE FROM public.departments WHERE id = ANY ($1)', [departments]);
      assert.equal(await count('public.projects WHERE id = $1', [one]), 1);
      await t.query('DELETE FROM public.projects WHERE id = ANY ($1)', [[one, two]]);
    });

    it('queues the file of a deleted message for the person who deleted it, and nobody else', async () => {
      const id = await createGroup(ann, [ben]);
      const name = `groups/${id}/f1/plan.pdf`;
      await addFile(ben, 'chat-attachments', name);
      const message = await send(ben, id, { fileUrl: linkTo('chat-attachments', name) });
      assert.deepEqual(await pending(ann), []);
      await t.as(ann, 'DELETE FROM public.messages WHERE id = $1', [message.id]);
      assert.deepEqual([await pending(ann), await pending(ben), await pending(founder)], [[name], [], []]);
      assert.equal((await t.as(outsider, 'DELETE FROM storage.objects WHERE name = $1 RETURNING 1', [name])).rows.length, 0);
      assert.equal((await t.as(ann, 'DELETE FROM storage.objects WHERE name = $1 RETURNING 1', [name])).rows.length, 1);
      assert.deepEqual(await pending(ann), []);
    });

    it('still lets the owner remove the files of a deleted group', async () => {
      const id = await createGroup(ann, [ben]);
      const name = `groups/${id}/f2/voice.webm`;
      await addFile(ben, 'chat-attachments', name);
      await send(ben, id, { fileUrl: linkTo('chat-attachments', name) });
      await t.as(ann, 'SELECT public.delete_chat_group($1)', [id]);
      assert.deepEqual(await pending(ann), [name]);
      assert.equal((await t.as(ann, 'DELETE FROM storage.objects WHERE name = $1 RETURNING 1', [name])).rows.length, 1);
    });

    it('never queues a file that someone else uploaded', async () => {
      await addFile(admin, 'chat-attachments', 'channels/leadership/f3/secret.pdf');
      const forged = await send(ben, null, { fileUrl: linkTo('chat-attachments', 'channels/leadership/f3/secret.pdf') });
      await t.as(ben, 'DELETE FROM public.messages WHERE id = $1', [forged.id]);
      assert.deepEqual(await pending(ben), []);
      assert.deepEqual([await visibleFiles(ben, 'channels/leadership/f3/secret.pdf'), await visibleFiles(admin, 'channels/leadership/f3/secret.pdf')], [0, 1]);
    });

    it('limits older uploads to the chat they were sent in', async () => {
      const [one, two] = [ann, ben].sort((a, b) => (a.id < b.id ? -1 : 1));
      const { rows: [conv] } = await t.query(`INSERT INTO public.direct_conversations (participant_one_id, participant_two_id) VALUES ($1, $2)
        ON CONFLICT (participant_one_id, participant_two_id) DO UPDATE SET updated_at = now() RETURNING id`, [one.id, two.id]);
      await addFile(ann, 'chat-attachments', 'uploads/1_private.png');
      await addFile(ann, 'chat-attachments', 'uploads/2_team.png');
      await t.as(ann, `INSERT INTO public.direct_messages (conversation_id, sender_id, recipient_id, content, file_url)
        VALUES ($1, $2, $3, 'first', NULL), ($1, $2, $3, 'pic', $4)`, [conv.id, ann.id, ben.id, linkTo('chat-attachments', 'uploads/1_private.png')]);
      await send(ann, null, { fileUrl: linkTo('chat-attachments', 'uploads/2_team.png') });
      assert.deepEqual([await visibleFiles(ben, 'uploads/1_private.png'), await visibleFiles(cat, 'uploads/1_private.png'), await visibleFiles(cat, 'uploads/2_team.png')], [1, 0, 1]);
      await t.as(ann, "DELETE FROM public.direct_messages WHERE content = 'pic'");
      assert.equal((await t.query('SELECT last_message_preview p FROM public.direct_conversations WHERE id = $1', [conv.id])).rows[0].p, 'first');
      assert.deepEqual(await pending(ann), ['uploads/1_private.png']);
      await t.query("DELETE FROM storage.objects WHERE name = 'uploads/1_private.png'");
    });

    it('shows the screenshot of a bug report only to the people who may read the report', async () => {
      const name = 'uploads/5/customer-list.png';
      const report = (reporter, file) => t.as(reporter,
        "INSERT INTO public.bug_reports (title, description, reported_by, screenshot_url) VALUES ('Broken', 'It broke', $1, $2) RETURNING id",
        [reporter.id, linkTo('chat-attachments', file)]);
      const seenBy = async (...people) => { const seen = []; for (const person of people) seen.push(await visibleFiles(person, name)); return seen; };
      await addFile(ann, 'chat-attachments', name);
      assert.deepEqual(await seenBy(ann, ben, admin, founder), [1, 0, 0, 0], 'before the report is sent');

      const { rows: [bug] } = await report(ann, name);
      assert.deepEqual(await seenBy(ann, admin, founder, advisor), [1, 1, 1, 1]);
      assert.deepEqual(await seenBy(ben, cat, outsider), [0, 0, 0]);
      await t.query('UPDATE public.bug_reports SET assigned_to = $2 WHERE id = $1', [bug.id, ben.id]);
      assert.deepEqual(await seenBy(ben, cat), [1, 0], 'the person who fixes it');

      // Naming somebody else's file in a record of one's own gives no access to it.
      await report(cat, name);
      const forged = await send(cat, null, { fileUrl: linkTo('chat-attachments', name) });
      assert.deepEqual(await seenBy(cat, outsider), [0, 0]);

      await t.as(cat, 'DELETE FROM public.messages WHERE id = $1', [forged.id]);
      await t.query("DELETE FROM public.bug_reports WHERE title = 'Broken'");
      await t.query('DELETE FROM storage.objects WHERE name = $1', [name]);
    });

    it('sends push messages of a device only to the person who used it last', async () => {
      const save = (user, device, endpoint) => t.as(user, `INSERT INTO public.push_subscriptions (user_id, device_id, subscription, endpoint, p256dh, auth)
        VALUES ($1, $2, '{}', $3, 'k', 'a') ON CONFLICT (user_id, device_id) DO UPDATE SET endpoint = EXCLUDED.endpoint`, [user.id, device, endpoint]);
      const owners = async (endpoint) => (await t.query('SELECT user_id FROM public.push_subscriptions WHERE endpoint = $1', [endpoint])).rows.map((row) => row.user_id);
      await save(ann, 'shared', 'https://push.test/shared');
      await save(ann, 'phone', 'https://push.test/ann-phone');
      // The session of Ann ended without signing out, and Ben signs in on the same computer.
      await save(ben, 'shared', 'https://push.test/shared');
      assert.deepEqual([await owners('https://push.test/shared'), await owners('https://push.test/ann-phone')], [[ben.id], [ann.id]]);
      await save(ann, 'shared', 'https://push.test/shared');
      assert.deepEqual(await owners('https://push.test/shared'), [ann.id], 'and back again');
      await t.query('DELETE FROM public.push_subscriptions');
    });

    it('queues replaced profile pictures, and old resumes', async () => {
      const avatar = `avatars/${cat.auth_user_id}/avatar_1.webp`;
      const cv = `${cat.id}/resume/old.pdf`;
      await addFile(cat, 'avatars', avatar);
      await addFile(cat, 'profile-media', cv);
      await t.as(cat, 'UPDATE public.profiles SET avatar_url = $2 WHERE id = $1', [cat.id, linkTo('avatars', avatar, 'public')]);
      await t.as(cat, "UPDATE public.profiles SET avatar_url = '' WHERE id = $1", [cat.id]);
      await t.as(cat, 'INSERT INTO public.profile_details (profile_id, resume_path) VALUES ($1, $2)', [cat.id, cv]);
      await t.as(cat, 'UPDATE public.profile_details SET resume_path = NULL WHERE profile_id = $1', [cat.id]);
      assert.deepEqual((await pending(cat)).sort(), [avatar, cv].sort());
      await t.query('DELETE FROM storage.objects WHERE name = ANY ($1)', [[avatar, cv]]);
    });

    it('deletes a poll together with its chat card', async () => {
      const { rows: [poll] } = await t.query("INSERT INTO public.polls (question, creator_id, channel) VALUES ('Lunch?', $1, 'general') RETURNING id", [ann.id]);
      const forged = await send(ben, null, { metadata: { poll_id: poll.id } });
      await t.as(ben, 'DELETE FROM public.messages WHERE id = $1', [forged.id]);
      assert.equal(await count('public.polls WHERE id = $1', [poll.id]), 1);
      const card = await send(ann, null, { metadata: { poll_id: poll.id } });
      await t.as(ann, 'DELETE FROM public.messages WHERE id = $1', [card.id]);
      assert.equal(await count('public.polls WHERE id = $1', [poll.id]), 0);
    });

    it('lets people upload chat files where they may chat, and pictures only into their own folder', async () => {
      const upload = (user, bucket, name) => t.as(user, 'INSERT INTO storage.objects (bucket_id, name) VALUES ($1, $2)', [bucket, name]);
      await upload(ann, 'chat-attachments', 'uploads/1/bug.png');
      await upload(ann, 'chat-attachments', 'channels/general/1/a.png');
      await upload(ann, 'avatars', `avatars/${ann.auth_user_id}/avatar_1.jpg`);
      for (const [bucket, name] of [['chat-attachments', 'channels/leadership/1/a.png'], ['chat-attachments', 'anything/a.png'],
        ['avatars', `avatars/${ben.auth_user_id}/avatar_1.jpg`], ['avatars', 'a.jpg']]) {
        await assert.rejects(upload(ann, bucket, name), DENIED, name);
      }
      await assert.rejects(upload(null, 'chat-attachments', 'uploads/1/b.png'), DENIED);
    });

    it('finds unused files and empty groups for the Founder without touching used or recent ones', async () => {
      await t.query("DELETE FROM storage.objects");
      await addFile(ann, 'chat-attachments', 'uploads/old_unused.png', 3);
      await addFile(ann, 'chat-attachments', 'uploads/new_unused.png');
      await addFile(ann, 'chat-attachments', 'uploads/old_used.png', 3);
      await send(ann, null, { fileUrl: linkTo('chat-attachments', 'uploads/old_used.png') });
      const { rows: [empty] } = await t.query("INSERT INTO public.chat_groups (name) VALUES ('Nobody here') RETURNING id");
      for (const user of [admin, ann]) await assert.rejects(t.as(user, 'SELECT * FROM public.check_unused_storage()'), DENIED);

      const check = async (queue) => (await t.as(founder, 'SELECT * FROM public.check_unused_storage($1)', [queue])).rows[0];
      assert.deepEqual({ ...(await check(false)), total_bytes: 100 }, { file_count: 1, total_bytes: 100, empty_groups: 1 });
      assert.equal(await count('public.chat_groups WHERE id = $1', [empty.id]), 1);
      assert.deepEqual(await pending(founder), []);
      await check(true);
      assert.deepEqual(await pending(founder), ['uploads/old_unused.png']);
      assert.equal(await count('public.chat_groups WHERE id = $1', [empty.id]), 0);
    });

    it('lets people read exactly the meetings they may attend', async () => {
      const add = async (visibility, invited = []) => {
        const { rows: [m] } = await t.query(`INSERT INTO public.meetings (title, start_time, end_time, meeting_link, created_by, visibility)
          VALUES ('M', now(), now() + interval '1 hour', 'https://x.test', $1, $2) RETURNING id`, [founder.id, visibility]);
        for (const person of invited) await t.query('INSERT INTO public.meeting_participants (meeting_id, profile_id) VALUES ($1, $2)', [m.id, person.id]);
        return m.id;
      };
      const [all, leaders, invited] = [await add('ALL'), await add('LEADERSHIP'), await add('INVITED', [ben, cat])];
      const sees = async (user) => {
        const ids = (await t.as(user, 'SELECT id FROM public.meetings')).rows.map((r) => r.id);
        return [all, leaders, invited].map((id) => ids.includes(id));
      };
      assert.deepEqual([await sees(ann), await sees(ben), await sees(advisor), await sees(admin)],
        [[true, false, false], [true, false, true], [true, true, false], [true, true, true]]);
      const guests = async (user) => (await t.as(user, 'SELECT 1 FROM public.meeting_participants WHERE meeting_id = $1', [invited])).rows.length;
      assert.deepEqual([await guests(ann), await guests(ben), await guests(founder)], [0, 1, 2]);
    });

    it('keeps attendance writes behind the API', async () => {
      const { rows: [meeting] } = await t.query(`INSERT INTO public.meetings (title, start_time, end_time, meeting_link, created_by)
        VALUES ('Sync', now(), now() + interval '1 hour', 'https://x.test', $1) RETURNING id`, [founder.id]);
      for (const user of [founder, admin, ann]) {
        await assert.rejects(t.as(user, "INSERT INTO public.meeting_attendance (meeting_id, user_id, status) VALUES ($1, $2, 'PRESENT')", [meeting.id, ann.id]), DENIED);
        await assert.rejects(t.as(user, 'SELECT public.close_expired_meeting_attendance_sessions()'), DENIED);
      }
      const photo = `${ann.auth_user_id}/${meeting.id}/s/p.jpg`;
      await addFile(ann, 'weekly-attendance-photos', photo);
      await t.query("INSERT INTO public.meeting_attendance (meeting_id, user_id, status, photo_path) VALUES ($1, $2, 'PRESENT', $3)", [meeting.id, ann.id, photo]);
      await t.as(founder, 'DELETE FROM public.meetings WHERE id = $1', [meeting.id]);
      assert.ok((await pending(founder)).includes(photo));
    });
  });
}
