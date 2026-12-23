const RECENT_SECONDS = 300;
const METHODS = { 'mfa/webauthn': 'webauthn', webauthn: 'webauthn', 'mfa/totp': 'totp', totp: 'totp' };

/** The second factor confirmed in the last five minutes ('webauthn' or 'totp'), or null. The server checks this again. */
export function recentVerificationMethod(methods = [], now = Math.floor(Date.now() / 1000)) {
  const recent = methods.find(({ method, timestamp }) => METHODS[String(method).toLowerCase()]
    && Number.isFinite(timestamp) && timestamp <= now && now - timestamp <= RECENT_SECONDS);
  return recent ? METHODS[String(recent.method).toLowerCase()] : null;
}

/**
 * An image address for the QR code. The Supabase library puts "data:image/svg+xml;utf-8," in front of
 * the picture but leaves its # and quotes as they are, which ends the address early.
 */
export function qrImageSource(qrCode) {
  if (!qrCode) return '';
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrCode.replace(/^data:image\/svg\+xml;[^,]*,/, ''))}`;
}

export function chooseVerificationStep(factors, passkeysSupported) {
  const verified = (type) => factors.find((factor) => factor.factor_type === type && factor.status === 'verified');
  const [passkey, app] = [verified('webauthn'), verified('totp')];
  if (passkey && passkeysSupported) return { step: 'passkey-verify', factor: passkey };
  if (app) return { step: 'app-verify', factor: app };
  return { step: passkey ? 'unavailable' : 'not-enrolled' };
}

/** Set-ups that were started and never finished. */
export const abandonedFactors = (factors) => factors.filter((factor) => factor.status !== 'verified');

const PROBLEMS = {
  mfa_verification_failed: ['retry', 'That code is not right. Wait for the next code in your app and enter it. If it keeps failing, set the time on your phone to automatic.'],
  mfa_verification_rejected: ['retry', 'The verification was refused. Please try again.'],
  mfa_challenge_expired: ['retry', 'This check took too long. Enter the current code.'],
  mfa_ip_address_mismatch: ['retry', 'Your network changed during the check. Please try again.'],
  mfa_factor_not_found: ['restart', 'This set-up is no longer valid. Start again to get a new QR code.'],
  mfa_totp_enroll_not_enabled: ['stop', 'Authenticator apps are switched off for this workspace. Turn them on in Supabase under Authentication, Multi-Factor.'],
  mfa_totp_verify_not_enabled: ['stop', 'Authenticator apps are switched off for this workspace. Turn them on in Supabase under Authentication, Multi-Factor.'],
  insufficient_aal: ['stop', 'Another method can only be added after you verify with the one you already have.'],
  passkeys_off: ['use-app', 'Passkeys are not switched on for this workspace yet. Use an authenticator app; it is just as valid.'],
  cancelled: ['retry', 'The device check was cancelled or took too long. Try again, or use an authenticator app.'],
  already_registered: ['retry', 'This device or security key is already registered.'],
  wrong_address: ['use-app', 'Passkeys are not set up for this web address. Use an authenticator app.'],
  no_device_check: ['use-app', 'This device cannot confirm who you are with a PIN, fingerprint or face. Use an authenticator app.'],
  rate_limited: ['wait', 'Too many attempts. Wait a minute, then try again.'],
  signed_out: ['sign-in', 'Your session has ended. Sign out, sign in again and retry.'],
  timeout: ['retry', 'The sign-in service did not answer. Check your connection and try again.']
};
const SAME_PROBLEM = {
  mfa_webauthn_enroll_not_enabled: 'passkeys_off',
  mfa_webauthn_verify_not_enabled: 'passkeys_off',
  NotAllowedError: 'cancelled',
  AbortError: 'cancelled',
  ERROR_CEREMONY_ABORTED: 'cancelled',
  InvalidStateError: 'already_registered',
  ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED: 'already_registered',
  SecurityError: 'wrong_address',
  ERROR_INVALID_DOMAIN: 'wrong_address',
  ERROR_INVALID_RP_ID: 'wrong_address',
  ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT: 'no_device_check',
  over_request_rate_limit: 'rate_limited',
  session_expired: 'signed_out',
  session_not_found: 'signed_out',
  refresh_token_not_found: 'signed_out',
  refresh_token_already_used: 'signed_out',
  AuthSessionMissingError: 'signed_out',
  TimeoutError: 'timeout',
  AuthRetryableFetchError: 'timeout'
};

/** What went wrong, for the Founder, and what comes next: retry, restart, use-app, wait, sign-in or stop. */
export function describeVerificationProblem(error) {
  const cause = error?.originalError || error?.cause;
  const names = [error?.code, error?.name, cause?.code, cause?.name];
  let key = names.map((name) => (PROBLEMS[name] ? name : SAME_PROBLEM[name])).find(Boolean);
  if (error?.status === 429) key = 'rate_limited';
  // Older versions of the authentication server send no code for this one.
  if (!key && /disabled for webauthn/i.test(error?.message || '')) key = 'passkeys_off';
  const [next, message] = PROBLEMS[key] || ['retry', 'The verification did not work. Please try again.'];
  return { next, message };
}
