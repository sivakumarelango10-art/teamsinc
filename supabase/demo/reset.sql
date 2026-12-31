-- The nightly reset of the demo workspace. Never a migration, and never for the live database: it deletes everything.
-- scripts/demo/setup.js runs this file. docs/demo-workspace.md

DO $$
BEGIN
  -- The setup marks an empty database as a demo before it creates anything. No other database gets past this line.
  IF to_regclass('private.demo') IS NULL THEN RAISE EXCEPTION 'This database is not a demo.'; END IF;
END $$;

-- What the migrations put into the tables, such as departments and kinds of leave. It comes back with every reset.
CREATE TABLE IF NOT EXISTS private.demo_base (table_name TEXT PRIMARY KEY, contents JSONB NOT NULL);
-- The people who can sign in, with the hash of the password they start every day with.
CREATE TABLE IF NOT EXISTS private.demo_accounts (id UUID PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL);
REVOKE ALL ON private.demo, private.demo_base, private.demo_accounts FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION private.demo_tables()
RETURNS TABLE (name TEXT)
LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
AS $$
  SELECT format('%I.%I', schemaname, tablename) FROM pg_tables
  WHERE schemaname = 'public' OR (schemaname = 'private' AND tablename NOT IN ('background_runner', 'demo', 'demo_base', 'demo_accounts'));
$$;

/* Only while the tables hold nothing but the rows of the migrations. */
CREATE OR REPLACE FUNCTION private.remember_demo_base()
RETURNS VOID
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_table TEXT;
BEGIN
  TRUNCATE private.demo_base;
  FOR v_table IN SELECT name FROM private.demo_tables() LOOP
    EXECUTE format('INSERT INTO private.demo_base SELECT %L, jsonb_agg(to_jsonb(t)) FROM %s t HAVING count(*) > 0', v_table, v_table);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION private.empty_demo()
RETURNS VOID
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_base private.demo_base;
BEGIN
  EXECUTE (SELECT 'TRUNCATE ' || string_agg(name, ', ') || ' RESTART IDENTITY' FROM private.demo_tables());
  FOR v_base IN SELECT * FROM private.demo_base LOOP
    EXECUTE format('INSERT INTO %s SELECT * FROM jsonb_populate_recordset(NULL::%s, $1)', v_base.table_name, v_base.table_name) USING v_base.contents;
  END LOOP;
  -- SQL cannot delete files. The app of the Founder does it at the next sign-in, as for every deletion without a person.
  INSERT INTO private.storage_cleanup_queue (bucket_id, name) SELECT bucket_id, name FROM storage.objects;
END;
$$;

CREATE OR REPLACE FUNCTION private.reset_demo()
RETURNS VOID
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  SET LOCAL lock_timeout = '30s';
  -- Nobody can lock out the next visitor with a new password or a second factor.
  DELETE FROM auth.mfa_factors;
  DELETE FROM auth.sessions;
  UPDATE auth.users u SET email = a.email, encrypted_password = a.password_hash FROM private.demo_accounts a WHERE u.id = a.id;
  PERFORM private.empty_demo();
  PERFORM private.fill_demo();
  UPDATE private.demo SET reset_at = now();
END;
$$;

REVOKE ALL ON FUNCTION private.demo_tables(), private.remember_demo_base(), private.empty_demo(), private.reset_demo() FROM PUBLIC, anon, authenticated, service_role;
