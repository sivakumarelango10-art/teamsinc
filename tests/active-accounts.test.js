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
