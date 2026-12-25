import crypto from 'node:crypto';
import { query } from '../db.js';
import { getServerEnv } from '../env.js';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getConfiguredApiKey() {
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

/** Asks Supabase whether the session is real. `findAccount` looks up who it belongs to while Supabase checks, to save a round trip; it counts only when the check confirms this person. */
async function verifySession(req, findAccount) {
  const token = getBearerToken(req);
  if (!token || token.length > 8192) throw authError(401, 'A valid Supabase bearer session is required.');

  const supabaseUrl = (getServerEnv('SUPABASE_URL') || getServerEnv('VITE_SUPABASE_URL')).trim().replace(/\/$/, '');
  const anonKey = (getServerEnv('SUPABASE_ANON_KEY') || getServerEnv('VITE_SUPABASE_ANON_KEY')).trim();
  if (!supabaseUrl || !anonKey) throw authError(503, 'Authentication is not configured on the server.');

  let claims;
  try {
    const parts = token.split('.');
    claims = parts.length === 3 ? JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) : null;
  } catch { claims = null; }
  const accountLookup = UUID_REGEX.test(claims?.sub) ? findAccount(claims.sub) : Promise.resolve({ rows: [] });
  accountLookup.catch(() => {}); // awaited below, unless the session is refused first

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
  // An overloaded service says nothing about the session. The page repeats a read after 503.
  if (authResponse.status === 429 || authResponse.status >= 500) throw authError(503, 'The sign-in service is busy. Please try again in a moment.');
  if (!authResponse.ok) throw authError(401, 'Your Supabase session is invalid or expired. Please sign in again.');

  const authUser = await authResponse.json();
  if (!authUser?.id || !UUID_REGEX.test(authUser.id)) throw authError(401, 'Supabase did not return a valid authenticated user.');

  const now = Math.floor(Date.now() / 1000);
  if (!claims || claims.sub !== authUser.id || !Number.isFinite(Number(claims.exp)) || Number(claims.exp) <= now ||
      (Number.isFinite(Number(claims.iat)) && Number(claims.iat) > now + 60)) {
    throw authError(401, 'The authenticated session claims are invalid.');
  }

  const { rows: [account] } = await accountLookup;
  return { account, claims, token };
}

async function verifySupabaseSession(req) {
  const { account: profile, claims, token } = await verifySession(req, (id) => query('SELECT id, auth_user_id, full_name, email, role, is_active FROM public.profiles WHERE auth_user_id = $1 LIMIT 1', [id]));
  if (!profile) throw authError(403, 'Your authenticated account is not linked to a TeamSync profile.');
  if (!profile.is_active) throw authError(403, 'Your TeamSync account is inactive.');

  return {
    user: { id: profile.id, auth_user_id: profile.auth_user_id, full_name: profile.full_name, email: profile.email, role: profile.role, is_active: profile.is_active, authMethod: 'VERIFIED_SUPABASE_JWT' },
    claims,
    token
  };
}

// Never derive identity from caller-supplied ID, email, source, or role headers.
export async function requireUserAuth(req, res, next) {
  try {
    const session = await verifySupabaseSession(req);
    req.user = session.user;
    req.authClaims = session.claims;
    req.supabaseAccessToken = session.token;
    return next();
  } catch (error) {
    if (!error.statusCode) return next(error); // logged and answered by the error handler
    return res.status(error.statusCode).json({ success: false, error: error.message });
  }
}

/** Only for the portal. A client is no user of the workspace: `req.client` is set and `req.user` never is. */
export async function requireClientAuth(req, res, next) {
  try {
    const { account } = await verifySession(req, (id) => query(
      `SELECT a.contact_id AS "contactId", a.client_id AS "clientId", k.full_name AS name, a.email, c.name AS "clientName" FROM public.client_accounts a
       JOIN public.client_contacts k ON k.id = a.contact_id JOIN public.clients c ON c.id = a.client_id WHERE a.auth_user_id = $1 AND a.is_active`, [id]));
    if (!account) throw authError(403, 'This account has no access to the client portal.');
    req.client = account;
    return next();
  } catch (error) {
    if (!error.statusCode) return next(error); // logged and answered by the error handler
    return res.status(error.statusCode).json({ success: false, error: error.message });
  }
}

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
