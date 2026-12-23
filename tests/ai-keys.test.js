import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { query } from '../server/db.js';
import { decryptKey, encryptKey } from '../server/services/aiKeyCipher.js';
import { pdfWith } from './helpers/resumeFiles.js';
import { authHeaders, startTestApi } from './helpers/testApi.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const SECRET = 'test-only-secret-with-more-than-32-characters';
const ENV = ['AI_KEYS_SECRET', 'GEMINI_API_KEY', 'GEMINI_API_KEY_FOUNDER', 'GEMINI_API_KEY_ADMIN', 'GEMINI_API_KEY_ADVISOR', 'GEMINI_API_KEY_MEMBER', 'GROQ_API_KEY'];
const KEYS = { gemini: 'AIza-personal-gemini-key-GEM1', groq: 'gsk_personal-groq-key-GRQ1', openrouter: 'sk-or-v1-personal-router-key-ORT1' };
const HOSTS = { 'generativelanguage.googleapis.com': 'gemini', 'api.groq.com': 'groq', 'openrouter.ai': 'openrouter' };

const savedEnv = ENV.map((name) => process.env[name]);
let database, api, restoreFetch, printed, restoreConsole;
let calls; // every request a provider got: { provider, key, model, body }
let answers; // provider -> function that returns a Response
let person = 0;

const newPerson = (role = 'MEMBER') => database.createUser(`Key Person ${++person}`, role);
const says = (text) => (provider) => Response.json(provider === 'gemini'
  ? { candidates: [{ content: { parts: [{ text }] } }] } : { choices: [{ message: { content: text } }] });
const fails = (status, error = {}, headers) => () => Response.json({ error: { message: `details about ${KEYS.groq}`, ...error } }, { status, headers });
const offline = () => { throw new TypeError('fetch failed'); };

const list = async (user) => (await api.request(user, 'GET', '/api/v1/ai/keys')).body;
const add = (user, provider, body) => api.request(user, 'POST', '/api/v1/ai/keys', { provider, key: KEYS[provider], ...body });
const change = (user, id, body) => api.request(user, 'PATCH', `/api/v1/ai/keys/${id}`, body);
const choose = (user, preferred, fallback) => api.request(user, 'PUT', '/api/v1/ai/preferences', { preferred, fallback });
/** Adds a key and returns its id. */
const newKey = async (user, provider, body) => {
  const { status, body: { savedKey, error } } = await add(user, provider, body);
  assert.equal(status, 200, error);
  return savedKey;
};
const generate = (user) => api.request(user, 'POST', '/api/v1/ai/generate', { prompt: 'Hello', systemInstruction: 'Be brief' });
const keyOf = async (user, wanted) => (await list(user)).keys.find(({ id, provider }) => [id, provider].includes(wanted));
const usageOf = async (user) => (await api.request(user, 'GET', '/api/v1/ai/usage')).body;
const usedKeys = () => calls.map(({ key }) => key);

before(async () => {
  database = await useTestDatabase();
  api = await startTestApi();
  const inner = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.startsWith('/storage/v1/')) return new Response(pdfWith(['Ann K', 'B.Tech, IIT Madras']));
    const provider = HOSTS[url.hostname];
    if (!provider) return inner(input, init);
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push({
      provider, body, url: url.href, method: init.method,
      key: init.headers['x-goog-api-key'] || init.headers.Authorization.replace('Bearer ', ''),
      model: body.model || url.pathname.match(/models\/(.+):generateContent$/)?.[1]
    });
    return answers[provider](provider, url, init);
  };
  restoreFetch = () => { globalThis.fetch = inner; };
});

after(async () => {
  restoreFetch();
  await api.close();
  ENV.forEach((name, index) => (savedEnv[index] === undefined ? delete process.env[name] : (process.env[name] = savedEnv[index])));
});

beforeEach(() => {
  for (const name of ENV) process.env[name] = `workspace-${name}`;
  process.env.AI_KEYS_SECRET = SECRET;
  calls = [];
  answers = { gemini: says('from gemini'), groq: says('from groq'), openrouter: says('from openrouter') };
  printed = [];
  const { error, log, warn } = console;
  for (const name of ['error', 'log', 'warn']) console[name] = (...args) => printed.push(args.join(' '));
  restoreConsole = () => Object.assign(console, { error, log, warn });
});

