/**
 * The AI providers. The workspace AI, resume reading, personal keys and the Copilot all ask them through here.
 *
 * To add one: add an entry to AI_PROVIDERS. Services with an OpenAI-compatible API only need `openAiApi`.
 *
 * `ask` gets { model, key, prompt | turns, system, temperature, maxTokens, json, schema, pdf, mode, tools, toolChoice,
 * webSearch, timeoutMs } and returns { text, toolCalls, raw, sources, searches, inputTokens, outputTokens, cost, quota }.
 * - `turns`: { role: 'user' | 'assistant', text }, an answer that asked for tools as { role: 'assistant', raw },
 *   and their results as { role: 'tool', results: [{ id, name, output }] }.
 * - `mode`: one of MODES. Leave it out for the default of the model. `modesOf(model)` says which ones a model has.
 * `listModels(key)` returns records as described at `describe`.
 * It fails with an error whose `kind` is one of FAILURES. Messages of a provider can repeat a key or a prompt,
 * so they never leave this file.
 */

/** How long a model thinks. The names of the providers are the same, except for 'normal'. */
export const MODES = ['minimal', 'low', 'normal', 'high', 'xhigh', 'max'];
const BASIC_MODES = ['low', 'normal', 'high'];
const ONE_MODE = ['normal'];
const effortOf = (mode) => (mode === 'normal' ? 'medium' : mode);
const LIST_MS = 15_000;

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

async function request(url, headers, body, timeoutMs) {
  let response, answer;
  try {
    response = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs)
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
  if (response.ok && answer && !error) return { answer, headers: response.headers };
  const status = response.ok ? Number(error?.code) || 502 : response.status;
  throw providerError(kindOf(status, error), { status, retryAfter: response.headers.get('Retry-After') });
}

/** What an app-wide limit leaves of the answer, for providers that count reserved tokens too. */
export const answerTokens = (provider, wanted) => Math.min(wanted, AI_PROVIDERS[provider].maxTokens || wanted);

const isWebAddress = (url) => URL.canParse(url) && /^https?:$/.test(new URL(url).protocol);
const toSources = (pages) => [...new Map(pages.filter(({ url }) => isWebAddress(url)).map(({ url, title }) => [url, { url, title: title || new URL(url).hostname }])).values()].slice(0, 12);

/**
 * A model as the provider describes it. `null` means that the provider does not say, and the page shows it like that.
 * `context` and `maxOutput` are tokens, `price` is { input, output } in USD for a million tokens, `inputs` such as
 * ['text', 'image'], `created` and `expires` are dates.
 */
const describe = (id, values) => ({
  id, label: id, description: null, created: null, expires: null, context: null, maxOutput: null, inputs: null, tools: null, structured: null, reasoning: null, price: null, modes: ONE_MODE, ...values
});
function requireList(models) {
  if (!Array.isArray(models)) throw providerError('unavailable', { reason: 'no list of models' });
  return models;
}
const dayOf = (seconds) => (Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString().slice(0, 10) : null);

// ─── Google Gemini ──────────────────────────────────────────────────────────
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models';
// Google reports whether a model thinks, but not its levels. They are from ai.google.dev/gemini-api/docs/thinking (December
// 2026). A level that is wrong here is refused by the test before it is saved.
const GEMINI_MODES = [
  [/helium/, ['minimal', ...BASIC_MODES, 'xhigh']],
  [/^gemini-4-(neon|hydrogen)/, [...BASIC_MODES, 'xhigh']],
  [/^gemini-(3\.6-flash|3\.5-flash-lite|3\.1-flash-lite|3-flash)/, ['minimal', ...BASIC_MODES]],
  [/^gemini-3-pro-preview/, ONE_MODE],
  [/^gemini-([3-9]|flash|pro)/, BASIC_MODES]
];
const geminiModes = (model) => GEMINI_MODES.find(([pattern]) => pattern.test(model))?.[1] || ONE_MODE;

const toGeminiTurn = ({ role, text, raw, results }) => {
  if (raw) return raw; // with its thought signatures, which the next request must repeat
  if (role === 'tool') return { role: 'user', parts: results.map(({ id, name, output }) => ({ functionResponse: { id, name, response: { result: output } } })) };
  return { role: role === 'assistant' ? 'model' : 'user', parts: [{ text }] };
};

