import { apiRequest } from './apiRequest.js';

/**
 * Personal AI keys of the signed-in person. A key is only ever sent to the server, which never returns it.
 * Every call returns { available, preferred, fallback, providers } as it is afterwards.
 */
export const aiKeysApi = {
  get: () => apiRequest('/ai/keys'),
  /** `key` can be left out to change only the model. */
  save: (provider, { key, model }) => apiRequest(`/ai/keys/${provider}`, { method: 'PUT', body: { key, model } }),
  test: (provider) => apiRequest(`/ai/keys/${provider}/test`, { method: 'POST' }),
  remove: (provider) => apiRequest(`/ai/keys/${provider}`, { method: 'DELETE' }),
  choose: ({ preferred, fallback }) => apiRequest('/ai/preferences', { method: 'PUT', body: { preferred, fallback } })
};
