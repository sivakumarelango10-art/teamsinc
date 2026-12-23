import { apiRequest, openRequest, serverError } from './apiRequest.js';

/** Reads an answer that arrives as one JSON object in each line. Tells `onStep` about steps at once and returns the answer. */
export async function readAnswerStream(response, onStep) {
  if (!response.ok) throw serverError(await response.json().catch(() => null), response.status);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) throw new Error('The connection was lost before the answer was complete.');
    const lines = (rest + decoder.decode(value, { stream: true })).split('\n');
    rest = lines.pop();
    for (const event of lines.filter(Boolean).map((line) => JSON.parse(line))) {
      if (event.type === 'answer') return event;
      if (event.type === 'error') throw serverError(event, event.status);
      onStep(event);
    }
  }
}

export const copilotApi = {
  /**
   * `question` is { questionId, messages, picked, hasReadTexts }, messages are { role: 'user' | 'assistant', text }.
   * `onStep` hears about each step while it happens. Returns { text, steps, actions, choices, provider, model, notice }.
   */
  ask: async (question, { onStep, signal }) => readAnswerStream(await openRequest('/ai/copilot', {
    method: 'POST', signal, headers: { Accept: 'application/x-ndjson' }, body: { ...question, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }
  }), onStep),
  /** The cards of a question, for when the connection was lost or the person stopped it. */
  loadActions: async (questionId) => (await apiRequest(`/ai/copilot/questions/${questionId}`)).actions,
  confirm: async (id) => (await apiRequest(`/ai/copilot/actions/${id}/confirm`, { method: 'POST' })).action,
  cancel: async (id) => (await apiRequest(`/ai/copilot/actions/${id}/cancel`, { method: 'POST' })).action,
  /** A web search. Returns { text, sources, searches, provider, model, notice }. */
  research: (question, signal) => apiRequest('/ai/research', { method: 'POST', body: { question }, signal })
};
