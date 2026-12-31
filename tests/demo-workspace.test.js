import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ACCOUNTS, checkTarget, LIVE_REF, setUpDemo } from '../scripts/demo/workspace.js';
import { createTestDatabase } from './helpers/testDatabase.js';

const SETTINGS = {
  VITE_DEMO: '1', APP_URL: 'https://demo.example.test', VITE_SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co',
  DIRECT_URL: 'postgresql://postgres.abcdefghijklmnopqrst:secret@pooler.example.test:5432/postgres', SUPABASE_SECRET_KEY: 'sb_secret_test',
  ...Object.fromEntries(ACCOUNTS.map(({ setting }) => [setting, 'a-long-enough-password']))
};

describe('Target of the demo setup', () => {
  it('accepts a complete demo', () => assert.equal(checkTarget(SETTINGS).ref, 'abcdefghijklmnopqrst'));

  it('never touches the live database, whichever setting names it', () => {
    for (const change of [
      { VITE_SUPABASE_URL: `https://${LIVE_REF}.supabase.co` },
      { DIRECT_URL: `postgresql://postgres.${LIVE_REF}:secret@pooler.example.test:5432/postgres` },
      { DIRECT_URL: `postgresql://postgres:secret@db.${LIVE_REF}.supabase.co:5432/postgres` },
      { APP_URL: 'https://team.sincommunity.in' }, { APP_URL: 'https://team.sincommunity.in/' }
    ]) assert.throws(() => checkTarget({ ...SETTINGS, ...change }), /live/, JSON.stringify(Object.keys(change)));
  });

  it('refuses what is not marked as a demo, incomplete, or two different projects, without showing a value', () => {
    assert.throws(() => checkTarget({ ...SETTINGS, VITE_DEMO: '' }), /VITE_DEMO/);
    for (const name of Object.keys(SETTINGS)) assert.throws(() => checkTarget({ ...SETTINGS, [name]: '' }), new RegExp(name), name);
    assert.throws(() => checkTarget({ ...SETTINGS, DIRECT_URL: 'postgresql://postgres.zzzzzzzzzzzzzzzzzzzz:secret@pooler.example.test:5432/postgres' }), (err) => /same project/.test(err.message) && !/secret/.test(err.message));
  });
});

/** What the setup needs from a Supabase project beyond the parts the tests of the app use. */
const HOSTED_PARTS = `
  CREATE TABLE auth.mfa_factors (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE);
  CREATE SCHEMA cron;
  CREATE TABLE cron.job (jobname TEXT PRIMARY KEY, schedule TEXT, command TEXT);
  CREATE FUNCTION cron.schedule(job TEXT, at TEXT, what TEXT) RETURNS BIGINT LANGUAGE sql AS
    $$ INSERT INTO cron.job VALUES (job, at, what) ON CONFLICT (jobname) DO UPDATE SET schedule = at, command = what; SELECT 1::bigint $$;
`;

