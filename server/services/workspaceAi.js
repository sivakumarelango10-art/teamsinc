import { getServerEnv } from '../env.js';
import { httpError } from '../utils/httpError.js';
import { answerTokens } from './aiProviders.js';
import { askRecorded } from './aiUsageService.js';

const ATTEMPT_MS = 12_000;
const LAST_START_MS = 45_000; // a later attempt could run into the time limit of the server

// For everybody who chose no model. The light model answers in about a second; the larger ones are often overloaded
// and then take long to say so, so they only step in.
const MODELS = ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest', 'gemini-3.8-flash', 'gemini-3.7-flash', 'gemini-3.6-flash'];

export const [WORKSPACE_MODEL] = MODELS;

const usableKey = (key) => (key && !/(placeholder|your[-_].*key)/i.test(key) ? key : null);

/** The shared keys for a role: { gemini, groq }, each null when it is not set. */
export function workspaceKeys(role) {
  const shared = getServerEnv('GEMINI_API_KEY');
  const byRole = {
    FOUNDER: getServerEnv('GEMINI_API_KEY_FOUNDER') || getServerEnv('GEMINI_API_KEY_ADMIN') || shared,
    ADMIN: getServerEnv('GEMINI_API_KEY_ADMIN') || shared,
    FOUNDING_ADVISOR: getServerEnv('GEMINI_API_KEY_ADVISOR') || getServerEnv('GEMINI_API_KEY_ADMIN') || shared,
    MEMBER: getServerEnv('GEMINI_API_KEY_MEMBER') || getServerEnv('GEMINI_API_KEY_ADMIN') || shared
  };
  return { gemini: usableKey(byRole[role]), groq: usableKey(getServerEnv('GROQ_API_KEY')) };
}

/**
 * The shared AI as { ask }, like an own key in askAi(). It tries one model after the other and stays with the
 * one that answered, because a conversation with tools has to go on with the same model.
 * A model the person chose comes first. When another one answered, the `notice` of the answer says so.
 */
export function openWorkspaceAi({ id: profileId, role }, feature, startedAt = Date.now(), { workspaceModel: chosen, workspaceMode, fallback } = {}) {
  const keys = workspaceKeys(role);
  let models = [
    ...(keys.gemini ? MODELS.map((model) => ({ provider: 'gemini', model })) : []),
    ...(keys.groq && !keys.gemini ? [{ provider: 'groq', model: 'openai/gpt-oss-120b' }] : [])
  ];
  if (chosen && keys.gemini) models = [{ provider: 'gemini', model: chosen, mode: workspaceMode }, ...(fallback === 'none' ? [] : models.filter(({ model }) => model !== chosen))];
  if (feature === 'research') {
    models = [...(keys.gemini ? [{ provider: 'gemini', model: MODELS[0] }] : []), ...(keys.groq ? [{ provider: 'groq', model: 'groq/compound' }] : [])];
  }
  if (!models.length) throw httpError(503, 'AI is not configured for this workspace role.');

  const ask = async (request) => {
    const failures = [];
    for (const attempt of models) {
      if (Date.now() - startedAt > LAST_START_MS) break;
      const { provider, model, mode } = attempt;
      try {
        const answer = await askRecorded({ profileId, isWorkspace: true, provider, feature }, {
          ...(mode && { mode }), ...request, model, key: keys[provider], maxTokens: answerTokens(provider, request.maxTokens), timeoutMs: Math.min(request.timeoutMs, feature === 'research' ? 40_000 : ATTEMPT_MS)
        });
        if (answer.text || answer.toolCalls.length) {
          models = [attempt, ...models.filter((other) => other !== attempt)];
          return { ...answer, model, ...(chosen && feature !== 'research' && model !== chosen && { notice: `The model ${chosen} did not answer, so ${model} did.` }) };
        }
        failures.push({ reason: 'no text' });
      } catch (err) {
        if (!err.kind) throw err;
        failures.push(err);
        if (err.kind === 'limited' && feature !== 'research') break; // all these models share one quota
      }
    }
    const limited = failures.find(({ kind }) => kind === 'limited');
    if (limited) {
      const message = feature === 'research' ? 'The workspace AI has no web search left. Its plan may not include web search.' : 'AI provider rate limit reached. Please retry shortly.';
      throw Object.assign(httpError(429, message), { retryAfter: limited.retryAfter });
    }
    console.error('[AI] The workspace AI did not answer:', failures.map(({ status, reason }) => status || reason).join(', '));
    throw httpError(502, 'The AI service is temporarily unavailable. Please try again.');
  };
  return { ask, provider: 'workspace', name: 'The workspace AI' };
}
