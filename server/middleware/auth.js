import crypto from 'node:crypto';
import fs from 'node:fs';

function getServerEnv(key) {
  if (process.env[key]) return process.env[key];
  try {
    const line = fs.readFileSync('.env', 'utf8').split(/\r?\n/).find((entry) => entry.trim().startsWith(key + '='));
    if (!line) return '';
    return line.trim().slice(key.length + 1).replace(/^"/, '').replace(/"$/, '');
  } catch { return ''; }
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function getConfiguredApiKey() {
  const value = getServerEnv('TEAMSYNC_API_KEY');
  return typeof value === 'string' ? value.trim().replace(/^["']|["']$/g, '') || null : null;
}

function authError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function getBearerToken(req) {
  const header = req.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || null;
}

async function verifySupabaseSession(req) {
  const token = getBearerToken(req);
  if (!token || token.length > 8192) throw authError(401, 'A valid Supabase bearer session is required.');

  const supabaseUrl = (getServerEnv('SUPABASE_URL') || getServerEnv('VITE_SUPABASE_URL')).trim().replace(/\/$/, '');
  const anonKey = (getServerEnv('SUPABASE_ANON_KEY') || getServerEnv('VITE_SUPABASE_ANON_KEY')).trim();
  if (!supabaseUrl || !anonKey) throw authError(503, 'Authentication is not configured on the server.');

  let authResponse;
  try {
    authResponse = await fetch(supabaseUrl + '/auth/v1/user', {
      method: 'GET',
      headers: { apikey: anonKey, Authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(8000)
    });
  } catch (error) {
    throw authError(503, error?.name === 'TimeoutError' || error?.name === 'AbortError'
      ? 'Authentication provider timed out. Please retry.'
      : 'Authentication provider is temporarily unavailable.');
  }
  if (!authResponse.ok) throw authError(401, 'Your Supabase session is invalid or expired. Please sign in again.');

  const authUser = await authResponse.json();
  if (!authUser?.id || !UUID_REGEX.test(authUser.id)) throw authError(401, 'Supabase did not return a valid authenticated user.');

  let claims;
  try {
    const parts = token.split('.');
    claims = parts.length === 3 ? JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) : null;
  } catch { claims = null; }
  const now = Math.floor(Date.now() / 1000);
  if (!claims || claims.sub !== authUser.id || !Number.isFinite(Number(claims.exp)) || Number(claims.exp) <= now ||
      (Number.isFinite(Number(claims.iat)) && Number(claims.iat) > now + 60)) {
    throw authError(401, 'The authenticated session claims are invalid.');
  }

  const { query } = await import('../db.js');
  const profileResult = await query(
    'SELECT id, auth_user_id, full_name, email, role, is_active FROM public.profiles WHERE auth_user_id = $1 LIMIT 1',
    [authUser.id]
  );
  const profile = profileResult.rows[0];
  if (!profile) throw authError(403, 'Your authenticated account is not linked to a TeamSync profile.');
  if (!profile.is_active) throw authError(403, 'Your TeamSync account is inactive.');

  return {
    user: { id: profile.id, auth_user_id: profile.auth_user_id, full_name: profile.full_name, email: profile.email, role: profile.role, is_active: profile.is_active, authMethod: 'VERIFIED_SUPABASE_JWT' },
    claims,
    token
  };
}

// Never derive identity from caller-supplied ID, email, source, or role headers.
export async function resolveAuthenticatedUser(req) {
  try { return (await verifySupabaseSession(req)).user; } catch { return null; }
}

export async function requireUserAuth(req, res, next) {
  try {
    const session = await verifySupabaseSession(req);
    req.user = session.user;
    req.authClaims = session.claims;
    req.supabaseAccessToken = session.token;
    return next();
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, error: error.statusCode ? error.message : 'Unable to authenticate this request.' });
  }
}

export const requireVerifiedSupabaseUserAuth = requireUserAuth;

// Server-to-server routes require the actual configured API key. WORKSPACE headers are not trusted.
export function requireApiKey(req, res, next) {
  const expectedKey = getConfiguredApiKey();
  if (!expectedKey) return res.status(503).json({ success: false, error: 'Server API authentication is not configured.' });
  const authorization = req.headers.authorization;
  const providedKey = typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'].trim() :
    (typeof authorization === 'string' && /^Bearer\s+/i.test(authorization) ? authorization.replace(/^Bearer\s+/i, '').trim() : null);
  if (!providedKey) return res.status(401).json({ success: false, error: 'A valid API key is required.' });
  const provided = Buffer.from(providedKey, 'utf8');
  const expected = Buffer.from(expectedKey, 'utf8');
  if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
    return res.status(401).json({ success: false, error: 'Invalid API key.' });
  }
  req.authenticatedClient = { source: 'API_CLIENT', authMethod: 'API_KEY', role: 'SYSTEM' };
  return next();
}

export function requireAdminOrFounder(req, res, next) {
  if (!req.user) return res.status(401).json({ success: false, error: 'Authentication required.' });
  if (!['ADMIN', 'FOUNDER'].includes(req.user.role)) return res.status(403).json({ success: false, error: 'Only Administrators and the Founder can perform this action.' });
  return next();
}

// A Founder must have recent AAL2 WebAuthn or TOTP. Camera access is not identity proof.
export function requireRecentFounderMfa(req, res, next) {
  if (!req.user || req.user.role !== 'FOUNDER') return res.status(403).json({ success: false, error: 'Only the Founder can start a live attendance session.' });
  const claims = req.authClaims || {};
  const nowSeconds = Math.floor(Date.now() / 1000);
  const amr = Array.isArray(claims.amr) ? claims.amr : [];
  const factor = amr.filter((entry) => {
    const method = String(entry?.method || '').toLowerCase();
    const timestamp = Number(entry?.timestamp);
    return ['mfa/webauthn', 'webauthn', 'mfa/totp', 'totp'].includes(method) && Number.isFinite(timestamp) && timestamp <= nowSeconds && nowSeconds - timestamp <= 300;
  }).sort((a, b) => Number(b.timestamp) - Number(a.timestamp))[0];
  if (claims.aal !== 'aal2' || !factor) return res.status(403).json({ success: false, code: 'FOUNDER_MFA_REQUIRED', error: 'Verify with your device authenticator (WebAuthn/passkey) or enrolled TOTP app within the last five minutes before starting attendance.' });
  req.attendanceVerifiedAt = new Date(Number(factor.timestamp) * 1000).toISOString();
  req.attendanceVerificationMethod = ['mfa/webauthn', 'webauthn'].includes(String(factor.method).toLowerCase()) ? 'SUPABASE_WEBAUTHN_MFA' : 'SUPABASE_TOTP_MFA';
  return next();
}

export default requireApiKey;