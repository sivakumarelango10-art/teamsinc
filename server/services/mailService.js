import { getServerEnv } from '../env.js';
import { httpError } from '../utils/httpError.js';

const TIMEOUT_MS = 10_000;
/** Email works only when the owner of the workspace set up a sender. Nothing pretends to send without it. */
export const canSendMail = () => Boolean(getServerEnv('RESEND_API_KEY') && getServerEnv('MAIL_FROM'));

/** Sends one text to each address on its own, so nobody sees the others. The same `key` never sends twice (Resend keeps it for 24 hours). */
export async function sendMail({ to, subject, text, key }) {
  if (!canSendMail()) throw httpError(409, 'Email is not set up. Add RESEND_API_KEY and MAIL_FROM to the server.');
  for (const address of to) {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Authorization: `Bearer ${getServerEnv('RESEND_API_KEY')}`, 'Content-Type': 'application/json', 'Idempotency-Key': `${key}/${address}`.slice(0, 256) },
      body: JSON.stringify({ from: getServerEnv('MAIL_FROM'), to: [address], subject, text })
    });
    if (response.ok) continue;
    const { message } = await response.json().catch(() => ({}));
    // A wrong key or sender stays wrong. Too many requests and failures of the service pass.
    throw httpError(response.status === 429 || response.status >= 500 ? 503 : 409, `The email service refused the email: ${message || `status ${response.status}`}`);
  }
}
