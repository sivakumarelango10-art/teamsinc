/** Builds the demo workspace in a database of its own. docs/demo-workspace.md */
import fs from 'node:fs';

export const LIVE_REF = 'tuhkdblelsgjmcxiwyid';
const LIVE_HOST = 'team.sincommunity.in';
const FOLDER = new URL('../../supabase/', import.meta.url);
const INVALID = /^008_/; // replaced by 016

/** The people who can sign in. Their profiles are in supabase/demo/content.sql. */
export const ACCOUNTS = [
  { email: 'founder@example.com', setting: 'DEMO_FOUNDER_PASSWORD' },
  { email: 'daniel@example.com', setting: 'DEMO_MEMBER_PASSWORD' },
  { email: 'mira@example.com', setting: 'DEMO_SECOND_MEMBER_PASSWORD' }
];
export const REQUIRED = ['VITE_DEMO', 'APP_URL', 'VITE_SUPABASE_URL', 'DIRECT_URL', 'SUPABASE_SECRET_KEY', ...ACCOUNTS.map(({ setting }) => setting)];

/** Refuses everything that is not clearly the demo. The messages name settings, never their values. */
export function checkTarget(settings) {
  if (REQUIRED.some((name) => String(settings[name] ?? '').includes(LIVE_REF)) || String(settings.APP_URL).includes(`//${LIVE_HOST}`)) {
    throw new Error('These settings belong to the live workspace. The demo needs an address and a database of its own.');
  }
  const missing = REQUIRED.filter((name) => !settings[name]);
  if (missing.length) throw new Error(`Missing settings: ${missing.join(', ')}`);
  if (settings.VITE_DEMO !== '1') throw new Error('VITE_DEMO has to be 1. Without it, the target is not marked as a demo.');
  for (const name of ['APP_URL', 'VITE_SUPABASE_URL']) if (!URL.canParse(settings[name]) || new URL(settings[name]).protocol !== 'https:') throw new Error(`${name} has to be an address that starts with https://`);
  if (!URL.canParse(settings.DIRECT_URL)) throw new Error('DIRECT_URL is not a database address. Special characters in the password have to be encoded.');
  const ref = new URL(settings.VITE_SUPABASE_URL).hostname.split('.')[0];
  const { username, hostname } = new URL(settings.DIRECT_URL);
  if (![username.split('.')[1], hostname.split('.')[1]].includes(ref)) throw new Error('VITE_SUPABASE_URL and DIRECT_URL do not belong to the same project.');
  return { ref, appUrl: new URL(settings.APP_URL).origin, accounts: ACCOUNTS.map(({ email, setting }) => ({ email, password: settings[setting] })) };
}

const read = (path) => fs.readFileSync(new URL(path, FOLDER), 'utf8');
const MIGRATIONS = fs.readdirSync(new URL('migrations/', FOLDER)).filter((file) => file.endsWith('.sql') && !INVALID.test(file)).sort();
const ownTransaction = (sql) => /^BEGIN;/m.test(sql);

