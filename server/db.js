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

const connectionString = cleanString(getServerEnv('DIRECT_URL')) || cleanString(getServerEnv('DATABASE_URL')) || '';

if (!connectionString) {
  // No hardcoded fallback — a missing connection string is a deployment misconfiguration
  console.error('[TeamSync] FATAL: No database connection string found. Set DIRECT_URL or DATABASE_URL environment variable.');
}

const defaultPool = new Pool({
  connectionString,
  ssl: getDatabaseSslConfig(connectionString),
  max: process.env.VERCEL ? 3 : 10,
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

export const query = (text, params) => activePool.query(text, params);

/** Runs `run(client)` in one transaction: everything it writes is saved, or nothing is. */
export async function transaction(run) {
  const client = await activePool.connect();
  try {
    await client.query('BEGIN');
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