afterEach(() => {
  restoreConsole();
  for (const key of Object.values(KEYS)) assert.ok(!printed.join('\n').includes(key), 'a key was logged');
});

describe('Encryption of AI keys', () => {
  const owner = { profileId: 'person-a', provider: 'groq' };

  it('gives the key back only for the same person and provider', () => {
    const stored = encryptKey(KEYS.groq, owner);
    assert.ok(!stored.includes(KEYS.groq));
    assert.notEqual(stored, encryptKey(KEYS.groq, owner));
    assert.equal(decryptKey(stored, owner), KEYS.groq);
    assert.throws(() => decryptKey(stored, { ...owner, profileId: 'person-b' }));
    assert.throws(() => decryptKey(stored, { ...owner, provider: 'gemini' }));
  });

  it('refuses changed text, another secret and a secret that is missing or short', () => {
    const stored = encryptKey(KEYS.groq, owner);
    const parts = stored.split('.');
    parts[3] = (parts[3][0] === 'A' ? 'B' : 'A') + parts[3].slice(1);
    assert.throws(() => decryptKey(parts.join('.'), owner));
    process.env.AI_KEYS_SECRET = `${SECRET}-changed`;
    assert.throws(() => decryptKey(stored, owner));
    process.env.AI_KEYS_SECRET = 'short';
    assert.throws(() => encryptKey(KEYS.groq, owner), /not set up/);
  });
});

describe('The table of AI keys', () => {
  it('cannot be read or changed by any browser client, not even by its owner', async () => {
    const ann = await newPerson();
    const founder = await newPerson('FOUNDER');
    await newKey(ann, 'groq');
    for (const user of [ann, founder, null]) {
      for (const sql of ['SELECT * FROM public.ai_keys', 'SELECT encrypted_key FROM public.ai_keys', 'DELETE FROM public.ai_keys', "UPDATE public.ai_keys SET status = 'connected'",
        `INSERT INTO public.ai_keys (profile_id, provider, encrypted_key, last_four, model) VALUES ('${ann.id}', 'gemini', 'x', 'abcd', 'm')`,
        'SELECT * FROM public.ai_usage', 'DELETE FROM public.ai_usage', 'SELECT * FROM public.system_issues', 'DELETE FROM public.system_issues']) {
        await assert.rejects(database.as(user, sql), /permission denied/);
      }
    }
    for (const table of ['ai_keys', 'ai_usage', 'system_issues']) {
      const { rows } = await query("SELECT relrowsecurity, has_table_privilege('service_role', oid, 'SELECT') AS service FROM pg_class WHERE oid = $1::regclass", [`public.${table}`]);
      assert.deepEqual(rows[0], { relrowsecurity: true, service: false });
    }
  });

  it('does not let a browser client choose the AI of someone', async () => {
    const ann = await newPerson();
    await assert.rejects(database.as(ann, `INSERT INTO public.user_settings (profile_id, ai_provider) VALUES ('${ann.id}', 'own')`), /permission denied/);
    await database.as(ann, `INSERT INTO public.user_settings (profile_id, theme) VALUES ('${ann.id}', 'dark')`);
    const id = await newKey(ann, 'groq');
    await choose(ann, id, 'none');
    assert.deepEqual((await query('SELECT theme, ai_key_id FROM public.user_settings WHERE profile_id = $1', [ann.id])).rows, [{ theme: 'dark', ai_key_id: id }]);
  });

  it('loses the keys and the usage of a deleted person', async () => {
    const ann = await newPerson();
    await newKey(ann, 'groq');
    await query('DELETE FROM public.profiles WHERE id = $1', [ann.id]);
    for (const table of ['ai_keys', 'ai_usage']) assert.equal((await query(`SELECT 1 FROM public.${table} WHERE profile_id = $1`, [ann.id])).rows.length, 0);
  });
});

