/**
 * The AI providers. The workspace AI, resume reading and personal keys all ask them through here.
 *
 * To add one: add an entry to AI_PROVIDERS. Services with an OpenAI-compatible API only need `openAiApi`.
 * `ask` gets { model, key, prompt, system, temperature, maxTokens, json, schema, pdf, lightReasoning, timeoutMs }
 * and returns the text of the answer with the tokens used. It fails with an error whose `kind` is one of
 * FAILURES. Messages of a provider can repeat a key or a prompt, so they never leave this file.
 */

const FAILURES = {
  invalid: { statusCode: 422, explain: (name) => `${name} did not accept your API key. Check it, or create a new one.` },
  denied: { statusCode: 422, explain: (name, model) => `${name} refused the request. Check that your key is allowed to use ${model}.` },
  limited: { statusCode: 429, explain: (name) => `The limit of your ${name} key is reached. Wait a little, or check the quota and credits of your account.` },
  model: { statusCode: 422, explain: (name, model) => `${name} could not answer with the model ${model}. Choose another model.` },
  unavailable: { statusCode: 502, explain: (name) => `${name} is not available right now. Try again later.` }
};

/** What to tell the owner of a key about a failed request: { statusCode, message }. */
export function explainFailure(kind, name, model) {
  const { statusCode, explain } = FAILURES[kind];
  return { statusCode, message: explain(name, model) };
}

const providerError = (kind, details) => Object.assign(new Error(`AI provider: ${kind}`), { kind, ...details });

function kindOf(status, error) {
  if (status === 401 || error?.details?.some?.(({ reason }) => reason === 'API_KEY_INVALID')) return 'invalid';
  if (status === 403) return 'denied';
  // 402: no credits left. 413: Groq answers it when one request is above the limit per minute.
  if ([402, 413, 429].includes(status)) return 'limited';
  return [400, 404, 422].includes(status) ? 'model' : 'unavailable';
}

async function post(url, headers, body, timeoutMs) {
  let response, answer;
  try {
    response = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs)
    });
    answer = await response.json().catch((err) => {
      if (err.name === 'TimeoutError') throw err;
      return null; // an error page instead of JSON
    });
  } catch (err) {
    throw providerError('unavailable', { reason: err.name });
  }
  // OpenRouter reports a failure of the model behind it with status 200.
  const error = answer?.error || answer?.choices?.[0]?.error;
  if (response.ok && answer && !error) return answer;
  const status = response.ok ? Number(error?.code) || 502 : response.status;
  throw providerError(kindOf(status, error), { status, retryAfter: response.headers.get('Retry-After') });
}

async function askGemini({ model, key, prompt, system, temperature, maxTokens, json, schema, pdf, lightReasoning, timeoutMs }) {
  const parts = [{ text: prompt }];
  if (pdf) parts.unshift({ inline_data: { mime_type: 'application/pdf', data: pdf.toString('base64') } });
  const answer = await post(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, { 'x-goog-api-key': key }, {
    ...(system && { systemInstruction: { parts: [{ text: system }] } }),
    contents: [{ role: 'user', parts }],
    generationConfig: {
      temperature,
      maxOutputTokens: maxTokens,
      ...(lightReasoning && /^gemini-[3-9]/.test(model) && { thinkingConfig: { thinkingLevel: 'low' } }),
      ...(schema ? { responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema } } } : { responseMimeType: json ? 'application/json' : 'text/plain' })
    }
  }, timeoutMs);
  return {
    text: answer.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('') || '',
    tokens: Number(answer.usageMetadata?.totalTokenCount) || 0
  };
}

/** Asks a service with an OpenAI-compatible API. `extra` adds the fields only this service knows. */
const openAiApi = (url, extra = () => ({})) => async (request) => {
  const { model, key, prompt, system, temperature, json, schema, timeoutMs } = request;
  const format = schema ? { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema } } : json && { type: 'json_object' };
  const answer = await post(url, { Authorization: `Bearer ${key}` }, {
    model,
    messages: [...(system ? [{ role: 'system', content: system }] : []), { role: 'user', content: prompt }],
    temperature,
    ...(format && { response_format: format }),
    ...extra(request)
  }, timeoutMs);
  return { text: answer.choices?.[0]?.message?.content || '', tokens: Number(answer.usage?.total_tokens) || 0 };
};

/** `models` are suggestions, the first one is the default. People can enter any other model of the provider. */
export const AI_PROVIDERS = {
  gemini: {
    name: 'Google Gemini',
    keyPage: 'https://aistudio.google.com/api-keys',
    models: [
      { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (fast)' },
      { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
      { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash' }
    ],
    readsPdf: true,
    ask: askGemini
  },
  groq: {
    name: 'Groq',
    keyPage: 'https://console.groq.com/keys',
    models: [{ id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B' }, { id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B (fast)' }],
    ask: openAiApi('https://api.groq.com/openai/v1/chat/completions', ({ model, maxTokens, lightReasoning }) => ({
      max_completion_tokens: maxTokens,
      ...(lightReasoning && model.startsWith('openai/gpt-oss') && { reasoning_effort: 'low' }) // others answer it with 400
    }))
  },
  openrouter: {
    name: 'OpenRouter',
    keyPage: 'https://openrouter.ai/settings/keys',
    models: [{ id: 'openrouter/free', label: 'Free models (chosen by OpenRouter)' }, { id: 'openrouter/auto', label: 'Best model for each question (uses credits)' }],
    ask: openAiApi('https://openrouter.ai/api/v1/chat/completions', ({ maxTokens }) => ({ max_tokens: maxTokens }))
  }
};