async function inTransaction(client, run) {
  await client.query('BEGIN');
  try {
    await run();
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

/** One by one, because the scheduler of the database misses what a very large transaction plans (see 056). */
async function applyMigrations(client, appUrl, log) {
  const { rows } = await client.query('SELECT version FROM supabase_migrations.schema_migrations', []);
  const done = new Set(rows.map(({ version }) => version));
  const applied = [];
  for (const file of MIGRATIONS.filter((name) => !done.has(name.slice(0, 3)))) {
    const sql = read(`migrations/${file}`);
    const finish = async () => {
      // 038 enters the address of the live site for the background work. It is replaced before the scheduler can see it.
      if (file.startsWith('038_')) await client.query('UPDATE private.background_runner SET url = $1', [`${appUrl}/api/v1/jobs/run`]);
      await client.query('INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ($1, $2)', [file.slice(0, 3), file.replace('.sql', '')]);
      const { rows: [{ known }] } = await client.query("SELECT to_regprocedure('private.remember_demo_base()') IS NOT NULL AS known", []);
      if (known) await client.query('SELECT private.remember_demo_base()');
    };
    try {
      if (ownTransaction(sql)) {
        await client.query(sql);
        await inTransaction(client, finish);
      } else {
        await inTransaction(client, async () => { await client.query(sql); await finish(); });
      }
    } catch (error) {
      throw new Error(`Migration ${file} failed: ${error.message}`, { cause: error });
    }
    applied.push(file);
    log(`applied ${file}`);
  }
  return applied;
}

const PREPARE = `
  CREATE SCHEMA IF NOT EXISTS private;
  CREATE TABLE IF NOT EXISTS private.demo (id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id), reset_at TIMESTAMPTZ);
  INSERT INTO private.demo DEFAULT VALUES ON CONFLICT DO NOTHING;
  CREATE SCHEMA IF NOT EXISTS supabase_migrations;
  CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (version TEXT PRIMARY KEY, statements TEXT[], name TEXT);
  -- The live project was created with these rights, and the migrations take away what nobody should have. Newer projects may start without them.
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;`;

// No migration creates these two; in the live project they were made by hand.
const BUCKETS = `
  INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES
    ('avatars', 'avatars', true, 5242880, '{image/jpeg,image/png,image/webp,image/gif}'), ('chat-attachments', 'chat-attachments', false, 52428800, NULL)
  ON CONFLICT (id) DO NOTHING`;

/**
 * Sets up the demo, or brings an existing one up to date. It can be repeated, also after an interruption.
 * `client` is one connection to the database, `saveAccount({ id, email, password })` creates or changes a sign-in; `id` is missing for a new one.
 */
export async function setUpDemo({ client, saveAccount, target: { appUrl, accounts }, log = () => {} }) {
  const { rows: [state] } = await client.query("SELECT to_regclass('private.demo') IS NOT NULL AS is_demo, EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public') AS has_tables", []);
  if (!state.is_demo && state.has_tables) throw new Error('This database already has tables and is not a demo. Nothing was changed.');

  await inTransaction(client, () => client.query(PREPARE));
  const { rows: [{ has_schema: hasSchema, has_reset: hasReset }] } = await client.query("SELECT to_regclass('public.profiles') IS NOT NULL AS has_schema, to_regprocedure('private.empty_demo()') IS NOT NULL AS has_reset", []);
  if (!hasSchema) await client.query(read('schema.sql'));
  // New migrations meet the tables as a fresh database has them, without the invented content.
  if (hasReset) await client.query('SELECT private.empty_demo()');
  const applied = await applyMigrations(client, appUrl, log);
  await client.query(BUCKETS);

  await inTransaction(client, async () => {
    await client.query(read('demo/reset.sql'));
    await client.query(read('demo/content.sql'));
    if (!hasReset) await client.query('SELECT private.remember_demo_base()');
    await client.query('UPDATE private.background_runner SET url = $1', [`${appUrl}/api/v1/jobs/run`]);
    await client.query('SELECT private.fill_demo()');
  });
  // The profiles come first: the database refuses sign-ins for addresses nobody registered.
  for (const { email, password } of accounts) {
    const { rows: [known] } = await client.query('SELECT id FROM auth.users WHERE email = $1', [email]);
    await saveAccount({ id: known?.id, email, password });
  }
  await client.query('INSERT INTO private.demo_accounts (id, email, password_hash) SELECT id, email, encrypted_password FROM auth.users WHERE email = ANY($1) ON CONFLICT (id) DO UPDATE SET password_hash = EXCLUDED.password_hash', [accounts.map(({ email }) => email)]);
  // 20:30 in UTC is two o'clock at night in India. The first reset runs now, so a problem shows here and not at night.
  await client.query('SELECT private.reset_demo()');
  await client.query("SELECT cron.schedule('teamsinc-demo-reset', '30 20 * * *', 'SELECT private.reset_demo()')");
  return { applied };
}