async function askGemini({ model, key, prompt, turns, system, temperature, maxTokens, json, schema, pdf, mode, tools, toolChoice, webSearch, timeoutMs }) {
  const contents = turns ? turns.map(toGeminiTurn) : [{ role: 'user', parts: [{ text: prompt }] }];
  if (pdf) contents[0].parts.unshift({ inline_data: { mime_type: 'application/pdf', data: pdf.toString('base64') } });
  const { answer } = await request(`${GEMINI_URL}/${encodeURIComponent(model)}:generateContent`, { 'x-goog-api-key': key }, {
    ...(system && { systemInstruction: { parts: [{ text: system }] } }),
    contents,
    ...(webSearch && { tools: [{ google_search: {} }] }),
    ...(tools && { tools: [{ functionDeclarations: tools }], ...(toolChoice && { toolConfig: { functionCallingConfig: { mode: toolChoice.toUpperCase() } } }) }),
    generationConfig: {
      temperature,
      maxOutputTokens: maxTokens,
      ...(mode && geminiModes(model).length > 1 && { thinkingConfig: { thinkingLevel: effortOf(mode) } }),
      ...(schema && { responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema } } }),
      ...(json && !schema && { responseMimeType: 'application/json' })
    }
  }, timeoutMs);
  const candidate = answer.candidates?.[0];
  const parts = candidate?.content?.parts || [];
  const { promptTokenCount, totalTokenCount } = answer.usageMetadata || {};
  return {
    text: parts.map((part) => (part.thought ? '' : part.text || '')).join(''),
    toolCalls: parts.filter((part) => part.functionCall).map(({ functionCall: { id, name, args } }) => ({ id, name, input: args || {} })),
    raw: candidate?.content,
    searches: candidate?.groundingMetadata?.webSearchQueries || [],
    sources: toSources((candidate?.groundingMetadata?.groundingChunks || []).map(({ web }) => ({ url: web?.uri, title: web?.title }))),
    inputTokens: promptTokenCount ?? null,
    outputTokens: totalTokenCount === undefined ? null : totalTokenCount - (promptTokenCount || 0) // with the tokens for thinking
  };
}

async function listGeminiModels(key) {
  const { answer } = await request(`${GEMINI_URL}?pageSize=1000`, { 'x-goog-api-key': key }, null, LIST_MS);
  return requireList(answer.models)
    .filter(({ name, supportedGenerationMethods: methods }) => methods?.includes('generateContent')
      && /^models\/gem(ini|ma)-/.test(name) && !/tts|image|banana|transcribe|robotics|computer-use|omni|customtools/.test(name))
    .map(({ name, displayName, description, inputTokenLimit, outputTokenLimit, thinking }) => {
      const id = name.slice('models/'.length);
      return describe(id, { label: displayName || id, description: description?.slice(0, 240) || null, context: inputTokenLimit ?? null, maxOutput: outputTokenLimit ?? null, reasoning: thinking ?? null, modes: geminiModes(id) });
    });
}

// ─── OpenAI-compatible services ─────────────────────────────────────────────
function toOpenAiMessages({ role, text, raw, results }) {
  if (raw) return [raw];
  if (role === 'tool') return results.map(({ id, name, output }) => ({ role: 'tool', tool_call_id: id, name, content: JSON.stringify(output) }));
  return [{ role, content: text }];
}

function readInput(text) {
  try {
    return JSON.parse(text || '{}');
  } catch {
    return null; // the tool answers that its input could not be read
  }
}

