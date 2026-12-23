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
const save = (user, provider, body) => api.request(user, 'PUT', `/api/v1/ai/keys/${provider}`, body);
const choose = (user, preferred, fallback) => api.request(user, 'PUT', '/api/v1/ai/preferences', { preferred, fallback });
const generate = (user) => api.request(user, 'POST', '/api/v1/ai/generate', { prompt: 'Hello', systemInstruction: 'Be brief' });
const keyOf = async (user, provider) => (await list(user)).providers.find(({ id }) => id === provider).key;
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
    const body = JSON.parse(init.body);
    calls.push({
      provider, body, url: url.href,
      key: init.headers['x-goog-api-key'] || init.headers.Authorization.replace('Bearer ', ''),
      model: body.model || url.pathname.match(/models\/(.+):generateContent$/)[1]
    });
    return answers[provider](provider);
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
    assert.equal((await save(ann, 'groq', { key: KEYS.groq })).status, 200);
    for (const user of [ann, founder, null]) {
      for (const sql of ['SELECT * FROM public.ai_keys', 'SELECT encrypted_key FROM public.ai_keys', 'DELETE FROM public.ai_keys',
        "UPDATE public.ai_keys SET status = 'connected'", `INSERT INTO public.ai_keys (profile_id, provider, encrypted_key, last_four, model) VALUES ('${ann.id}', 'gemini', 'x', 'abcd', 'm')`]) {
        await assert.rejects(database.as(user, sql), /permission denied/);
      }
    }
    const { rows } = await query(`SELECT relrowsecurity, has_table_privilege('service_role', oid, 'SELECT') AS service FROM pg_class WHERE oid = 'public.ai_keys'::regclass`);
    assert.deepEqual(rows[0], { relrowsecurity: true, service: false });
  });

  it('does not let a browser client choose the provider of someone', async () => {
    const ann = await newPerson();
    await assert.rejects(database.as(ann, `INSERT INTO public.user_settings (profile_id, ai_provider) VALUES ('${ann.id}', 'groq')`), /permission denied/);
    await database.as(ann, `INSERT INTO public.user_settings (profile_id, theme) VALUES ('${ann.id}', 'dark')`);
    await save(ann, 'groq', { key: KEYS.groq });
    assert.deepEqual((await query('SELECT theme, ai_provider FROM public.user_settings WHERE profile_id = $1', [ann.id])).rows, [{ theme: 'dark', ai_provider: 'groq' }]);
  });

  it('loses the keys of a deleted person', async () => {
    const ann = await newPerson();
    await save(ann, 'groq', { key: KEYS.groq });
    await query('DELETE FROM public.profiles WHERE id = $1', [ann.id]);
    assert.equal((await query('SELECT 1 FROM public.ai_keys WHERE profile_id = $1', [ann.id])).rows.length, 0);
  });
});

