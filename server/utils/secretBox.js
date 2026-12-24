/** Keeps secrets of people and services encrypted in the database. AES-256-GCM: "v1.<iv>.<tag>.<text>". */
import crypto from 'node:crypto';
import { getServerEnv } from '../env.js';
import { httpError } from './httpError.js';

const VERSION = 'v1';
const MIN_SECRET_LENGTH = 32;

export const canKeepSecrets = () => getServerEnv('AI_KEYS_SECRET').length >= MIN_SECRET_LENGTH;
export function requireSecret(what = 'Personal AI keys are') {
  if (!canKeepSecrets()) throw httpError(503, `${what} not set up on the server yet. An administrator has to add AI_KEYS_SECRET.`);
}

/** Every purpose has its own key, so a value of one can never be read as another. */
const keyFor = (purpose) => Buffer.from(crypto.hkdfSync('sha256', getServerEnv('AI_KEYS_SECRET'), '', purpose, 32));

/** `row` ties the value to its place: copied to another row, it cannot be decrypted. */
export function seal(text, purpose, row) {
  requireSecret();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyFor(purpose), iv).setAAD(Buffer.from(`${VERSION}:${row}`));
  const sealed = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return [VERSION, ...[iv, cipher.getAuthTag(), sealed].map((part) => part.toString('base64url'))].join('.');
}

/** Throws when the text was changed, belongs to another row or was encrypted with another secret. */
export function unseal(stored, purpose, row) {
  requireSecret();
  const [iv, tag, text] = stored.split('.').slice(1).map((part) => Buffer.from(part, 'base64url'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyFor(purpose), iv, { authTagLength: 16 }).setAAD(Buffer.from(`${VERSION}:${row}`)).setAuthTag(tag);
  return Buffer.concat([decipher.update(text), decipher.final()]).toString('utf8');
}
