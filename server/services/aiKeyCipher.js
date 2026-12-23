import crypto from 'node:crypto';
import { getServerEnv } from '../env.js';
import { httpError } from '../utils/httpError.js';

const VERSION = 'v1';
const MIN_SECRET_LENGTH = 32;

export const canStoreKeys = () => getServerEnv('AI_KEYS_SECRET').length >= MIN_SECRET_LENGTH;

export function requireSecret() {
  if (!canStoreKeys()) throw httpError(503, 'Personal AI keys are not set up on the server yet. An administrator has to add AI_KEYS_SECRET.');
}

function cipherKey() {
  requireSecret();
  return Buffer.from(crypto.hkdfSync('sha256', getServerEnv('AI_KEYS_SECRET'), '', 'teamsync-ai-keys', 32));
}

// Ties a stored key to its row: copied to another person or provider, it cannot be decrypted.
const rowOf = ({ profileId, provider }) => Buffer.from(`${VERSION}:${profileId}:${provider}`);

/** AES-256-GCM: "v1.<iv>.<tag>.<text>". */
export function encryptKey(key, owner) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', cipherKey(), iv).setAAD(rowOf(owner));
  const text = Buffer.concat([cipher.update(key, 'utf8'), cipher.final()]);
  return [VERSION, ...[iv, cipher.getAuthTag(), text].map((part) => part.toString('base64url'))].join('.');
}

/** Throws when the text was changed, belongs to another row or was encrypted with another secret. */
export function decryptKey(stored, owner) {
  const [iv, tag, text] = stored.split('.').slice(1).map((part) => Buffer.from(part, 'base64url'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', cipherKey(), iv, { authTagLength: 16 }).setAAD(rowOf(owner)).setAuthTag(tag);
  return Buffer.concat([decipher.update(text), decipher.final()]).toString('utf8');
}