describe('Managing personal AI keys', () => {
  it('lets every role add a key for every provider and shows only its last four characters', async () => {
    for (const role of ['FOUNDER', 'ADMIN', 'FOUNDING_ADVISOR', 'MEMBER']) {
      const user = await newPerson(role);
      assert.deepEqual((await list(user)).providers.map(({ id, key }) => [id, key]), [['gemini', null], ['groq', null], ['openrouter', null]]);
      for (const [provider, key] of Object.entries(KEYS)) {
        const { status, body } = await save(user, provider, { key: ` ${key} ` });
        assert.equal(status, 200, body.error);
        const shown = body.providers.find(({ id }) => id === provider);
        assert.deepEqual([shown.key.lastFour, shown.key.status, shown.key.model], [key.slice(-4), 'connected', shown.models[0].id]);
        assert.ok(!JSON.stringify([body, await list(user)]).includes(key));
      }
      const { rows } = await query('SELECT * FROM public.ai_keys WHERE profile_id = $1', [user.id]);
      assert.equal(rows.length, 3);
      for (const key of Object.values(KEYS)) assert.ok(!JSON.stringify(rows).includes(key));
    }
  });

  it('is closed to visitors and deactivated accounts', async () => {
    const gone = await newPerson();
    await save(gone, 'groq', { key: KEYS.groq });
    await database.as(await newPerson('FOUNDER'), 'UPDATE public.profiles SET is_active = false WHERE id = $1', [gone.id]);
    calls = [];
    for (const [user, expected] of [[null, 401], [gone, 403]]) {
      for (const [method, path, body] of [['GET', 'keys'], ['PUT', 'keys/groq', { key: KEYS.groq }], ['POST', 'keys/groq/test'], ['DELETE', 'keys/groq'],
        ['PUT', 'preferences', { preferred: 'workspace', fallback: 'none' }], ['POST', 'generate', { prompt: 'Hi' }]]) {
        assert.equal((await api.request(user, method, `/api/v1/ai/${path}`, body)).status, expected, `${method} ${path}`);
      }
    }
    assert.equal(calls.length, 0);
    assert.equal((await query('SELECT 1 FROM public.ai_keys WHERE profile_id = $1', [gone.id])).rows.length, 1);
  });

  it('never shows, tests, changes, removes or uses the key of another person', async () => {
    const [ann, ben] = [await newPerson(), await newPerson('FOUNDER')];
    await save(ann, 'groq', { key: KEYS.groq });
    calls = [];
    assert.equal((await list(ben)).providers.find(({ id }) => id === 'groq').key, null);
    assert.equal((await api.request(ben, 'POST', '/api/v1/ai/keys/groq/test', { profile_id: ann.id })).status, 404);
    assert.equal((await api.request(ben, 'DELETE', '/api/v1/ai/keys/groq', { profile_id: ann.id })).status, 404);
    assert.equal((await save(ben, 'groq', { model: 'openai/gpt-oss-20b', profile_id: ann.id })).status, 400);
    assert.equal((await choose(ben, 'groq', 'none')).status, 400);
    assert.equal(calls.length, 0);
    assert.equal((await generate(ben)).status, 200);
    assert.deepEqual(usedKeys(), ['workspace-GEMINI_API_KEY_FOUNDER']);
    assert.equal((await save(ben, 'groq', { key: 'gsk_another-persons-key-BEN1', profile_id: ann.id })).status, 200);
    assert.equal((await keyOf(ann, 'groq')).lastFour, 'GRQ1');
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
      const { status: code, body } = await save(ann, provider, { key: KEYS[provider] });
      assert.equal(code, status, body.error);
      assert.match(body.error, message);
      assert.doesNotMatch(body.error, /details about/);
      assert.equal(await keyOf(ann, provider), null);
    }
  });

  it('refuses unknown providers and unusable values without asking a provider', async () => {
    const ann = await newPerson();
    for (const [provider, body, status] of [['constructor', { key: KEYS.groq }, 404], ['openai', { key: KEYS.groq }, 404], ['groq', {}, 400], ['groq', { key: 'short' }, 400],
      ['groq', { key: `${KEYS.groq}\nX: y` }, 400], ['groq', { key: { a: 1 } }, 400], ['groq', { key: 'x'.repeat(600) }, 400], ['groq', { key: KEYS.groq, model: 'no spaces allowed' }, 400]]) {
      assert.equal((await save(ann, provider, body)).status, status, JSON.stringify([provider, body]));
    }
    assert.equal(calls.length, 0);
  });

  it('replaces a key, and changes the model without asking for the key again', async () => {
    const ann = await newPerson();
    await save(ann, 'groq', { key: KEYS.groq });
    assert.equal((await save(ann, 'groq', { model: 'openai/gpt-oss-20b' })).status, 200);
    assert.deepEqual([calls.at(-1).key, calls.at(-1).model], [KEYS.groq, 'openai/gpt-oss-20b']);
    await save(ann, 'groq', { key: 'gsk_a-replacement-key-NEW2' });
    const { lastFour, model } = await keyOf(ann, 'groq');
    assert.deepEqual([lastFour, model], ['NEW2', 'openai/gpt-oss-20b']);
    answers.groq = fails(401);
    assert.equal((await save(ann, 'groq', { key: KEYS.groq })).status, 422);
    assert.equal((await keyOf(ann, 'groq')).lastFour, 'NEW2');
  });

  it('keeps a key whose limit is reached and shows that status', async () => {
    const ann = await newPerson();
    answers.openrouter = fails(402);
    assert.equal((await save(ann, 'openrouter', { key: KEYS.openrouter })).status, 200);
    assert.equal((await keyOf(ann, 'openrouter')).status, 'limited');
  });

  it('tests a saved key and remembers the result', async () => {
    const ann = await newPerson();
    await save(ann, 'openrouter', { key: KEYS.openrouter });
    const check = () => api.request(ann, 'POST', '/api/v1/ai/keys/openrouter/test');
    // OpenRouter can report a failure of the model with status 200.
    for (const [answer, code, status] of [[fails(401), 422, 'invalid'], [fails(429), 429, 'limited'], [fails(502), 502, 'unavailable'],
      [() => Response.json({ error: { code: 429, message: 'x' } }), 429, 'limited'], [() => Response.json({ choices: [{ error: { code: 502 } }] }), 502, 'unavailable'], [says('OK'), 200, 'connected']]) {
      answers.openrouter = answer;
      assert.equal((await check()).status, code);
      assert.equal((await keyOf(ann, 'openrouter')).status, status);
    }
  });

  it('removes a key and stops using it', async () => {
    const ann = await newPerson();
    await save(ann, 'groq', { key: KEYS.groq });
    await save(ann, 'gemini', { key: KEYS.gemini });
    await choose(ann, 'groq', 'gemini');
    const { status, body } = await api.request(ann, 'DELETE', '/api/v1/ai/keys/gemini');
    assert.deepEqual([status, body.preferred, body.fallback], [200, 'groq', 'workspace']);
    assert.equal((await api.request(ann, 'DELETE', '/api/v1/ai/keys/groq')).body.preferred, 'workspace');
    assert.equal((await query('SELECT 1 FROM public.ai_keys WHERE profile_id = $1', [ann.id])).rows.length, 0);
    calls = [];
    await generate(ann);
    assert.deepEqual(usedKeys(), ['workspace-GEMINI_API_KEY_MEMBER']);
  });

  it('moves the fallback up when the preferred key is removed', async () => {
    const ann = await newPerson();
    for (const provider of ['groq', 'gemini']) await save(ann, provider, { key: KEYS[provider] });
    await choose(ann, 'groq', 'gemini');
    const { body } = await api.request(ann, 'DELETE', '/api/v1/ai/keys/groq');
    assert.deepEqual([body.preferred, body.fallback], ['gemini', 'workspace']);
  });

  it('says when the server has no secret, while the workspace AI keeps working', async () => {
    const ann = await newPerson();
    process.env.AI_KEYS_SECRET = 'short';
    assert.equal((await list(ann)).available, false);
    const { status, body } = await save(ann, 'groq', { key: KEYS.groq });
    assert.equal(status, 503);
    assert.match(body.error, /not set up/);
    assert.equal((await generate(ann)).body.text, 'from gemini');
  });

  it('does not repeat an unreadable request in the answer or the log', async () => {
    const ann = await newPerson();
    const response = await fetch(`${api.baseUrl}/api/v1/ai/keys/groq`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', ...authHeaders(ann) }, body: KEYS.groq
    });
    assert.equal(response.status, 400);
    assert.doesNotMatch(await response.text(), /gsk_/);
    assert.doesNotMatch(printed.join('\n'), /gsk_/);
  });
});

