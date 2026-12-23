import { apiRequest } from './apiRequest.js';

/**
 * Personal AI keys of the signed-in person. A key is only ever sent to the server, which never returns it.
 * Calls that change something return { available, workspace, preferred, fallback, providers, keys } as it is afterwards.
 */
export const aiKeysApi = {
  get: () => apiRequest('/ai/keys'),
  /** `savedKey` in the answer is the id of the new key. */
  add: ({ provider, key, label, model, mode }) => apiRequest('/ai/keys', { method: 'POST', body: { provider, key, label, model, mode } }),
  /** Only the given values change: { key, label, model, mode, isEnabled }. */
  change: (id, changes) => apiRequest(`/ai/keys/${id}`, { method: 'PATCH', body: changes }),
  test: (id) => apiRequest(`/ai/keys/${id}/test`, { method: 'POST' }),
  remove: (id) => apiRequest(`/ai/keys/${id}`, { method: 'DELETE' }),
  /** `preferred` is 'workspace' or the id of a key. Leadership can add `workspaceModel` (null for automatic) and `workspaceMode`. */
  choose: (choice) => apiRequest('/ai/preferences', { method: 'PUT', body: choice }),
  /** The models of { keyId }, { provider } or { provider, key }: { models, fetchedAt, problem, needsKey }. `refresh` asks the provider again. */
  getModels: (source) => apiRequest('/ai/models', { method: 'POST', body: source }),
  getUsage: () => apiRequest(`/ai/usage?timeZone=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`)
};
