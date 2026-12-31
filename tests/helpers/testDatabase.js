/**
 * In-memory PostgreSQL (PGlite) loaded with the real schema and migrations.
 *
 * Database tests run here and never against the project in .env: they exercise the actual
 * constraints, triggers and RLS policies without being able to touch production data.
 */
import { after } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp';
import { setTestDatabasePool } from '../../server/db.js';

const SUPABASE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../supabase');

// The parts of a Supabase project that migrations depend on.
const SUPABASE_STUB = `
  CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
  CREATE SCHEMA auth; GRANT USAGE ON SCHEMA auth TO anon, authenticated;
  CREATE TABLE auth.users (id UUID PRIMARY KEY, email TEXT, email_confirmed_at TIMESTAMPTZ DEFAULT now(),
    encrypted_password TEXT, raw_user_meta_data JSONB DEFAULT '{}');
  CREATE TABLE auth.sessions (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE);
  CREATE FUNCTION auth.jwt() RETURNS JSONB LANGUAGE sql STABLE AS
    $$ SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  CREATE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$ SELECT NULLIF(auth.jwt()->>'sub', '')::uuid $$;
  CREATE SCHEMA storage; GRANT USAGE ON SCHEMA storage TO anon, authenticated;
  CREATE TABLE storage.buckets (id TEXT PRIMARY KEY, name TEXT, public BOOLEAN DEFAULT false,
    file_size_limit BIGINT, allowed_mime_types TEXT[]);
  CREATE TABLE storage.objects (id UUID PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id TEXT, name TEXT,
    owner UUID, owner_id TEXT, metadata JSONB, created_at TIMESTAMPTZ DEFAULT now());
  CREATE FUNCTION storage.foldername(name TEXT) RETURNS TEXT[] LANGUAGE sql IMMUTABLE AS
    $$ SELECT (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
  GRANT ALL ON storage.objects, storage.buckets TO anon, authenticated;
  CREATE SCHEMA supabase_functions;
  CREATE TABLE supabase_functions.calls (message_id UUID);
  CREATE FUNCTION supabase_functions.http_request() RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER AS
    $$ BEGIN INSERT INTO supabase_functions.calls VALUES (NEW.id); RETURN NEW; END $$;
  CREATE PUBLICATION supabase_realtime;
  CREATE SCHEMA realtime; GRANT USAGE ON SCHEMA realtime TO authenticated;
  CREATE TABLE realtime.messages (id UUID DEFAULT gen_random_uuid(), topic TEXT, extension TEXT);
  CREATE FUNCTION realtime.topic() RETURNS TEXT LANGUAGE sql STABLE AS $$ SELECT NULLIF(current_setting('realtime.topic', true), '') $$;
  ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY;
  GRANT SELECT, INSERT ON realtime.messages TO anon, authenticated;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
  GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
`;

// How the live project differs from this repository: 007 and 008 were never applied, and
// it still carries older permissive policies plus the push webhook on public.messages.
const LIVE_DIFFERENCES = `
  CREATE TRIGGER messages_push1 AFTER INSERT ON public.messages FOR EACH ROW
    EXECUTE FUNCTION supabase_functions.http_request('https://push.example.test', 'POST', '{"X-Secret":"it''s"}', '{}', '5000');
  CREATE POLICY "Founder can delete any message" ON public.messages FOR DELETE TO authenticated USING (public.is_founder());
  CREATE POLICY "Anyone authenticated can view call history" ON public.call_history FOR SELECT TO authenticated USING (true);
  CREATE POLICY "Anyone authenticated can insert call history" ON public.call_history FOR INSERT TO authenticated WITH CHECK (true);
  CREATE POLICY "Anyone authenticated can update call history" ON public.call_history FOR UPDATE TO authenticated USING (true);
  CREATE POLICY "Public can check email registration" ON public.profiles FOR SELECT TO anon USING (true);
  CREATE POLICY "Public can view chat-attachments" ON storage.objects FOR SELECT TO public USING (bucket_id = 'chat-attachments');
  CREATE POLICY "Authenticated can upload chat-attachments" ON storage.objects FOR INSERT TO public WITH CHECK (bucket_id = 'chat-attachments');
  CREATE POLICY "Authenticated users upload chat attachments" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'chat-attachments');
  CREATE POLICY "Authenticated users can upload avatars" ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id IN ('avatars', 'chat-attachments'));
`;

