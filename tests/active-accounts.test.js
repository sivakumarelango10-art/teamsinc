import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createTestDatabase } from './helpers/testDatabase.js';

for (const liveLike of [false, true]) {
  describe(`Accounts and access${liveLike ? ' (live project)' : ''}`, () => {
    let database, founder, member, former;
    const count = async (user, table) => (await database.as(user, `SELECT count(*)::int AS n FROM public.${table}`)).rows[0].n;

    before(async () => {
      database = await createTestDatabase({ liveLike });
      founder = await database.createUser('Fay Founder', 'FOUNDER');
      member = await database.createUser('Mo Member');
      former = await database.createUser('Former Member');
      await database.query(`INSERT INTO public.departments (name) VALUES ('Audit test')`);
      await database.query(`INSERT INTO public.messages (channel, sender_id, sender_name, sender_email, sender_role, content)
        SELECT 'general', id, full_name, email, role, 'Private plans' FROM public.profiles WHERE id = $1`, [former.id]);
      await database.query(`INSERT INTO public.tickets (source, external_reference_id, type, title, description, reporter_name, reporter_email)
        VALUES ('TEST', 'a1', 'BUG', 'Title', 'Text', 'Customer', 'customer@example.test')`);
      await database.as(founder, 'UPDATE public.profiles SET is_active = false WHERE id = $1', [former.id]);
    });
    after(() => database.close());

    it('shows a deactivated account nothing but its own profile, although its session is still valid', async () => {
      assert.equal(await count(member, 'messages'), 1);
      for (const table of ['messages', 'tickets', 'departments', 'department_members', 'tasks', 'bug_reports', 'daily_plans', 'meetings']) {
        assert.equal(await count(former, table), 0, table);
      }
      const { rows } = await database.as(former, 'SELECT id, is_active FROM public.profiles');
      assert.deepEqual(rows, [{ id: former.id, is_active: false }]);
    });

    it('ends the sessions of somebody who is deactivated or removed, and of nobody else', async () => {
      const [gone, off] = [await database.createUser('Gone Member'), await database.createUser('Off Member')];
      for (const person of [gone, off, member]) await database.query('INSERT INTO auth.sessions (user_id) VALUES ($1), ($1)', [person.auth_user_id]);
      const sessions = async (person) => (await database.query('SELECT count(*)::int AS n FROM auth.sessions WHERE user_id = $1', [person.auth_user_id])).rows[0].n;
      await database.as(founder, "UPDATE public.profiles SET full_name = 'Off Member Two' WHERE id = $1", [off.id]);
      assert.equal(await sessions(off), 2);
      await database.as(founder, 'UPDATE public.profiles SET is_active = false WHERE id = $1', [off.id]);
      await database.query('DELETE FROM public.profiles WHERE id = $1', [gone.id]);
      assert.deepEqual([await sessions(off), await sessions(gone), await sessions(member)], [0, 0, 2]);
      await database.query('DELETE FROM public.profiles WHERE id = $1', [off.id]);
    });

    it('lets signed-in people see pictures, and keeps visitors from listing them', async () => {
      await database.query("INSERT INTO storage.objects (bucket_id, name) VALUES ('avatars', 'avatars/x/photo.png')");
      const list = async (user) => (await database.as(user, "SELECT 1 FROM storage.objects WHERE bucket_id = 'avatars'")).rows.length;
      assert.deepEqual([await list(member), await list(null), await list(former)], [1, 0, 0]);
    });

    it('lets a deactivated account change nothing', async () => {
      await assert.rejects(database.as(former, `INSERT INTO public.messages (channel, sender_id, sender_name, sender_email, sender_role, content)
        VALUES ('general', '${former.id}', 'x', '${former.email}', 'MEMBER', 'still here')`), /row-level security|active TeamSync profile/);
      assert.equal((await database.as(former, 'DELETE FROM public.messages')).affectedRows, 0);
      assert.equal((await database.as(former, `UPDATE public.profiles SET full_name = 'Changed' WHERE id = '${former.id}'`)).affectedRows, 0);
    });

    it('keeps active people working as before', async () => {
      assert.equal(await count(member, 'profiles'), 3);
      assert.ok(await count(member, 'departments') > 0);
      assert.equal(await count(founder, 'tickets'), 1);
      await database.as(member, `INSERT INTO public.messages (channel, sender_id, sender_name, sender_email, sender_role, content)
        VALUES ('general', '${member.id}', 'Mo Member', '${member.email}', 'MEMBER', 'hello')`);
      await assert.rejects(database.as(member, `INSERT INTO public.tasks (title, priority, status, assigned_to, assigned_by)
        VALUES ('No', 'LOW', 'TODO', '${member.id}', '${member.id}')`), /row-level security/);
    });

    it('gives visitors no table, and nobody in a browser may empty one', async () => {
      const { rows } = await database.query(`SELECT table_name, privilege_type FROM information_schema.role_table_grants
        WHERE table_schema = 'public' AND (grantee = 'anon' OR (grantee = 'authenticated' AND privilege_type IN ('TRUNCATE', 'TRIGGER', 'REFERENCES')))`);
      assert.deepEqual(rows, []);
      await assert.rejects(database.as(null, 'SELECT * FROM public.departments'), /permission denied/);
    });

    it('protects every table that browser clients can reach', async () => {
      const { rows } = await database.query(`
        SELECT c.relname FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
          AND (NOT c.relrowsecurity OR (EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid)
            AND NOT EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid AND NOT p.polpermissive AND p.polname LIKE 'Active accounts%')))`);
      assert.deepEqual(rows, []);
    });

    it('works out who is asking once per query', async () => {
      const { rows } = await database.query(`SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public'
        AND (COALESCE(qual, '') || ' ' || COALESCE(with_check, '')) ~ '(?<!SELECT )(?<![\\w.])(auth\\.uid|auth\\.jwt|current_profile_id|current_user_role|is_founder|is_admin_or_founder|is_founding_advisor|is_leadership)\\(\\)'`);
      assert.deepEqual(rows, []);
    });
  });
}