/** Asks a service with an OpenAI-compatible API. `extra` adds the fields only this service knows, `readQuota` reads its headers. */
const openAiApi = (url, extra = () => ({}), readQuota = () => null) => async (input) => {
  const { model, key, prompt, turns, system, temperature, json, schema, tools, toolChoice, timeoutMs } = input;
  const format = schema ? { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema } } : json && { type: 'json_object' };
  const { answer, headers } = await request(url, { Authorization: `Bearer ${key}` }, {
    model,
    messages: [...(system ? [{ role: 'system', content: system }] : []), ...(turns ? turns.flatMap(toOpenAiMessages) : [{ role: 'user', content: prompt }])],
    temperature,
    ...(format && { response_format: format }),
    ...(tools && { tools: tools.map((tool) => ({ type: 'function', function: tool })), tool_choice: toolChoice || 'auto' }),
    ...extra(input)
  }, timeoutMs);
  const message = answer.choices?.[0]?.message || {};
  const cited = (message.annotations || []).map(({ url_citation: page }) => page || {});
  const found = (message.executed_tools || []).flatMap(({ search_results: pages }) => pages?.results || []);
  return {
    text: message.content || '',
    toolCalls: (message.tool_calls || []).map(({ id, function: call }) => ({ id, name: call.name, input: readInput(call.arguments) })),
    raw: { role: 'assistant', content: message.content || '', ...(message.tool_calls && { tool_calls: message.tool_calls }) },
    sources: toSources([...cited, ...found]),
    inputTokens: answer.usage?.prompt_tokens ?? null,
    outputTokens: answer.usage?.completion_tokens ?? null,
    cost: answer.usage?.cost ?? null,
    quota: readQuota(headers)
  };
};

// ─── Groq ───────────────────────────────────────────────────────────────────
const GROQ_URL = 'https://api.groq.com/openai/v1';
// From console.groq.com/docs/reasoning (December 2026). Others answer reasoning_effort with 400.
const GROQ_MODES = { 'openai/gpt-oss-20b': BASIC_MODES, 'openai/gpt-oss-120b': BASIC_MODES, 'qwen/qwen3.8-27b': BASIC_MODES, 'meta-models/muse-spark-open': [...BASIC_MODES, 'xhigh'] };
const groqModes = (model) => (Object.hasOwn(GROQ_MODES, model) ? GROQ_MODES[model] : ONE_MODE);

function readGroqQuota(headers) {
  const read = (name, id) => {
    const [limit, remaining] = ['limit', 'remaining'].map((part) => headers.get(`x-ratelimit-${part}-${id}`));
    return limit === null || remaining === null ? null : { name, limit: Number(limit), remaining: Number(remaining), resetsIn: headers.get(`x-ratelimit-reset-${id}`) };
  };
  const quota = [read('Requests today', 'requests'), read('Tokens this minute', 'tokens')].filter(Boolean);
  return quota.length ? quota : null;
}

async function listGroqModels(key) {
  const { answer } = await request(`${GROQ_URL}/models`, { Authorization: `Bearer ${key}` }, null, LIST_MS);
  return requireList(answer.data).filter(({ id, active }) => active !== false && !/whisper|guard|tts|orpheus|compound/i.test(id))
    .map(({ id, created, context_window: context, max_completion_tokens: maxOutput }) => describe(id, {
      created: dayOf(created), context: context ?? null, maxOutput: maxOutput ?? null,
      tools: true, // Groq: "All models hosted on Groq support tool use"
      modes: groqModes(id)
    })).sort((a, b) => a.id.localeCompare(b.id));
}

// ─── OpenRouter ─────────────────────────────────────────────────────────────
const OPENROUTER_URL = 'https://openrouter.ai/api/v1';
const OPENROUTER_ROUTERS = [
  describe('openrouter/free', { label: 'Free models (chosen by OpenRouter)', price: { input: 0, output: 0 }, tools: true }),
  describe('openrouter/auto', { label: 'Best model for each question (uses credits)', tools: true })
];

/** 'normal' leaves the effort to the model, so every model has it. */
function openRouterModes(known, reasoning) {
  if (!known.includes('reasoning')) return ONE_MODE;
  const efforts = reasoning?.supported_efforts;
  return efforts ? MODES.filter((mode) => mode === 'normal' || efforts.includes(mode)) : BASIC_MODES;
}

/** USD for a million tokens. OpenRouter writes -1 when the price depends on the model it picks. */
function priceOf({ prompt, completion } = {}) {
  const [input, output] = [prompt, completion].map((value) => (value === undefined ? NaN : Math.round(Number(value) * 1e12) / 1e6));
  return input >= 0 && output >= 0 ? { input, output } : null;
}