describe('Managing personal AI keys', () => {
  it('lets every role add a key for every provider and shows only its last four characters', async () => {
    for (const role of ['FOUNDER', 'ADMIN', 'FOUNDING_ADVISOR', 'MEMBER']) {
      const user = await newPerson(role);
      const empty = await list(user);
      assert.deepEqual([empty.keys, empty.preferred, empty.fallback, empty.providers.map(({ id }) => id)], [[], 'workspace', 'all', ['gemini', 'groq', 'openrouter']]);
      for (const [provider, key] of Object.entries(KEYS)) {
        const { status, body } = await add(user, provider, { key: ` ${key} ` });
        assert.equal(status, 200, body.error);
        const shown = body.keys.find(({ id }) => id === body.savedKey);
        const { name, defaultModel } = body.providers.find(({ id }) => id === provider);
        assert.deepEqual([shown.lastFour, shown.status, shown.model, shown.label, shown.mode, shown.isEnabled], [key.slice(-4), 'connected', defaultModel.id, name, 'normal', true]);
        assert.ok(!JSON.stringify([body, await list(user)]).includes(key));
      }
      const { rows } = await query('SELECT * FROM public.ai_keys WHERE profile_id = $1', [user.id]);
      assert.equal(rows.length, 3);
      for (const key of Object.values(KEYS)) assert.ok(!JSON.stringify(rows).includes(key));
    }
  });

  it('keeps several keys of one provider apart', async () => {
    const ann = await newPerson();
    const first = await newKey(ann, 'groq');
    const second = await newKey(ann, 'groq', { key: 'gsk_a-second-groq-key-GRQ2', label: 'College account', model: 'openai/gpt-oss-20b', mode: 'high' });
    const third = await newKey(ann, 'groq', { key: 'gsk_a-third-groq-key-GRQ3' });
    assert.deepEqual((await list(ann)).keys.map(({ id, label, lastFour, mode }) => [id, label, lastFour, mode]),
      [[first, 'Groq', 'GRQ1', 'normal'], [second, 'College account', 'GRQ2', 'high'], [third, 'Groq 3', 'GRQ3', 'normal']]);
    await choose(ann, second, 'none');
    calls = [];
    await generate(ann);
    assert.deepEqual([usedKeys(), calls[0].model, calls[0].body.reasoning_effort], [['gsk_a-second-groq-key-GRQ2'], 'openai/gpt-oss-20b', 'high']);
  });

  it('is closed to visitors and deactivated accounts', async () => {
    const gone = await newPerson();
    const id = await newKey(gone, 'groq');
    await database.as(await newPerson('FOUNDER'), 'UPDATE public.profiles SET is_active = false WHERE id = $1', [gone.id]);
    calls = [];
    for (const [user, expected] of [[null, 401], [gone, 403]]) {
      for (const [method, path, body] of [['GET', 'keys'], ['POST', 'keys', { provider: 'groq', key: KEYS.groq }], ['PATCH', `keys/${id}`, { label: 'x' }], ['POST', `keys/${id}/test`], ['DELETE', `keys/${id}`], ['GET', 'usage'],
        ['POST', 'models', { keyId: id }], ['PUT', 'preferences', { preferred: 'workspace', fallback: 'none' }], ['POST', 'generate', { prompt: 'Hi' }],
        ['POST', 'copilot', { messages: [{ role: 'user', text: 'Hi' }] }], ['POST', 'research', { question: 'Hi' }]]) {
        assert.equal((await api.request(user, method, `/api/v1/ai/${path}`, body)).status, expected, `${method} ${path}`);
      }
    }
    assert.equal(calls.length, 0);
    assert.equal((await query('SELECT 1 FROM public.ai_keys WHERE profile_id = $1', [gone.id])).rows.length, 1);
  });

  it('never shows, tests, changes, removes or uses the key of another person', async () => {
    const [ann, ben] = [await newPerson(), await newPerson('FOUNDER')];
    const id = await newKey(ann, 'groq');
    calls = [];
    assert.deepEqual((await list(ben)).keys, []);
    for (const [method, path, body] of [['POST', `keys/${id}/test`, { profile_id: ann.id }], ['DELETE', `keys/${id}`, { profile_id: ann.id }], ['PATCH', `keys/${id}`, { label: 'Mine' }],
      ['PATCH', `keys/${id}`, { key: KEYS.groq }], ['POST', 'models', { keyId: id }]]) {
      assert.equal((await api.request(ben, method, `/api/v1/ai/${path}`, body)).status, 404, `${method} ${path}`);
    }
    assert.equal((await choose(ben, id, 'none')).status, 400);
    assert.equal(calls.length, 0);
    assert.equal((await generate(ben)).status, 200);
    assert.deepEqual(usedKeys(), ['workspace-GEMINI_API_KEY_FOUNDER']);
    // Even a choice that points at the key of someone else is not followed.
    await query("INSERT INTO public.user_settings (profile_id, ai_provider, ai_key_id) VALUES ($1, 'own', $2) ON CONFLICT (profile_id) DO UPDATE SET ai_provider = 'own', ai_key_id = $2", [ben.id, id]);
    calls = [];
    await generate(ben);
    assert.deepEqual(usedKeys(), ['workspace-GEMINI_API_KEY_FOUNDER']);
    assert.deepEqual([(await keyOf(ann, id)).lastFour, (await keyOf(ann, id)).label], ['GRQ1', 'Groq']);
    assert.equal((await usageOf(ben)).models.some(({ provider }) => provider === 'groq'), false);
  });

  it('does not save a key the provider refuses and says why', async () => {
    const ann = await newPerson();
    for (const [provider, answer, status, message] of [
      ['gemini', fails(400, { status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] }), 422, /Google Gemini did not accept your API key/],
      ['gemini', fails(401), 422, /did not accept your API key/],
      ['groq', fails(401), 422, /Groq did not accept your API key/],
      ['openrouter', fails(401), 422, /OpenRouter did not accept your API key/],
      ['groq', fails(403), 422, /allowed to use/],
      ['groq', fails(404), 422, /openai\/gpt-oss-120b/],
      ['groq', fails(503), 502, /Groq is not available/],
      ['groq', offline, 502, /Groq is not available/]
    ]) {
      answers[provider] = answer;
      const { status: code, body } = await add(ann, provider);
      assert.equal(code, status, body.error);
      assert.match(body.error, message);
      assert.doesNotMatch(body.error, /details about/);
      assert.deepEqual((await list(ann)).keys, []);
    }
  });

  it('refuses unknown providers and unusable values without asking a provider', async () => {
    const ann = await newPerson();
    for (const [provider, body, status] of [['constructor', {}, 404], ['openai', { key: KEYS.groq }, 404], [{ a: 1 }, { key: KEYS.groq }, 404], ['groq', { key: undefined }, 400], ['groq', { key: 'short' }, 400],
      ['groq', { key: `${KEYS.groq}\nX: y` }, 400], ['groq', { key: { a: 1 } }, 400], ['groq', { key: 'x'.repeat(600) }, 400], ['groq', { model: 'no spaces allowed' }, 400],
      ['groq', { label: ' ' }, 400], ['groq', { label: 'x'.repeat(41) }, 400], ['groq', { mode: 'turbo' }, 400]]) {
      assert.equal((await add(ann, provider, body)).status, status, JSON.stringify([provider, body]));
    }
    assert.equal((await change(ann, 'not-an-id', { label: 'x' })).status, 404);
    assert.equal(calls.length, 0);
  });

  it('allows a limited number of keys', async () => {
    const ann = await newPerson();
    for (let n = 0; n < 10; n += 1) await newKey(ann, 'groq');
    const { status, body } = await add(ann, 'groq');
    assert.equal(status, 400);
    assert.match(body.error, /10 keys/);
  });

  it('replaces a key, and changes the model without asking for the key again', async () => {
    const ann = await newPerson();
    const id = await newKey(ann, 'groq');
    assert.equal((await change(ann, id, { model: 'openai/gpt-oss-20b' })).status, 200);
    assert.deepEqual([calls.at(-1).key, calls.at(-1).model], [KEYS.groq, 'openai/gpt-oss-20b']);
    await change(ann, id, { key: 'gsk_a-replacement-key-NEW2' });
    const { lastFour, model } = await keyOf(ann, id);
    assert.deepEqual([lastFour, model], ['NEW2', 'openai/gpt-oss-20b']);
    answers.groq = fails(401);
    assert.equal((await change(ann, id, { key: KEYS.groq })).status, 422);
    assert.equal((await keyOf(ann, id)).lastFour, 'NEW2');
  });

  it('renames a key and switches it off without asking the provider', async () => {
    const ann = await newPerson();
    const [groq, gemini] = [await newKey(ann, 'groq'), await newKey(ann, 'gemini')];
    calls = [];
    const { body } = await change(ann, groq, { label: ' Work ', isEnabled: false });
    assert.deepEqual([body.keys[0].label, body.keys[0].isEnabled, body.preferred, calls.length], ['Work', false, gemini, 0]);
    await generate(ann);
    assert.deepEqual(usedKeys(), [KEYS.gemini]);
    assert.equal((await choose(ann, groq, 'none')).status, 400);
    await change(ann, groq, { isEnabled: true });
    assert.equal((await list(ann)).preferred, groq);
  });

  it('uses a mode only for models that have it', async () => {
    const ann = await newPerson();
    const id = await newKey(ann, 'groq', { mode: 'high' });
    assert.equal(calls.at(-1).body.reasoning_effort, 'high');
    const { body } = await change(ann, id, { model: 'llama-3.3-70b-versatile' });
    assert.deepEqual([body.keys[0].mode, body.keys[0].modes, calls.at(-1).body.reasoning_effort], ['normal', ['normal'], undefined]);
    const gemini = await newKey(ann, 'gemini', { mode: 'low' });
    assert.deepEqual(calls.at(-1).body.generationConfig.thinkingConfig, { thinkingLevel: 'low' });
    await change(ann, gemini, { model: 'gemini-2.5-pro' });
    assert.equal(calls.at(-1).body.generationConfig.thinkingConfig, undefined);
    await newKey(ann, 'openrouter', { mode: 'high' });
    assert.deepEqual(calls.findLast(({ body: sent }) => sent.messages && sent.max_tokens).body.reasoning, { effort: 'high' });
  });

  it('keeps a key whose limit is reached and shows that status', async () => {
    const ann = await newPerson();
    answers.openrouter = fails(402);
    const id = await newKey(ann, 'openrouter');
    assert.equal((await keyOf(ann, id)).status, 'limited');
  });

  it('tests a saved key and remembers the result', async () => {
    const ann = await newPerson();
    const id = await newKey(ann, 'openrouter');
    // OpenRouter can report a failure of the model with status 200.
    for (const [answer, code, status] of [[fails(401), 422, 'invalid'], [fails(429), 429, 'limited'], [fails(502), 502, 'unavailable'],
      [() => Response.json({ error: { code: 429, message: 'x' } }), 429, 'limited'], [() => Response.json({ choices: [{ error: { code: 502 } }] }), 502, 'unavailable'], [says('OK'), 200, 'connected']]) {
      answers.openrouter = answer;
      assert.equal((await api.request(ann, 'POST', `/api/v1/ai/keys/${id}/test`)).status, code);
      assert.equal((await keyOf(ann, id)).status, status);
    }
  });

  it('removes a key and stops using it', async () => {
    const ann = await newPerson();
    const [groq, gemini] = [await newKey(ann, 'groq'), await newKey(ann, 'gemini')];
    await choose(ann, groq, 'keys');
    const { status, body } = await api.request(ann, 'DELETE', `/api/v1/ai/keys/${groq}`);
    assert.deepEqual([status, body.preferred, body.fallback], [200, gemini, 'keys']);
    assert.equal((await api.request(ann, 'DELETE', `/api/v1/ai/keys/${gemini}`)).body.preferred, 'workspace');
    assert.equal((await query('SELECT 1 FROM public.ai_keys WHERE profile_id = $1', [ann.id])).rows.length, 0);
    calls = [];
    await generate(ann);
    assert.deepEqual(usedKeys(), ['workspace-GEMINI_API_KEY_MEMBER']);
  });

  it('says when the server has no secret, while the workspace AI keeps working', async () => {
    const ann = await newPerson();
    process.env.AI_KEYS_SECRET = 'short';
    assert.equal((await list(ann)).available, false);
    const { status, body } = await add(ann, 'groq');
    assert.equal(status, 503);
    assert.match(body.error, /not set up/);
    assert.equal((await generate(ann)).body.text, 'from gemini');
  });

  it('does not repeat an unreadable request in the answer or the log', async () => {
    const ann = await newPerson();
    const response = await fetch(`${api.baseUrl}/api/v1/ai/keys`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders(ann) }, body: KEYS.groq });
    assert.equal(response.status, 400);
    assert.doesNotMatch(await response.text(), /gsk_/);
    assert.doesNotMatch(printed.join('\n'), /gsk_/);
  });
});