describe('Demo workspace', () => {
  let t;
  let calls;
  const one = async (sql, params) => (await t.query(sql, params)).rows[0];
  const count = async (sql, params) => Number((await one(`SELECT count(*) FROM ${sql}`, params)).count);
  const person = (email) => one('SELECT * FROM public.profiles WHERE email = $1', [email]);
  const [founder, first, second] = ACCOUNTS.map(({ email }) => email);

  /** The number of rows of every table and the texts people read. */
  const picture = async () => {
    const { rows: tables } = await t.query("SELECT schemaname || '.' || tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY 1");
    const counts = {};
    for (const { name } of tables) counts[name] = await count(name);
    const { rows: texts } = await t.query('SELECT title AS text FROM public.tasks UNION ALL SELECT content FROM public.messages UNION ALL SELECT content FROM public.direct_messages UNION ALL SELECT name FROM public.departments ORDER BY 1');
    return { counts, texts };
  };

  before(async () => {
    t = await createTestDatabase({ empty: true });
    await t.db.exec(HOSTED_PARTS);
    calls = [];
    const client = { query: async (sql, params) => (params ? t.db.query(sql, params) : (await t.db.exec(sql)).at(-1) ?? { rows: [] }) };
    const saveAccount = async ({ id, email, password }) => {
      calls.push(email);
      if (id) await t.query('UPDATE auth.users SET encrypted_password = $2 WHERE id = $1', [id, `hash of ${password}`]);
      else {
        // Like the admin tools of Supabase, which confirm the address only after the account was saved.
        await t.query('INSERT INTO auth.users (id, email, encrypted_password, email_confirmed_at) VALUES (gen_random_uuid(), $1, $2, NULL)', [email, `hash of ${password}`]);
        await t.query('UPDATE auth.users SET email_confirmed_at = now() WHERE email = $1', [email]);
      }
    };
    await setUpDemo({ client, saveAccount, target: checkTarget(SETTINGS) });
    t.client = client;
    t.saveAccount = saveAccount;
  });
  after(() => t?.close());

  it('has every migration, recorded, without the invalid one', async () => {
    const { rows } = await t.query('SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY name');
    assert.equal(rows.some(({ name }) => name.startsWith('008_')), false);
    assert.equal(rows.at(0).name.startsWith('001_') && rows.length >= 57, true);
  });

  it('sends its background work to itself and never to the live site', async () => {
    assert.equal((await one('SELECT url FROM private.background_runner')).url, 'https://demo.example.test/api/v1/jobs/run');
  });

  it('has the storage buckets that no migration creates', async () => {
    const { rows } = await t.query("SELECT id, public FROM storage.buckets WHERE id IN ('avatars', 'chat-attachments') ORDER BY id");
    assert.deepEqual(rows, [{ id: 'avatars', public: true }, { id: 'chat-attachments', public: false }]);
  });

  it('has three accounts with the right roles, linked to their profiles', async () => {
    assert.deepEqual(calls, [founder, first, second]);
    const { rows } = await t.query('SELECT p.role FROM public.profiles p JOIN auth.users u ON u.id = p.auth_user_id AND u.email = p.email ORDER BY p.role');
    assert.deepEqual(rows.map(({ role }) => role), ['FOUNDER', 'MEMBER', 'MEMBER']);
  });

  it('uses only addresses that belong to nobody', async () => {
    assert.equal(await count("public.profiles WHERE email NOT LIKE '%@example.com'"), 0);
    assert.equal(await count("public.client_contacts WHERE email NOT LIKE '%@example.com'"), 0);
  });

  it('shows something in every area', async () => {
    assert.ok(await count('public.profiles') >= 10);
    const { rows } = await t.query('SELECT DISTINCT status FROM public.tasks');
    assert.equal(rows.length, 7);
    for (const table of ['projects', 'project_milestones', 'project_posts', 'chat_groups', 'messages', 'direct_messages', 'polls', 'meetings', 'meeting_items', 'leaves', 'requests', 'goals', 'key_results', 'kb_articles',
      'expenses', 'clients', 'client_deals', 'kudos', 'person_skills', 'incidents', 'bug_reports', 'time_entries', 'timesheets', 'daily_assignments', 'surveys', 'suggestions', 'notes']) assert.ok(await count(`public.${table}`) > 0, table);
    assert.equal(await count("public.content_reports WHERE status = 'OPEN'"), 1);
    assert.equal(await count("public.meeting_attendance_sessions WHERE status = 'CLOSED'"), 1);
  });

  it('is never outdated: work of today and later, and nothing from the future in the chats', async () => {
    assert.ok(await count("public.meetings WHERE start_time > now() - interval '1 day' AND status = 'SCHEDULED'") >= 3);
    assert.ok(await count("public.tasks WHERE deadline > CURRENT_DATE AND status = 'IN_PROGRESS'") > 0);
    for (const table of ['messages', 'direct_messages', 'collaboration_notifications', 'project_posts', 'kudos']) assert.equal(await count(`public.${table} WHERE created_at > now()`), 0, table);
  });

  it('keeps to the rights of each role', async () => {
    const [boss, member, other] = await Promise.all([person(founder), person(first), person(second)]);
    const seen = async (who, sql) => (await t.as(who, sql)).rows.length;
    assert.ok(await seen(boss, 'SELECT 1 FROM public.tasks') >= await seen(member, 'SELECT 1 FROM public.tasks'));
    for (const who of [boss, member, other]) {
      assert.ok(await seen(who, 'SELECT 1 FROM public.direct_messages') > 0, who.email);
      assert.ok(await seen(who, "SELECT 1 FROM public.messages WHERE channel = 'general'") > 0, who.email);
      assert.ok(await seen(who, 'SELECT 1 FROM public.chat_groups') > 0, who.email);
      assert.ok(await seen(who, "SELECT 1 FROM public.tasks WHERE status <> 'COMPLETED'") > 0, who.email);
    }
    assert.equal(await seen(member, "SELECT 1 FROM public.messages WHERE channel = 'leadership'"), 0);
    assert.equal(await seen(member, 'SELECT 1 FROM public.content_reports'), 0);
  });

  it('is planned every night, in a step of its own', async () => {
    assert.deepEqual((await t.query("SELECT schedule, command FROM cron.job WHERE jobname = 'teamsinc-demo-reset'")).rows, [{ schedule: '30 20 * * *', command: 'SELECT private.reset_demo()' }]);
  });

  it('undoes whatever a visitor did, twice in a row with the same result', async () => {
    const original = await picture();
    const boss = await person(founder);
    await t.as(boss, 'UPDATE public.profiles SET is_active = false WHERE email = $1', [first]);
    await t.db.exec(`
      UPDATE auth.users SET encrypted_password = 'changed by a visitor', email = 'else@example.com' WHERE email = '${founder}';
      INSERT INTO auth.mfa_factors (user_id) VALUES ('${boss.auth_user_id}');
      INSERT INTO auth.sessions (user_id) VALUES ('${boss.auth_user_id}');
      DELETE FROM public.departments WHERE name = 'Content';
      DELETE FROM public.projects;
      UPDATE public.workspace_settings SET timezone = 'America/New_York';
      INSERT INTO public.messages (sender_id, sender_name, sender_email, content, channel) VALUES ('${boss.id}', 'x', 'x', 'Left by a visitor', 'general');
      INSERT INTO public.departments (name) VALUES ('Left by a visitor');
      INSERT INTO storage.objects (bucket_id, name, owner_id) VALUES ('chat-attachments', 'visitor.png', '${boss.auth_user_id}');
    `);
    for (const round of [1, 2]) {
      await t.query('SELECT private.reset_demo()');
      assert.deepEqual(await picture(), original, `round ${round}`);
    }
    const again = await person(founder);
    assert.deepEqual([again.id, again.auth_user_id, again.is_active], [boss.id, boss.auth_user_id, true]);
    assert.equal((await person(first)).is_active, true);
    assert.equal((await one('SELECT encrypted_password FROM auth.users WHERE email = $1', [founder])).encrypted_password, 'hash of a-long-enough-password');
    assert.deepEqual([await count('auth.mfa_factors'), await count('auth.sessions'), await count('auth.users')], [0, 0, 3]);
    assert.notEqual((await one('SELECT timezone FROM public.workspace_settings')).timezone, 'America/New_York');
    // The app of the Founder removes the files of the queue, because SQL cannot.
    assert.deepEqual((await t.query('SELECT bucket_id, name, requested_by FROM private.storage_cleanup_queue')).rows, [{ bucket_id: 'chat-attachments', name: 'visitor.png', requested_by: null }]);
  });

  it('cannot be reset by somebody who is signed in, and hides the password hashes', async () => {
    const boss = await person(founder);
    for (const sql of ['SELECT private.reset_demo()', 'SELECT private.empty_demo()', 'SELECT private.fill_demo()', 'SELECT * FROM private.demo_accounts', 'SELECT * FROM private.demo_base']) {
      await assert.rejects(t.as(boss, sql), /permission denied/, sql);
      await assert.rejects(t.as(null, sql), /permission denied/, sql);
    }
  });

  it('can be filled on every kind of day: weekends, the turn of a year, a leap day', async () => {
    const original = await picture();
    const content = readFileSync(new URL('../supabase/demo/content.sql', import.meta.url), 'utf8');
    await t.db.exec("CREATE FUNCTION private.test_now() RETURNS TIMESTAMPTZ LANGUAGE sql STABLE AS $$ SELECT current_setting('test.now')::timestamptz $$");
    await t.db.exec(content.replaceAll('now()', 'private.test_now()'));
    try {
      for (const day of ['2027-01-02', '2027-01-03', '2027-12-31', '2028-01-01', '2028-02-29', '2028-03-01', '2029-04-30']) {
        await t.query("SELECT set_config('test.now', $1, false)", [`${day} 20:30+00`]);
        await t.query('SELECT private.reset_demo()');
        assert.deepEqual((await picture()).texts, original.texts, day);
        assert.equal(await count("public.daily_plans WHERE extract(isodow FROM plan_date) > 5 OR plan_date < current_setting('test.now')::date"), 0, day);
        assert.equal(await count("public.messages WHERE created_at > current_setting('test.now')::timestamptz"), 0, day);
      }
    } finally {
      await t.db.exec(content);
      await t.query('SELECT private.reset_demo()');
    }
  });

  it('can be set up again, which only applies what is missing', async () => {
    const { rows: [latest] } = await t.query('SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY name DESC LIMIT 1');
    const original = await picture();
    const result = await setUpDemo({ client: t.client, saveAccount: t.saveAccount, target: checkTarget(SETTINGS) });
    assert.deepEqual(result.applied, []);
    assert.deepEqual(await picture(), original);
    assert.equal((await one('SELECT count(*)::int AS n FROM supabase_migrations.schema_migrations WHERE version = $1', [latest.version])).n, 1);
  });
});

describe('A database that is not the demo', () => {
  it('is refused before anything changes', async () => {
    const t = await createTestDatabase();
    try {
      await t.createUser('Real Person', 'FOUNDER');
      const client = { query: async (sql, params) => (params ? t.db.query(sql, params) : (await t.db.exec(sql)).at(-1) ?? { rows: [] }) };
      const saveAccount = () => assert.fail('No account may be created.');
      await assert.rejects(setUpDemo({ client, saveAccount, target: checkTarget(SETTINGS) }), /not a demo/);
      assert.equal((await t.query('SELECT count(*)::int AS n FROM public.profiles')).rows[0].n, 1);
      assert.equal((await t.query("SELECT to_regclass('private.demo') AS found")).rows[0].found, null);
    } finally {
      await t.close();
    }
  });
});
