import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDatabase } from './helpers/testDatabase.js';

const DENIED = /permission denied|row-level security|not a member|Only|do not have permission/i;

// Run everything twice: against this repository's migrations and against a copy of the live
// project's older policies, because the group rules have to hold on both.
for (const liveLike of [false, true]) {
  describe(`Group chat database rules (${liveLike ? 'live-like policies' : 'repository schema'})`, () => {
    let t, owner, admin, member, outsider, founder, newcomer;

    const createGroup = async (creator, members, name = 'Launch crew') =>
      (await t.as(creator, 'SELECT public.create_chat_group($1, $2, NULL, $3) AS id', [name, 'Planning', members.map((m) => m.id)])).rows[0].id;
    const send = (user, groupId, content = 'Hello') => t.as(user,
      `INSERT INTO public.messages (channel, group_id, sender_id, sender_name, sender_email, sender_role, content)
       VALUES ('group', $1, $2, 'x', 'x', 'MEMBER', $3) RETURNING *`, [groupId, user.id, content]);
    const roles = async (groupId) => Object.fromEntries((await t.query(
      'SELECT user_id, role FROM public.chat_group_members WHERE group_id = $1', [groupId])).rows.map((r) => [r.user_id, r.role]));
    const overview = async (user, groupId) =>
      (await t.as(user, 'SELECT * FROM public.get_my_chat_groups()')).rows.find((g) => g.id === groupId);

    before(async () => {
      t = await createTestDatabase({ liveLike });
      owner = await t.createUser('Olive Owner');
      admin = await t.createUser('Adam Admin');
      member = await t.createUser('Mia Member');
      outsider = await t.createUser('Otto Outsider');
      newcomer = await t.createUser('Nia Newcomer');
      founder = await t.createUser('Fay Founder', 'FOUNDER');
    });
    after(() => t.close());

    it('creates a group with the creator as its only owner', async () => {
      const id = await createGroup(owner, [admin, member, member]);
      assert.deepEqual(await roles(id), { [owner.id]: 'OWNER', [admin.id]: 'MEMBER', [member.id]: 'MEMBER' });
      const group = await overview(owner, id);
      assert.equal(group.my_role, 'OWNER');
      assert.equal(group.member_count, 3);
      assert.equal(group.description, 'Planning');
    });

    it('rejects invalid groups', async () => {
      await assert.rejects(createGroup(owner, [member], ' a '), /check constraint/);
      await assert.rejects(createGroup(owner, []), /at least one other participant/);
      await assert.rejects(createGroup(owner, [owner]), /at least one other participant/);
      await assert.rejects(createGroup(owner, [{ id: crypto.randomUUID() }]), /not active workspace users/);
      await assert.rejects(t.as(null, "SELECT public.create_chat_group('Anon', '', NULL, $1)", [[member.id]]), DENIED);
      await assert.rejects(t.as(owner, "SELECT public.create_chat_group('Bad image', '', 'javascript:alert(1)', $1)", [[member.id]]), /check constraint/);
    });

    // Asked for every message, the question took two seconds with 100 people.
    it('looks up the groups of a person once, not once for every message', async () => {
      const id = await createGroup(owner, [member]);
      for (const sql of ['SELECT * FROM public.messages WHERE group_id = $1', 'SELECT * FROM public.chat_group_members WHERE group_id = $1', 'SELECT * FROM public.chat_groups WHERE id = $1']) {
        const plan = (await t.as(member, `EXPLAIN (VERBOSE) ${sql}`, [id])).rows.map((row) => row['QUERY PLAN']).join('\n');
        assert.match(plan, /my_chat_group_ids/);
        assert.doesNotMatch(plan, /is_chat_group_member/);
      }
    });

    it('lets members exchange messages and hides them from everyone else, the Founder included', async () => {
      const id = await createGroup(owner, [member]);
      await send(owner, id, 'Kick-off at 10');
      const read = async (user) => (await t.as(user, 'SELECT content FROM public.messages WHERE group_id = $1', [id])).rows;
      assert.equal((await read(member))[0].content, 'Kick-off at 10');
      for (const user of [outsider, founder]) {
        assert.equal((await read(user)).length, 0);
        assert.equal((await t.as(user, 'SELECT * FROM public.chat_groups WHERE id = $1', [id])).rows.length, 0);
        assert.equal((await t.as(user, 'SELECT * FROM public.chat_group_members WHERE group_id = $1', [id])).rows.length, 0);
        await assert.rejects(send(user, id), DENIED);
      }
      await assert.rejects(t.as(null, 'SELECT * FROM public.chat_groups'), DENIED);
    });

    it('takes the sender identity from the session, not from the client', async () => {
      const id = await createGroup(owner, [member]);
      const { rows } = await t.as(member,
        `INSERT INTO public.messages (channel, group_id, sender_id, sender_name, sender_email, sender_role, content, created_at)
         VALUES ('group', $1, $2, 'Fay Founder', 'fay@example.test', 'FOUNDER', 'Trust me', '2001-01-01') RETURNING *`, [id, owner.id]);
      assert.equal(rows[0].sender_id, member.id);
      assert.equal(rows[0].sender_name, 'Mia Member');
      assert.equal(rows[0].sender_role, 'MEMBER');
      assert.ok(new Date(rows[0].created_at).getFullYear() > 2001);
    });

    it('blocks direct writes to groups and memberships', async () => {
      const id = await createGroup(owner, [member]);
      const attempts = [
        [outsider, "INSERT INTO public.chat_group_members (group_id, user_id, role) VALUES ($1, $2, 'MEMBER')", [id, outsider.id]],
        [member, "UPDATE public.chat_group_members SET role = 'OWNER' WHERE group_id = $1", [id]],
        [member, 'DELETE FROM public.chat_group_members WHERE group_id = $1', [id]],
        [member, "UPDATE public.chat_groups SET name = 'Hijacked' WHERE id = $1", [id]],
        [founder, 'DELETE FROM public.chat_groups WHERE id = $1', [id]],
        [outsider, 'SELECT private.insert_chat_group_members($1, $2, NULL)', [id, [outsider.id]]]
      ];
      for (const [user, sql, params] of attempts) await assert.rejects(t.as(user, sql, params), /permission denied/, sql);
    });

    it('allows only group admins to manage a group', async () => {
      const id = await createGroup(owner, [admin, member]);
      await t.as(owner, "SELECT public.set_chat_group_member_role($1, $2, 'ADMIN')", [id, admin.id]);

      for (const user of [member, outsider, founder]) {
        await assert.rejects(t.as(user, "SELECT public.update_chat_group($1, 'Renamed', '', NULL)", [id]), DENIED);
        await assert.rejects(t.as(user, 'SELECT public.add_chat_group_members($1, $2)', [id, [user.id, newcomer.id]]), DENIED);
        await assert.rejects(t.as(user, 'SELECT public.remove_chat_group_member($1, $2)', [id, admin.id]), DENIED);
        await assert.rejects(t.as(user, "SELECT public.set_chat_group_member_role($1, $2, 'OWNER')", [id, user.id]), DENIED);
      }
      // Admins manage members but cannot touch the owner or promote anyone.
      await t.as(admin, "SELECT public.update_chat_group($1, 'Renamed', 'New scope', 'https://example.test/a.png')", [id]);
      await assert.rejects(t.as(admin, 'SELECT public.remove_chat_group_member($1, $2)', [id, owner.id]), DENIED);
      await assert.rejects(t.as(admin, "SELECT public.set_chat_group_member_role($1, $2, 'ADMIN')", [id, member.id]), DENIED);
      assert.equal((await overview(member, id)).name, 'Renamed');
      assert.equal((await roles(id))[owner.id], 'OWNER');
    });

    it('adds and removes participants, revoking access immediately', async () => {
      const id = await createGroup(owner, [member]);
      await t.as(owner, 'SELECT public.add_chat_group_members($1, $2)', [id, [newcomer.id, member.id]]);
      assert.equal((await overview(newcomer, id)).unread_count, 0);
      await send(newcomer, id, 'Thanks!');
      await t.as(owner, 'SELECT public.remove_chat_group_member($1, $2)', [id, newcomer.id]);
      assert.equal(await overview(newcomer, id), undefined);
      await assert.rejects(send(newcomer, id), DENIED);
      assert.equal((await t.query('SELECT count(*)::int n FROM public.messages WHERE group_id = $1', [id])).rows[0].n, 1, 'messages are kept');
    });

    it('hands over ownership when the owner leaves and keeps the history', async () => {
      const id = await createGroup(owner, [member, admin]);
      await t.as(owner, "SELECT public.set_chat_group_member_role($1, $2, 'ADMIN')", [id, admin.id]);
      await send(owner, id);
      await t.as(owner, 'SELECT public.leave_chat_group($1)', [id]);
      assert.deepEqual(await roles(id), { [admin.id]: 'OWNER', [member.id]: 'MEMBER' });
      await assert.rejects(send(owner, id), DENIED);
      await assert.rejects(t.as(outsider, 'SELECT public.leave_chat_group($1)', [id]), DENIED);
      await t.as(admin, 'SELECT public.leave_chat_group($1)', [id]);
      assert.deepEqual(await roles(id), { [member.id]: 'OWNER' });
      assert.equal((await t.query('SELECT count(*)::int n FROM public.messages WHERE group_id = $1', [id])).rows[0].n, 1);
    });

    it('transfers ownership without ever having two owners', async () => {
      const id = await createGroup(owner, [member]);
      await t.as(owner, "SELECT public.set_chat_group_member_role($1, $2, 'OWNER')", [id, member.id]);
      assert.deepEqual(await roles(id), { [owner.id]: 'ADMIN', [member.id]: 'OWNER' });
    });

    it('tracks unread counts and the latest-message preview per person', async () => {
      const id = await createGroup(owner, [member]);
      await send(owner, id, 'First');
      const second = (await send(owner, id, 'Second')).rows[0];
      assert.equal((await overview(member, id)).unread_count, 2);
      assert.equal((await overview(owner, id)).unread_count, 0);
      assert.equal((await overview(member, id)).last_message_preview, 'Second');
      await t.as(member, 'SELECT public.mark_chat_group_read($1)', [id]);
      assert.equal((await overview(member, id)).unread_count, 0);
      await t.as(owner, 'DELETE FROM public.messages WHERE id = $1', [second.id]);
      assert.equal((await overview(member, id)).last_message_preview, 'First', 'a deleted message must not stay in the preview');
    });

    it('limits message deletion to the author and group admins', async () => {
      const id = await createGroup(owner, [member, founder]);
      const mine = (await send(owner, id)).rows[0].id;
      const remove = async (user, messageId) =>
        (await t.as(user, 'DELETE FROM public.messages WHERE id = $1 RETURNING id', [messageId])).rows.length;
      assert.equal(await remove(member, mine), 0);
      assert.equal(await remove(founder, mine), 0, 'the workspace Founder role gives no power inside a group');
      const theirs = (await send(member, id)).rows[0].id;
      assert.equal(await remove(owner, theirs), 1);
      assert.equal(await remove(owner, mine), 1);
    });

    it('keeps group polls inside the group', async () => {
      const id = await createGroup(owner, [member]);
      const poll = (await t.query("INSERT INTO public.polls (creator_id, group_id, question) VALUES ($1, $2, 'When?') RETURNING id", [owner.id, id])).rows[0].id;
      await t.query("INSERT INTO public.poll_options (poll_id, text) VALUES ($1, 'Now')", [poll]);
      // The server checks membership. Nobody gets around it by asking the database.
      for (const user of [member, outsider, founder]) {
        for (const table of ['polls', 'poll_options', 'poll_votes']) {
          await assert.rejects(t.as(user, `SELECT * FROM public.${table}`), /permission denied/);
        }
        await assert.rejects(t.as(user, 'DELETE FROM public.polls WHERE id = $1', [poll]), /permission denied/);
      }
    });

    it('publishes group tables to realtime and never exposes membership in delete events', async () => {
      const published = (await t.query("SELECT tablename FROM pg_publication_tables WHERE pubname = 'supabase_realtime'")).rows.map((r) => r.tablename);
      assert.ok(published.includes('chat_groups') && published.includes('chat_group_members'));
      const key = (await t.query(`SELECT a.attname FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
        WHERE i.indrelid = 'public.chat_group_members'::regclass AND i.indisprimary`)).rows.map((r) => r.attname);
      assert.deepEqual(key, ['id']);
    });

    it('leaves channels and one-to-one chat working', async () => {
      const post = (user, channel) => t.as(user,
        `INSERT INTO public.messages (channel, sender_id, sender_name, sender_email, content) VALUES ($1, $2, 'x', 'x', 'hi') RETURNING id`, [channel, user.id]);
      await post(member, 'general');
      await post(founder, 'leadership');
      await assert.rejects(post(member, 'leadership'), DENIED);
      await assert.rejects(post(member, 'group'), /check constraint|row-level security/);

      const [one, two] = [owner, member].sort((a, b) => (a.id < b.id ? -1 : 1));
      const conversation = (await t.as(owner, 'INSERT INTO public.direct_conversations (participant_one_id, participant_two_id) VALUES ($1, $2) RETURNING id', [one.id, two.id])).rows[0].id;
      const dm = (from, to, text) => t.as(from,
        'INSERT INTO public.direct_messages (conversation_id, sender_id, recipient_id, content) VALUES ($1, $2, $3, $4) RETURNING id', [conversation, from.id, to.id, text]);
      await dm(owner, member, 'Private');
      assert.equal((await t.as(member, 'SELECT last_message_preview p FROM public.direct_conversations')).rows[0].p, 'Private');
      assert.equal((await t.as(member, 'UPDATE public.direct_messages SET is_read = true, read_at = now() WHERE recipient_id = $1 RETURNING id', [member.id])).rows.length, 1);
      assert.equal((await t.as(outsider, 'SELECT * FROM public.direct_messages')).rows.length, 0);

      // Closed by migration 015.
      await assert.rejects(dm(outsider, member, 'Injected'), DENIED);
      await assert.rejects(t.as(member, "UPDATE public.direct_messages SET content = 'Forged'"), /permission denied/);
    });

    it('limits call history, profiles and stored files to the right people', async () => {
      const id = await createGroup(owner, [member]);
      const call = (user, room) => t.as(user,
        "INSERT INTO public.call_history (room_id, caller_name, caller_email) VALUES ($1, 'x', 'x')", [room]);
      await call(owner, `group_${id}`);
      await call(outsider, 'general');
      await assert.rejects(call(outsider, `group_${id}`), DENIED);
      await assert.rejects(call(outsider, 'group_not-a-uuid'), DENIED);
      const rooms = async (user) => (await t.as(user, 'SELECT room_id FROM public.call_history WHERE room_id = $1', [`group_${id}`])).rows.length;
      assert.equal(await rooms(member), 1);
      assert.equal(await rooms(outsider), 0);

      await assert.rejects(t.as(null, 'SELECT * FROM public.profiles'), /permission denied/);

      const upload = (user, name) => t.as(user, "INSERT INTO storage.objects (bucket_id, name) VALUES ('chat-attachments', $1)", [name]);
      await upload(owner, `groups/${id}/plan.pdf`);
      await assert.rejects(upload(outsider, `groups/${id}/evil.pdf`), DENIED);
      await assert.rejects(upload(null, 'uploads/anon.pdf'), DENIED);
      const files = async (user) => (await t.as(user, 'SELECT name FROM storage.objects')).rows.length;
      assert.equal(await files(member), 1);
      assert.equal(await files(outsider), 0);
      assert.equal(await files(null), 0);

      const [one, two] = [owner, member].sort((a, b) => (a.id < b.id ? -1 : 1));
      const conversation = (await t.query(`INSERT INTO public.direct_conversations (participant_one_id, participant_two_id) VALUES ($1, $2)
        ON CONFLICT (participant_one_id, participant_two_id) DO UPDATE SET updated_at = now() RETURNING id`, [one.id, two.id])).rows[0].id;
      await upload(owner, `direct/${conversation}/note.pdf`);
      await assert.rejects(upload(outsider, `direct/${conversation}/evil.pdf`), DENIED);
      assert.equal(await files(member), 2);
      assert.equal(await files(outsider), 0);
    });

    if (liveLike) {
      it('sends group and channel messages to the push webhook, which picks the recipients', async () => {
        await t.query('DELETE FROM supabase_functions.calls');
        const id = await createGroup(owner, [member]);
        await send(owner, id, 'Confidential');
        await t.as(member, `INSERT INTO public.messages (channel, sender_id, sender_name, sender_email, content) VALUES ('general', $1, 'x', 'x', 'hi')`, [member.id]);
        assert.equal((await t.query('SELECT * FROM supabase_functions.calls')).rows.length, 2, 'one call per message');
        const { def } = (await t.query("SELECT pg_get_triggerdef(oid) def FROM pg_trigger WHERE tgname = 'messages_push1'")).rows[0];
        assert.ok(def.includes('https://push.example.test') && def.includes("it''s"), 'webhook settings are preserved');
      });
    }
  });
}