async function listOpenRouterModels(key) {
  const { answer } = await request(`${OPENROUTER_URL}/models${key ? '/user' : ''}`, key ? { Authorization: `Bearer ${key}` } : {}, null, LIST_MS);
  const models = requireList(answer.data)
    .filter(({ id, architecture }) => architecture?.output_modalities?.includes('text') && !id.startsWith('openrouter/'))
    .map(({ id, name, description, created, expiration_date: expires, context_length: context, top_provider: top, architecture, pricing, reasoning, supported_parameters: known = [] }) => describe(id, {
      label: name || id, description: description?.slice(0, 240) || null, created: dayOf(created), expires: expires || null, context: context ?? null, maxOutput: top?.max_completion_tokens ?? null,
      inputs: architecture.input_modalities || null, price: priceOf(pricing), tools: known.includes('tools'), structured: known.includes('structured_outputs'), reasoning: known.includes('reasoning'), modes: openRouterModes(known, reasoning)
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return [...OPENROUTER_ROUTERS, ...models];
}

async function getOpenRouterQuota(key) {
  const { answer: { data } } = await request(`${OPENROUTER_URL}/key`, { Authorization: `Bearer ${key}` }, null, LIST_MS);
  const free = data.free_model_daily_requests;
  const quota = [
    typeof data.limit === 'number' && { name: 'Credits of this key (USD)', limit: data.limit, remaining: data.limit_remaining, resetsIn: data.limit_reset },
    typeof free?.limit === 'number' && { name: 'Free requests today', limit: free.limit, remaining: Math.max(0, free.remaining ?? free.limit - free.used) }
  ].filter(Boolean);
  return quota.length ? quota : null;
}

/** `defaultModel` is used until someone chooses another one from `listModels`, which asks the provider itself. */
export const AI_PROVIDERS = {
  gemini: {
    name: 'Google Gemini',
    keyPage: 'https://aistudio.google.com/api-keys',
    defaultModel: describe('gemini-3.5-flash-lite', { label: 'Gemini 3.5 Flash-Lite', modes: geminiModes('gemini-3.5-flash-lite') }),
    readsPdf: true,
    quotaNote: 'Google does not tell apps how much of your limit is left. You can see it in Google AI Studio.',
    modesOf: geminiModes,
    ask: askGemini,
    listModels: listGeminiModels
  },
  groq: {
    name: 'Groq',
    keyPage: 'https://console.groq.com/keys',
    defaultModel: describe('openai/gpt-oss-120b', { tools: true, modes: BASIC_MODES }),
    searchModel: 'openai/gpt-oss-120b', // only the gpt-oss models can search the web
    modesOf: groqModes,
    maxTokens: 3000, // counts against the limit per minute, even when it is not used
    ask: openAiApi(`${GROQ_URL}/chat/completions`, ({ model, maxTokens, mode, webSearch }) => ({
      max_completion_tokens: maxTokens,
      ...(mode && groqModes(model).length > 1 && { reasoning_effort: effortOf(mode) }),
      // Groq recommends 'low' here, because more effort opens many more pages.
      ...(webSearch && { tools: [{ type: 'browser_search' }], tool_choice: 'required', reasoning_effort: 'low' })
    }), readGroqQuota),
    listModels: listGroqModels
  },
  openrouter: {
    name: 'OpenRouter',
    keyPage: 'https://openrouter.ai/settings/keys',
    defaultModel: OPENROUTER_ROUTERS[0],
    modesOf: () => BASIC_MODES, // when its list is not known; OpenRouter ignores the setting for models without it
    hasPublicList: true,
    ask: openAiApi(`${OPENROUTER_URL}/chat/completions`, ({ maxTokens, mode, webSearch }) => ({
      max_tokens: maxTokens,
      ...(mode && mode !== 'normal' && { reasoning: { effort: mode } }), // 'normal' is the default of the model
      ...(webSearch && { tools: [{ type: 'openrouter:web_search', parameters: { max_results: 5 } }] })
    })),
    listModels: listOpenRouterModels,
    getQuota: getOpenRouterQuota
  }
};