describe('Models and limits from the provider', () => {
  const LISTS = {
    gemini: { models: [{ name: 'models/gemini-9-flash', displayName: 'Gemini 9 Flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-9-flash-tts', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/text-embedding', supportedGenerationMethods: ['embedContent'] }, { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] }] },
    groq: { data: [{ id: 'openai/gpt-oss-120b', active: true }, { id: 'whisper-large-v3', active: true }, { id: 'llama-old', active: false }, { id: 'llama-new', active: true }] },
    openrouter: { data: [{ id: 'maker/thinks', name: 'Thinks', supported_parameters: ['tools', 'reasoning'], architecture: { output_modalities: ['text'] } }, { id: 'maker/draws', supported_parameters: ['tools'], architecture: { output_modalities: ['image'] } },
      { id: 'maker/chat', name: 'Chat', supported_parameters: ['temperature'], architecture: { output_modalities: ['text'] } }] }
  };

  it('lists what the provider offers now, for a new key and for a saved one', async () => {
    const ann = await newPerson();
    const ids = { gemini: await newKey(ann, 'gemini'), groq: await newKey(ann, 'groq'), openrouter: await newKey(ann, 'openrouter') };
    const expected = {
      gemini: [['gemini-9-flash', 3], ['gemini-2.5-pro', 1]], groq: [['llama-new', 1], ['openai/gpt-oss-120b', 3]],
      openrouter: [['openrouter/free', 1], ['openrouter/auto', 1], ['maker/chat', 1], ['maker/thinks', 3]]
    };
    for (const provider of Object.keys(KEYS)) {
      answers[provider] = () => Response.json(LISTS[provider]);
      for (const body of [{ provider, key: KEYS[provider] }, { keyId: ids[provider] }]) {
        calls = [];
        const { status, body: { models, error } } = await api.request(ann, 'POST', '/api/v1/ai/models', body);
        assert.equal(status, 200, error);
        assert.deepEqual(models.map(({ id, modes }) => [id, modes.length]), expected[provider]);
        assert.deepEqual([usedKeys(), calls[0].method], [[KEYS[provider]], 'GET']);
      }
    }
    answers.groq = fails(401);
    assert.match((await api.request(ann, 'POST', '/api/v1/ai/models', { provider: 'groq', key: KEYS.groq })).body.error, /did not accept/);
  });

  it('shows only the limits a provider reported', async () => {
    const ann = await newPerson();
    answers.groq = (provider) => {
      const response = says('OK')(provider);
      for (const [name, value] of Object.entries({ 'limit-requests': '1000', 'remaining-requests': '990', 'reset-requests': '2m', 'limit-tokens': '8000', 'remaining-tokens': '7900' })) response.headers.set(`x-ratelimit-${name}`, value);
      return response;
    };
    const free = { limit: 50, used: 60, remaining: 0 };
    answers.openrouter = (provider, url) => (url.pathname === '/api/v1/key' ? Response.json({ data: { limit: null, free_model_daily_requests: free } }) : says('OK')(provider));
    const [groq, gemini, openrouter] = [await newKey(ann, 'groq'), await newKey(ann, 'gemini'), await newKey(ann, 'openrouter')];
    assert.deepEqual((await keyOf(ann, groq)).quota, [{ name: 'Requests today', limit: 1000, remaining: 990, resetsIn: '2m' }, { name: 'Tokens this minute', limit: 8000, remaining: 7900, resetsIn: null }]);
    assert.equal((await keyOf(ann, gemini)).quota, null);
    assert.deepEqual((await keyOf(ann, openrouter)).quota, [{ name: 'Free requests today', limit: 50, remaining: 0 }]);
    assert.match((await list(ann)).providers[0].quotaNote, /does not tell/);
  });
});

describe('Usage of AI', () => {
  it('counts requests, failures, tokens and reported costs, without the content', async () => {
    const ann = await newPerson();
    answers.openrouter = (provider, url) => (url.pathname === '/api/v1/key' ? Response.json({ data: {} })
      : Response.json({ choices: [{ message: { content: 'secret answer' } }], usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.002 } }));
    const id = await newKey(ann, 'openrouter', { label: 'Paid' });
    await generate(ann);
    answers.openrouter = fails(429);
    await generate(ann);
    const { status, body } = await api.request(ann, 'GET', '/api/v1/ai/usage?timeZone=Asia/Kolkata');
    assert.equal(status, 200, body.error);
    const { requests, failed, limited, inputTokens, outputTokens, costUsd } = body.totals;
    assert.deepEqual([requests, failed, limited, inputTokens, outputTokens, costUsd], [4, 1, 1, 20, 10, 0.004]);
    assert.deepEqual([body.days.length, body.days[0].requests, body.months[0].requests, body.failures], [1, 4, 4, [{ outcome: 'limited', requests: 1 }]]);
    assert.deepEqual(body.models.map((row) => [row.provider, row.isWorkspace, row.keyLabel, row.requests, row.costUsd]), [['openrouter', false, 'Paid', 2, 0.002], ['gemini', true, null, 1, null], ['openrouter', false, null, 1, 0.002]]); // the last is the test before it was saved
    const facts = ({ requests: count, inputTokens: tokens, costUsd: cost }) => [count, tokens, cost];
    assert.deepEqual(body.providers.map((row) => [row.provider, ...facts(row)]), [['openrouter', 3, 20, 0.004], ['gemini', 1, null, null]]);
    assert.deepEqual(body.keys.map((row) => [row.keyLabel, row.isWorkspace, ...facts(row)]), [['Paid', false, 2, 10, 0.002], [null, true, 1, null, null], [null, false, 1, 10, 0.002]]);
    const { rows } = await query('SELECT * FROM public.ai_usage WHERE profile_id = $1', [ann.id]);
    assert.doesNotMatch(JSON.stringify(rows), /secret answer|Hello/);
    assert.equal((await api.request(ann, 'GET', '/api/v1/ai/usage?timeZone=Nowhere')).status, 400);
    await api.request(ann, 'DELETE', `/api/v1/ai/keys/${id}`);
    assert.equal((await usageOf(ann)).totals.requests, 4);
    assert.equal((await usageOf(await newPerson())).totals.requests, 0);
  });
});

describe('Answers with a personal AI key', () => {
  it('uses the shared workspace AI without a personal key', async () => {
    const { body } = await generate(await newPerson());
    assert.deepEqual([body.text, body.notice], ['from gemini', undefined]);
    assert.deepEqual(usedKeys(), ['workspace-GEMINI_API_KEY_MEMBER']);
  });

  it('uses the first key at once, with its model', async () => {
    for (const [provider, key] of Object.entries(KEYS)) {
      const ann = await newPerson();
      await newKey(ann, provider);
      calls = [];
      const { body } = await generate(ann);
      assert.deepEqual([body.text, body.provider, body.model, usedKeys()], [`from ${provider}`, provider, calls[0].model, [key]]);
      assert.match(JSON.stringify(calls[0].body), /Be brief/);
      assert.ok(!calls[0].url.includes(key));
    }
  });

  it('tries the other keys and then the workspace AI, and says why', async () => {
    const ann = await newPerson();
    await newKey(ann, 'groq', { label: 'First' });
    const second = await newKey(ann, 'groq', { key: 'gsk_a-second-groq-key-GRQ2', label: 'Second' });
    await newKey(ann, 'openrouter');
    await choose(ann, second, 'all');
    answers.groq = (provider, url, init) => (init.headers.Authorization.endsWith('GRQ2') ? fails(429)() : says('from the first')(provider));
    calls = [];
    const { body } = await generate(ann);
    assert.deepEqual([body.text, usedKeys()], ['from the first', ['gsk_a-second-groq-key-GRQ2', KEYS.groq]]);
    assert.match(body.notice, /limit of your Groq \(Second\) key.*Groq \(First\) answered instead/);
    assert.equal((await keyOf(ann, second)).status, 'limited');

    answers.groq = fails(401);
    answers.openrouter = fails(503);
    calls = [];
    assert.match((await generate(ann)).body.notice, /workspace AI answered instead/i);
    assert.equal(calls.length, 4);
  });

  it('stays within the fallback that was chosen', async () => {
    const ann = await newPerson();
    const groq = await newKey(ann, 'groq');
    await newKey(ann, 'openrouter');
    for (const [fallback, expected] of [['none', [KEYS.groq]], ['keys', [KEYS.groq, KEYS.openrouter]], ['workspace', [KEYS.groq, 'workspace-GEMINI_API_KEY_MEMBER']]]) {
      answers = { gemini: says('workspace'), groq: fails(401), openrouter: fails(401) };
      await choose(ann, groq, fallback);
      calls = [];
      const { status, body } = await generate(ann);
      assert.deepEqual([status, usedKeys()], [fallback === 'workspace' ? 200 : 422, expected]);
      assert.match(body.error || body.notice, /Groq did not accept your API key/);
    }
    answers.groq = says('works again');
    assert.equal((await generate(ann)).body.text, 'works again');
    assert.equal((await keyOf(ann, groq)).status, 'connected');
  });

  it('uses own keys after the workspace AI when that is chosen', async () => {
    const ann = await newPerson();
    await newKey(ann, 'groq');
    await choose(ann, 'workspace', 'none');
    calls = [];
    assert.equal((await generate(ann)).body.text, 'from gemini');
    assert.deepEqual(usedKeys(), ['workspace-GEMINI_API_KEY_MEMBER']);
    answers.gemini = fails(429);
    assert.equal((await generate(ann)).status, 429);
    await choose(ann, 'workspace', 'keys');
    assert.equal((await generate(ann)).body.text, 'from groq');
  });

  it('still names the reason when the workspace AI cannot answer either', async () => {
    const ann = await newPerson();
    await query("INSERT INTO public.profile_details (profile_id, resume_path, resume_name) VALUES ($1, $2, 'cv.pdf')", [ann.id, `${ann.id}/resume/cv.pdf`]);
    await newKey(ann, 'groq');
    answers.groq = fails(401);
    const everything = async () => [await generate(ann), await api.request(ann, 'POST', '/api/v1/ai/resume')];
    for (const answer of [fails(429), fails(500)]) {
      answers.gemini = answer;
      for (const { status, body } of await everything()) {
        assert.ok(status >= 429, body.error);
        assert.match(body.error, /^Groq did not accept your API key.*(limit|unavailable|busy|right now)/);
      }
    }
    for (const name of ENV.slice(1)) process.env[name] = 'your-api-key';
    for (const { status, body } of await everything()) {
      assert.equal(status, 503);
      assert.match(body.error, /^Groq did not accept your API key.*(not configured|not set up)/);
    }
  });

  it('passes on when to try again', async () => {
    const ann = await newPerson();
    await choose(ann, await newKey(ann, 'groq'), 'none');
    answers.groq = fails(429, {}, { 'Retry-After': '17' });
    const response = await fetch(`${api.baseUrl}/api/v1/ai/generate`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders(ann) }, body: JSON.stringify({ prompt: 'Hi' }) });
    assert.deepEqual([response.status, response.headers.get('retry-after')], [429, '17']);
  });

  it('refuses choices that make no sense', async () => {
    const ann = await newPerson();
    const groq = await newKey(ann, 'groq');
    for (const [preferred, fallback] of [[groq, groq], ['groq', 'none'], ['none', 'none'], [null, 'none'], [groq, undefined], ['workspace', 'toString']]) {
      assert.equal((await choose(ann, preferred, fallback)).status, 400, `${preferred} ${fallback}`);
    }
  });

  it('asks for the key again when the server secret has changed', async () => {
    const ann = await newPerson();
    await choose(ann, await newKey(ann, 'groq'), 'none');
    process.env.AI_KEYS_SECRET = `${SECRET}-changed`;
    calls = [];
    const { status, body } = await generate(ann);
    assert.equal(status, 422);
    assert.match(body.error, /Groq key can no longer be read.*Add it again/);
    assert.equal(calls.length, 0);
  });

  it('reads the resume with the personal key, and with the workspace keys when that fails', async () => {
    const ann = await newPerson();
    await query("INSERT INTO public.profile_details (profile_id, resume_path, resume_name) VALUES ($1, $2, 'cv.pdf')", [ann.id, `${ann.id}/resume/cv.pdf`]);
    const id = await newKey(ann, 'openrouter');
    const read = () => api.request(ann, 'POST', '/api/v1/ai/resume');
    answers.openrouter = says('{"college":"IIT Madras","github":"https://github.com/not-in-the-file"}');
    calls = [];
    const { status, body } = await read();
    assert.equal(status, 200, body.error);
    assert.deepEqual([body.provider, body.values.college, body.values.github, usedKeys()], ['OpenRouter', 'IIT Madras', '', [KEYS.openrouter]]);

    answers.openrouter = says('not json');
    answers.gemini = says('{"college":"IIT Delhi"}');
    const second = (await read()).body;
    assert.deepEqual([second.provider, second.values.college], ['Google Gemini', 'IIT Delhi']);
    assert.match(second.notice, /OpenRouter.*workspace AI answered instead/);

    await choose(ann, id, 'none');
    calls = [];
    assert.equal((await read()).status, 502);
    assert.deepEqual(usedKeys(), [KEYS.openrouter]);
  });
});
