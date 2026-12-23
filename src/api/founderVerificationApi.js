import { supabase } from './supabase.js';
import { abandonedFactors, recentVerificationMethod } from '../utils/founderVerification.js';

const TIMEOUT_MS = 15_000;
const { mfa } = supabase.auth;

const timeLimit = () => new Promise((_, reject) => {
  setTimeout(() => reject(Object.assign(new Error('The sign-in service did not answer.'), { name: 'TimeoutError' })), TIMEOUT_MS);
});
/** Supabase answers { data, error }; this throws the error. */
const call = async (request) => {
  const { data, error } = await Promise.race([request, timeLimit()]);
  if (error) throw error;
  return data;
};

const relyingParty = () => ({ rpId: window.location.hostname, rpOrigins: [window.location.origin] });

async function removeAbandoned(type) {
  const { all } = await call(mfa.listFactors());
  for (const factor of abandonedFactors(all).filter((item) => item.factor_type === type)) {
    await call(mfa.unenroll({ factorId: factor.id }));
  }
}

/** The Founder's second factor. Supabase checks every code and passkey, and limits the attempts. */
export const founderVerificationApi = {
  passkeysSupported: () => Boolean(window.isSecureContext && window.PublicKeyCredential && navigator.credentials),

  /** 'totp' or 'webauthn' when this session was confirmed in the last five minutes, otherwise null. */
  async getRecentMethod() {
    const assurance = await call(mfa.getAuthenticatorAssuranceLevel());
    return assurance.currentLevel === 'aal2' ? recentVerificationMethod(assurance.currentAuthenticationMethods) : null;
  },
  getFactors: async () => (await call(mfa.listFactors())).all,

  /** Starts the set-up of an authenticator app. The secret is only in the answer and is never stored here. */
  async enrolApp() {
    await removeAbandoned('totp');
    return call(mfa.enroll({ factorType: 'totp', friendlyName: 'TeamSync authenticator app' }));
  },
  cancelEnrolment: (factorId) => call(mfa.unenroll({ factorId })),
  /** Every attempt uses a new challenge. */
  verifyApp: (factorId, code) => call(mfa.challengeAndVerify({ factorId, code })),

  /** A passkey on this device, on a phone, or on a security key. */
  async enrolPasskey(signal) {
    await removeAbandoned('webauthn');
    const { error } = await mfa.webauthn.register({
      // The library removes a finished passkey of the same name when a set-up fails, so each name is new.
      friendlyName: `TeamSync passkey ${new Date().toISOString()}`,
      webauthn: { ...relyingParty(), signal }
      // null and [] undo the library's own choice, which allows security keys only and would refuse Windows Hello or Touch ID.
    }, { hints: [], authenticatorSelection: { authenticatorAttachment: null, residentKey: 'preferred', userVerification: 'required' } });
    if (error) throw error;
  },
  async verifyPasskey(factorId, signal) {
    const { error } = await mfa.webauthn.authenticate({ factorId, webauthn: { ...relyingParty(), signal } }, { hints: [], userVerification: 'required' });
    if (error) throw error;
  }
};
