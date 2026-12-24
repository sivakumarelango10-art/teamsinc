import { AsyncLocalStorage } from 'node:async_hooks';
import pg from 'pg';
import tls from 'node:tls';
import { getServerEnv } from './env.js';
import { SUPABASE_ROOT_2021_CAS } from './certs/supabaseCa.js';

const { Pool } = pg;

function cleanString(str) {
  if (!str || typeof str !== 'string') return null;
  return str.trim().replace(/^["']|["']$/g, '') || null;
}

/**
 * Redacts PostgreSQL connection URIs and credentials from error messages before logging.
 */
export function sanitizeDbErrorMessage(errOrMessage) {
  const raw = typeof errOrMessage === 'string'
    ? errOrMessage
    : (errOrMessage?.message || 'Database error');
  return String(raw).replace(/postgres(?:ql)?:\/\/[^\s"'`]+/gi, 'postgresql://[REDACTED]');
}

/**
 * Returns trusted root CA certificates combining Node's system CAs,
 * official Supabase Root 2021 CAs, and any optional DATABASE_SSL_CA override.
 */
function getTrustedCaCertificates() {
  const cas = [...tls.rootCertificates, ...SUPABASE_ROOT_2021_CAS];
  const customCa = cleanString(process.env.DATABASE_SSL_CA);
  if (customCa) {
    cas.push(customCa.replace(/\\n/g, '\n'));
  }
  return cas;
}

/**
 * Determines whether TLS should be enabled for the PostgreSQL connection
 * and enforces strict certificate validation (rejectUnauthorized: true).
 */
export function getDatabaseSslConfig(connStr) {
  if (!connStr || typeof connStr !== 'string') return false;
  if (/sslmode=disable/i.test(connStr)) return false;

  const isLocal = /(?:@|\/\/)(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|\?|$)/i.test(connStr);
  if (isLocal && !/sslmode=(?:require|verify-ca|verify-full)/i.test(connStr)) {
    return false;
  }

  return {
    rejectUnauthorized: true,
    ca: getTrustedCaCertificates()
  };
}

/**
 * Vercel runs many short-lived servers. The session pooler (port 5432) keeps a database connection for each of
 * them and refuses new ones when they run out; the transaction pooler (port 6543) shares a few between all.
 */
export const serverlessConnection = (url, isServerless) => (isServerless ? url.replace(/(\.pooler\.supabase\.com):5432(?=\/|$)/, '$1:6543') : url);

const connectionString = serverlessConnection(
  cleanString(getServerEnv('DIRECT_URL')) || cleanString(getServerEnv('DATABASE_URL')) || '', Boolean(process.env.VERCEL)
);

if (!connectionString) {
  // No hardcoded fallback — a missing connection string is a deployment misconfiguration
  console.error('[TeamSync] FATAL: No database connection string found. Set DIRECT_URL or DATABASE_URL environment variable.');
}

const defaultPool = new Pool({
  connectionString,
  ssl: getDatabaseSslConfig(connectionString),
  max: process.env.VERCEL ? 5 : 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

defaultPool.on('error', (err) => {
  console.error('[TeamSync DB] Unexpected pool error:', sanitizeDbErrorMessage(err));
});

let activePool = defaultPool;

// Delegates to the active pool, so code that checks out clients (transactions) follows
// setTestDatabasePool() as well instead of silently using the real database.
export const pool = {
  query: (...args) => activePool.query(...args),
  connect: (...args) => activePool.connect(...args),
  end: (...args) => activePool.end(...args)
};

/**
 * Allows isolated test suites to bind an isolated pool implementation without
 * touching production database credentials or connections.
 */
export function setTestDatabasePool(customPool) {
  activePool = customPool || defaultPool;
}

const joined = new AsyncLocalStorage();
/**
 * Inside `run`, query(), readAs() and transaction() work in this transaction instead of opening one of their own. So the
 * services of the app can be called as they are, and what they save stays or goes together with the rest.
 */
export const joinTransaction = (client, run) => joined.run({ client, last: Promise.resolve() }, run);

/** Leaves such a transaction for something that has to stay even when the rest is undone, such as the new key of another service. */
export const apart = (run) => joined.run(undefined, run);

/** One after the other, because rights and savepoints belong to the whole connection. */
function inTurn(scope, run) {
  const result = scope.last.then(run);
  scope.last = result.catch(() => {}); // the caller hears about it
  return result;
}
/** A transaction within the joined one: what fails is undone, also a change of rights, and the rest goes on. */
const savepoint = (scope, run) => inTurn(scope, async () => {
  const { client } = scope;
  await client.query('SAVEPOINT joined');
  try {
    const result = await joinTransaction(client, () => run(client));
    await client.query('RELEASE SAVEPOINT joined');
    return result;
  } catch (error) {
    await client.query('ROLLBACK TO SAVEPOINT joined');
    await client.query('RELEASE SAVEPOINT joined');
    throw error;
  }
});

export const query = (text, params) => {
  const scope = joined.getStore();
  return scope ? inTurn(scope, () => scope.client.query(text, params)) : activePool.query(text, params);
};

/** From here on, row level security and the triggers see the signed-in person, as for a request of their browser. */
async function becomePerson(client, { auth_user_id: sub, email }) {
  await client.query("SELECT set_config('statement_timeout', '5000', true), set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub, email, role: 'authenticated' })]);
  await client.query('SET LOCAL ROLE authenticated');
}
const rowsWith = (client) => (sql, params) => client.query(sql, params).then(({ rows }) => rows);

/** Reads as a signed-in person: row level security decides what they see, and nothing can be changed. */
export const readAs = (person, run) => transaction(async (client) => {
  if (joined.getStore()) return writeAs(client, person, run); // this transaction also writes
  await client.query('SET TRANSACTION READ ONLY');
  await becomePerson(client, person);
  return run(rowsWith(client));
});

/** Changes data as a signed-in person, inside a transaction of the server. Afterwards the server has its own rights again. */
export async function writeAs(client, person, run) {
  await becomePerson(client, person);
  const result = await run(rowsWith(client));
  await client.query('RESET ROLE');
  await client.query("SELECT set_config('request.jwt.claims', '', true)");
  return result;
}

/** Runs `run(client)` in one transaction: everything it writes is saved, or nothing is. */
export async function transaction(run) {
  const scope = joined.getStore();
  if (scope) return savepoint(scope, run);
  const client = await activePool.connect();
  let broken; // a connection that cannot roll back must not be used again
  try {
    await client.query('BEGIN');
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch((rollbackError) => {
      console.error('[TeamSync DB] Rollback failed:', sanitizeDbErrorMessage(rollbackError));
      broken = rollbackError;
    });
    throw error;
  } finally {
    client.release(broken);
  }
}