const readSql = (file) => fs.readFileSync(path.join(SUPABASE_DIR, file), 'utf8');

const listMigrations = () => fs.readdirSync(path.join(SUPABASE_DIR, 'migrations')).filter((f) => f.endsWith('.sql')).sort();

/**
 * @param {object} [options]
 * @param {boolean} [options.liveLike] Reproduce the live project (no 007, older open policies, push webhook).
 * @param {boolean} [options.empty] Only what a new Supabase project has, for the setup of the demo.
 */
export async function createTestDatabase({ liveLike = false, empty = false } = {}) {
  const db = await PGlite.create({ extensions: { pgcrypto, uuid_ossp } });
  await db.exec(SUPABASE_STUB);
  if (!empty) await db.exec(readSql('schema.sql'));

  for (const file of empty ? [] : listMigrations()) {
    if (file.startsWith('008_')) continue; // Invalid SQL; superseded by 016.
    if (liveLike && file.startsWith('007_')) continue;
    if (liveLike && file.startsWith('014_')) await db.exec(LIVE_DIFFERENCES);
    try {
      await db.exec(readSql(`migrations/${file}`));
    } catch (error) {
      throw new Error(`Migration ${file} failed: ${error.message}`, { cause: error });
    }
  }

  /** Adds an auth user plus linked profile and returns the profile. */
  async function createUser(name, role = 'MEMBER') {
    const authId = crypto.randomUUID();
    const email = `${name.toLowerCase().replace(/\W+/g, '.')}@example.test`;
    const { rows } = await db.query(
      'INSERT INTO public.profiles (full_name, email, role) VALUES ($1, $2, $3) RETURNING *', [name, email, role]
    );
    await db.query('INSERT INTO auth.users (id, email) VALUES ($1, $2)', [authId, email]);
    return { ...rows[0], auth_user_id: authId };
  }

  /** Runs one statement as a signed-in user (or as an anonymous visitor when user is null). */
  async function as(user, sql, params = []) {
    return db.transaction(async (tx) => {
      const claims = user ? { sub: user.auth_user_id, email: user.email, role: 'authenticated' } : { role: 'anon' };
      await tx.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
      await tx.exec(`SET LOCAL ROLE ${user ? 'authenticated' : 'anon'}`);
      return tx.query(sql, params);
    });
  }

  return { db, as, createUser, query: (sql, params) => db.query(sql, params), close: () => db.close() };
}

/** pg.Pool-compatible adapter so server routes can run against the in-memory database. */
function poolFor({ db }) {
  const run = async (sql, params) => {
    const result = await db.query(sql, params);
    return { rows: result.rows, rowCount: result.affectedRows || result.rows.length };
  };
  // There is one connection, so checked-out clients take turns to keep their transactions apart.
  let lastClient = Promise.resolve();
  const connect = async () => {
    const previous = lastClient;
    let release;
    lastClient = new Promise((resolve) => { release = resolve; });
    await previous;
    return { query: run, release };
  };
  return { query: run, connect, end: async () => {} };
}

let database;
// An open database keeps the test process running for another ten seconds.
after(() => database?.close());

/**
 * Points server/db.js at a fresh in-memory database with synthetic people, for suites that use
 * `query`, `pool` or the Express app. Call it first in before().
 */
export async function useTestDatabase() {
  database = await createTestDatabase();
  for (const [name, role] of [['Test Founder', 'FOUNDER'], ['Test Admin', 'ADMIN'], ['Member One', 'MEMBER'], ['Member Two', 'MEMBER'], ['Member Three', 'MEMBER']]) {
    await database.createUser(name, role);
  }
  setTestDatabasePool(poolFor(database));
  return database;
}
