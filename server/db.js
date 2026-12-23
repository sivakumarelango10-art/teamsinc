import pg from 'pg';
import fs from 'fs';
import tls from 'tls';
import { SUPABASE_ROOT_2021_CAS } from './certs/supabaseCa.js';

const { Pool } = pg;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
export function getTrustedCaCertificates() {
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

// Read .env directly if process.env is not yet populated
let rawConn = cleanString(process.env.DIRECT_URL) || cleanString(process.env.DATABASE_URL);

if (!rawConn && fs.existsSync('.env')) {
  const envContent = fs.readFileSync('.env', 'utf-8');
  for (const line of envContent.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('DIRECT_URL=')) {
      rawConn = cleanString(trimmed.replace(/^DIRECT_URL=/, ''));
      break;
    } else if (trimmed.startsWith('DATABASE_URL=') && !rawConn) {
      rawConn = cleanString(trimmed.replace(/^DATABASE_URL=/, ''));
    }
  }
}

if (!rawConn) {
  // No hardcoded fallback — a missing connection string is a deployment misconfiguration
  console.error('[TeamSync] FATAL: No database connection string found. Set DIRECT_URL or DATABASE_URL environment variable.');
}

const connectionString = rawConn || '';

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

/**
 * Executes a database operation inside an explicit transaction with
 * transaction-local Supabase JWT identity claims and the `authenticated` PostgreSQL role.
 * Never alters session-level state on pooled connections.
 */
export async function withAuthenticatedDbContext(authUser, fn, authClaims = null) {
  const authUid = authUser?.auth_user_id;
  if (!authUid || !UUID_REGEX.test(String(authUid))) {
    const err = new Error('A verified Supabase Auth identity is required for this operation.');
    err.statusCode = 401;
    throw err;
  }

  if (authClaims?.sub && authClaims.sub !== authUid) {
    const err = new Error('Authenticated session identity mismatch.');
    err.statusCode = 401;
    throw err;
  }

  const claimsPayload = {
    sub: authUid,
    role: 'authenticated',
    aud: 'authenticated',
    ...(authUser.email ? { email: authUser.email } : {})
  };

  const client = await activePool.connect();
  let inTransaction = false;

  try {
    await client.query('BEGIN');
    inTransaction = true;

    await client.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify(claimsPayload)]);
    await client.query("SELECT set_config('request.jwt.claim.sub', $1, true)", [authUid]);
    await client.query("SELECT set_config('request.jwt.claim.role', 'authenticated', true)");
    await client.query("SELECT set_config('role', 'authenticated', true)");

    const result = await fn(client);

    await client.query('COMMIT');
    inTransaction = false;
    return result;
  } catch (err) {
    if (inTransaction) {
      await client.query('ROLLBACK').catch(() => {});
    }
    throw err;
  } finally {
    client.release();
  }
}

export default {
  pool,
  query,
  withAuthenticatedDbContext,
  setTestDatabasePool,
  getDatabaseSslConfig,
  sanitizeDbErrorMessage
};
