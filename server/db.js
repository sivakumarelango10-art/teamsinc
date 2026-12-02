import pg from 'pg';
import fs from 'fs';
import tls from 'tls';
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

export const pool = new Pool({
  connectionString,
  ssl: getDatabaseSslConfig(connectionString),
  max: process.env.VERCEL ? 3 : 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

pool.on('error', (err) => {
  console.error('[TeamSync DB] Unexpected pool error:', sanitizeDbErrorMessage(err));
});

export const query = (text, params) => pool.query(text, params);

export default { pool, query, getDatabaseSslConfig, sanitizeDbErrorMessage };
