import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { createTestDatabase } from './helpers/testDatabase.js';

const schema = fs.readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');

test('the base schema only builds an empty database, and changes nothing in one that is in use', async () => {
  const { db, createUser, query, close } = await createTestDatabase();
  try {
    await createUser('Maya');
    const look = async () => (await query(`SELECT (SELECT count(*)::int FROM public.profiles) AS people, (SELECT count(*)::int FROM public.departments) AS departments,
      (SELECT md5(string_agg(pg_get_functiondef(p.oid), '' ORDER BY p.oid)) FROM pg_proc p WHERE pronamespace = 'public'::regnamespace AND prokind = 'f') AS functions,
      (SELECT count(*)::int FROM pg_policies) AS policies`)).rows[0];
    const before = await look();
    await assert.rejects(db.exec(schema), /already exists/);
    await db.exec('ROLLBACK');
    assert.deepEqual(await look(), before);
  } finally {
    await close();
  }
  // psql goes on after an error, so without a transaction the rest would still replace newer functions and rules.
  const statements = schema.replace(/^--.*$/gm, '').trim();
  assert.ok(statements.startsWith('BEGIN;') && statements.endsWith('COMMIT;'), 'it is one transaction');
  assert.ok(!/\b(DROP TABLE|TRUNCATE)\b/i.test(statements), 'it deletes no table');
});
