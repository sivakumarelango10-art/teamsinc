import { canKeepSecrets, requireSecret, seal, unseal } from '../utils/secretBox.js';

const PURPOSE = 'teamsync-ai-keys';
const rowOf = ({ profileId, provider }) => `${profileId}:${provider}`;

export { requireSecret, canKeepSecrets as canStoreKeys };
export const encryptKey = (key, owner) => seal(key, PURPOSE, rowOf(owner));
export const decryptKey = (stored, owner) => unseal(stored, PURPOSE, rowOf(owner));
