import { apiRequest } from './apiRequest.js';

export const copilotApi = {
  /** `messages` are { role: 'user' | 'assistant', text }. Returns { text, steps, actions, provider, model, notice }. */
  ask: (messages) => apiRequest('/ai/copilot', { method: 'POST', body: { messages, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone } }),
  /** A web search. Returns { text, sources, searches, provider, model, notice }. */
  research: (question) => apiRequest('/ai/research', { method: 'POST', body: { question } }),
  resolveIssue: (id) => apiRequest(`/system/issues/${id}/resolve`, { method: 'POST' })
};
