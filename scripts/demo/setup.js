/**
 * node scripts/demo/setup.js --check   says whether .env.demo is complete, without connecting to anything
 * node scripts/demo/setup.js           builds the demo workspace, or brings it up to date
 *
 * It reads .env.demo only, never .env. Missing passwords are created and written there. docs/demo-workspace.md
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import tls from 'node:tls';
import { parseEnv } from 'node:util';
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import { SUPABASE_ROOT_2021_CAS } from '../../server/certs/supabaseCa.js';
import { ACCOUNTS, checkTarget, setUpDemo } from './workspace.js';

const FILE = new URL('../../.env.demo', import.meta.url);

function readSettings() {
  if (!fs.existsSync(FILE)) throw new Error('.env.demo is missing. docs/demo-workspace.md lists what belongs into it.');
  const text = fs.readFileSync(FILE, 'utf8');
  const settings = parseEnv(text);
  const created = ACCOUNTS.filter(({ setting }) => !settings[setting]).map(({ setting }) => [setting, crypto.randomBytes(15).toString('base64url')]);
  if (created.length) {
    // The last one with a name counts, so an empty line above does no harm.
    fs.appendFileSync(FILE, `${text.endsWith('\n') || !text ? '' : '\n'}${created.map(([name, value]) => `${name}=${value}\n`).join('')}`);
    console.log(`Created and saved in .env.demo: ${created.map(([name]) => name).join(', ')}`);
  }
  return { ...settings, ...Object.fromEntries(created) };
}

async function main() {
  const settings = readSettings();
  const target = checkTarget(settings);
  if (process.argv.includes('--check')) {
    console.log('.env.demo is complete and does not point to the live workspace.');
    return;
  }

  const { auth: { admin } } = createClient(settings.VITE_SUPABASE_URL, settings.SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const saveAccount = async ({ id, email, password }) => {
    const { error } = id ? await admin.updateUserById(id, { password }) : await admin.createUser({ email, password, email_confirm: true });
    if (error) throw new Error(`The account ${email} could not be saved: ${error.message}`);
  };
  const client = new pg.Client({ connectionString: settings.DIRECT_URL, ssl: { ca: [...tls.rootCertificates, ...SUPABASE_ROOT_2021_CAS] } });
  await client.connect();
  try {
    const { applied } = await setUpDemo({ client, saveAccount, target, log: console.log });
    console.log(`The demo is ready: ${applied.length} new migrations, ${target.accounts.length} accounts, reset every night at 20:30 UTC.`);
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