describe('Answers with a personal AI key', () => {
  it('uses the shared workspace AI without a personal key', async () => {
    const ann = await newPerson();
    const { body } = await generate(ann);
    assert.deepEqual([body.text, body.notice], ['from gemini', undefined]);
    assert.deepEqual(usedKeys(), ['workspace-GEMINI_API_KEY_MEMBER']);
  });

  it('uses the first key at once, with its model', async () => {
    for (const [provider, key] of Object.entries(KEYS)) {
      const ann = await newPerson();
      await save(ann, provider, { key });
      calls = [];
      const { body } = await generate(ann);
      assert.deepEqual([body.text, body.provider, body.model, usedKeys()], [`from ${provider}`, provider, calls[0].model, [key]]);
      assert.match(JSON.stringify(calls[0].body), /Be brief/);
      assert.ok(!calls[0].url.includes(key));
    }
  });

  it('follows the chosen order and names the reason when the fallback answers', async () => {
    const ann = await newPerson();
    for (const provider of ['groq', 'openrouter']) await save(ann, provider, { key: KEYS[provider] });
    assert.equal((await choose(ann, 'openrouter', 'groq')).status, 200);
    answers.openrouter = fails(429);
    calls = [];
    const { body } = await generate(ann);
    assert.deepEqual(usedKeys(), [KEYS.openrouter, KEYS.groq]);
    assert.equal(body.text, 'from groq');
    assert.match(body.notice, /limit of your OpenRouter key.*Groq answered instead/);
    assert.equal((await keyOf(ann, 'openrouter')).status, 'limited');

    answers.groq = fails(401);
    calls = [];
    const failed = await generate(ann);
    assert.deepEqual(usedKeys(), [KEYS.openrouter, KEYS.groq]);
    assert.equal(failed.status, 429);
    assert.match(failed.body.error, /OpenRouter.*Groq did not accept/);
  });

  it('falls back to the workspace AI only when that is allowed', async () => {
    const ann = await newPerson();
    await save(ann, 'groq', { key: KEYS.groq });
    answers.groq = fails(401);
    calls = [];
    const { body } = await generate(ann);
    assert.deepEqual([body.text, usedKeys()], ['from gemini', [KEYS.groq, 'workspace-GEMINI_API_KEY_MEMBER']]);
    assert.match(body.notice, /Groq did not accept your API key.*workspace AI answered instead/);

    await choose(ann, 'groq', 'none');
    calls = [];
    const failed = await generate(ann);
    assert.equal(failed.status, 422);
    assert.match(failed.body.error, /Groq did not accept your API key/);
    assert.deepEqual(usedKeys(), [KEYS.groq]);
    answers.groq = says('works again');
    assert.equal((await generate(ann)).body.text, 'works again');
    assert.equal((await keyOf(ann, 'groq')).status, 'connected');
  });

  it('still names the reason when the workspace AI cannot answer either', async () => {
    const ann = await newPerson();
    await query("INSERT INTO public.profile_details (profile_id, resume_path, resume_name) VALUES ($1, $2, 'cv.pdf')", [ann.id, `${ann.id}/resume/cv.pdf`]);
    await save(ann, 'groq', { key: KEYS.groq });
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
    await save(ann, 'groq', { key: KEYS.groq });
    await choose(ann, 'groq', 'none');
    answers.groq = fails(429, {}, { 'Retry-After': '17' });
    const response = await fetch(`${api.baseUrl}/api/v1/ai/generate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders(ann) }, body: JSON.stringify({ prompt: 'Hi' })
    });
    assert.deepEqual([response.status, response.headers.get('retry-after')], [429, '17']);
  });

  it('keeps saved keys unused when the workspace AI is preferred', async () => {
    const ann = await newPerson();
    await save(ann, 'groq', { key: KEYS.groq });
    await choose(ann, 'workspace', 'none');
    await save(ann, 'gemini', { key: KEYS.gemini });
    calls = [];
    assert.equal((await generate(ann)).body.text, 'from gemini');
    assert.deepEqual(usedKeys(), ['workspace-GEMINI_API_KEY_MEMBER']);
  });

  it('refuses choices that make no sense', async () => {
    const ann = await newPerson();
    await save(ann, 'groq', { key: KEYS.groq });
    for (const [preferred, fallback] of [['groq', 'groq'], ['gemini', 'none'], ['groq', 'gemini'], ['none', 'none'], [null, 'none'], ['groq', undefined]]) {
      assert.equal((await choose(ann, preferred, fallback)).status, 400, `${preferred} ${fallback}`);
    }
  });

  it('asks for the key again when the server secret has changed', async () => {
    const ann = await newPerson();
    await save(ann, 'groq', { key: KEYS.groq });
    await choose(ann, 'groq', 'none');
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
    await save(ann, 'openrouter', { key: KEYS.openrouter });
    const read = () => api.request(ann, 'POST', '/api/v1/ai/resume');
    answers.openrouter = says('{"college":"IIT Madras"}');
    calls = [];
    const { status, body } = await read();
    assert.equal(status, 200, body.error);
    assert.deepEqual([body.provider, body.values.college, usedKeys()], ['OpenRouter', 'IIT Madras', [KEYS.openrouter]]);

    answers.openrouter = says('not json');
    answers.gemini = says('{"college":"IIT Delhi"}');
    const second = (await read()).body;
    assert.deepEqual([second.provider, second.values.college], ['Google Gemini', 'IIT Delhi']);
    assert.match(second.notice, /OpenRouter.*workspace AI answered instead/);

    await choose(ann, 'openrouter', 'none');
    calls = [];
    assert.equal((await read()).status, 502);
    assert.deepEqual(usedKeys(), [KEYS.openrouter]);
  });
});
