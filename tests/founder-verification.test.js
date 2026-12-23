import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AuthClient } from '@supabase/supabase-js';
import { query } from '../server/db.js';
import { startTestApi } from './helpers/testApi.js';
import { useTestDatabase } from './helpers/testDatabase.js';
import { abandonedFactors, chooseVerificationStep, describeVerificationProblem, qrImageSource, recentVerificationMethod } from '../src/utils/founderVerification.js';

const SVG = '<?xml version="1.0"?>\n<svg width="5" height="5" xmlns="http://www.w3.org/2000/svg"><rect x="1" style="fill:#000000"/></svg>';
const USER = { id: '3c5e7bbd-1f3d-4a4b-9d8f-0d3a1f0a0001', aud: 'authenticated' };

/** The real Supabase sign-in library, with a signed-in person and an authentication server that answers locally. */
async function enrolAuthenticatorApp() {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const expires = Math.floor(Date.now() / 1000) + 3600;
  const session = JSON.stringify({ access_token: `${encode({ alg: 'none' })}.${encode({ sub: USER.id, exp: expires })}.x`, refresh_token: 'r', expires_at: expires, expires_in: 3600, token_type: 'bearer', user: USER });
  const auth = new AuthClient({
    url: 'https://auth.example.test',
    autoRefreshToken: false,
    storage: { getItem: () => session, setItem() {}, removeItem() {} },
    fetch: async () => Response.json({ id: 'factor', type: 'totp', totp: { qr_code: SVG, secret: 'TESTSECRET', uri: 'otpauth://totp/x' } })
  });
  const { data, error } = await auth.mfa.enroll({ factorType: 'totp' });
  assert.equal(error, null);
  return data.totp;
}

describe('Founder verification', () => {
  it('turns the QR code of the library into an image a browser can draw', async () => {
    const source = qrImageSource((await enrolAuthenticatorApp()).qr_code);
    const [, type, content] = /^data:([^,]+),(.*)$/s.exec(source);
    assert.match(type, /^image\/svg\+xml/);
    assert.equal(decodeURIComponent(content), SVG); // exactly once the picture, no second address in it
    assert.ok(!/[#"<>\n]/.test(content));
    assert.equal(qrImageSource(SVG), source); // also when a later version stops adding the prefix
    assert.equal(qrImageSource(''), '');
  });

  it('asks for what the Founder has set up, and never forces a second set-up', () => {
    const app = { id: 'a', factor_type: 'totp', status: 'verified' };
    const passkey = { id: 'p', factor_type: 'webauthn', status: 'verified' };
    const unfinished = { id: 'u', factor_type: 'totp', status: 'unverified' };
    const choose = (factors, passkeysSupported) => {
      const { step, factor } = chooseVerificationStep(factors, passkeysSupported);
      return [step, factor?.id];
    };
    assert.deepEqual(choose([], true), ['not-enrolled', undefined]);
    assert.deepEqual(choose([unfinished], true), ['not-enrolled', undefined]);
    assert.deepEqual(choose([app], true), ['app-verify', 'a']);
    assert.deepEqual(choose([app, passkey], true), ['passkey-verify', 'p']);
    assert.deepEqual(choose([app, passkey], false), ['app-verify', 'a']);
    assert.deepEqual(choose([passkey], false), ['unavailable', undefined]);
    assert.deepEqual(abandonedFactors([app, passkey, unfinished]).map((f) => f.id), ['u']);
  });

  it('accepts only a second factor of the last five minutes', () => {
    const now = 1_800_000_000;
    const method = (name, age) => recentVerificationMethod([{ method: 'oauth', timestamp: now }, { method: name, timestamp: now - age }], now);
    assert.equal(method('totp', 10), 'totp');
    assert.equal(method('mfa/totp', 300), 'totp');
    assert.equal(method('mfa/webauthn', 10), 'webauthn');
    assert.equal(method('totp', 301), null);
    assert.equal(method('totp', -60), null);
    assert.equal(method('password', 1), null);
    assert.equal(recentVerificationMethod(undefined, now), null);
  });

  it('explains every failure and says what comes next, without raw provider messages', () => {
    const next = (error) => describeVerificationProblem(error).next;
    assert.equal(next({ code: 'mfa_webauthn_enroll_not_enabled', message: 'MFA enroll is disabled for WebAuthn' }), 'use-app');
    assert.equal(next({ message: 'MFA enroll is disabled for WebAuthn' }), 'use-app');
    assert.equal(next({ name: 'NotAllowedError' }), 'retry');
    assert.equal(next({ name: 'AuthUnknownError', originalError: { name: 'NotAllowedError' } }), 'retry');
    assert.equal(next({ code: 'mfa_verification_failed' }), 'retry');
    assert.equal(next({ code: 'mfa_challenge_expired' }), 'retry');
    assert.equal(next({ code: 'mfa_factor_not_found' }), 'restart');
    assert.equal(next({ code: 'over_request_rate_limit' }), 'wait');
    assert.equal(next({ status: 429 }), 'wait');
    assert.equal(next({ code: 'session_expired' }), 'sign-in');
    const unknown = describeVerificationProblem({ message: 'pq: relation auth.mfa_factors' });
    assert.equal(unknown.next, 'retry');
    assert.doesNotMatch(unknown.message, /pq|auth\./);
  });
});

describe('Starting attendance on the server', () => {
  let api, founder, admin, member;
  const seconds = () => Math.floor(Date.now() / 1000);
  const verified = (age = 10, method = 'totp') => ({ aal: 'aal2', amr: [{ method: 'oauth', timestamp: seconds() }, { method, timestamp: seconds() - age }] });
  const start = (user, claims) => api.request(user, 'POST', '/api/v1/attendance/discussions', { title: 'Launch plan', audience: { type: 'ALL' } }, claims);

  before(async () => {
    await useTestDatabase();
    api = await startTestApi();
    const { rows } = await query('SELECT id, auth_user_id, role FROM public.profiles WHERE is_active');
    [founder, admin, member] = ['FOUNDER', 'ADMIN', 'MEMBER'].map((role) => rows.find((p) => p.role === role));
  });
  after(() => api.close());

  it('refuses everyone but a Founder with a second factor from the last five minutes', async () => {
    for (const claims of [undefined, { aal: 'aal1', amr: verified().amr }, verified(301), verified(-60), { aal: 'aal2', amr: [{ method: 'password', timestamp: seconds() }] }, { aal: 'aal2', amr: 'totp' }]) {
      const { status, body } = await start(founder, claims);
      assert.deepEqual([status, body.code], [403, 'FOUNDER_MFA_REQUIRED'], JSON.stringify(claims));
    }
    assert.equal((await start(null)).status, 401);
    assert.equal((await start(admin, verified())).status, 403);
    assert.equal((await start(member, verified())).status, 403);
    assert.equal((await query('SELECT 1 FROM public.meeting_attendance_sessions')).rows.length, 0);
  });

  it('starts for a verified Founder and records how they were verified', async () => {
    assert.equal((await start(founder, verified())).status, 201);
    const { rows } = await query('SELECT verification_method, started_by FROM public.meeting_attendance_sessions');
    assert.deepEqual(rows, [{ verification_method: 'SUPABASE_TOTP_MFA', started_by: founder.id }]);
  });

  it('refuses a Founder whose account was deactivated, whatever the session says', async () => {
    await query('ALTER TABLE public.profiles DISABLE TRIGGER USER');
    await query('UPDATE public.profiles SET is_active = false WHERE id = $1', [founder.id]);
    assert.equal((await start(founder, verified())).status, 403);
  });
});
