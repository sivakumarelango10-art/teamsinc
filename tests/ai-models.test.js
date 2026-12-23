import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { query } from '../server/db.js';
import { startTestApi } from './helpers/testApi.js';
import { useTestDatabase } from './helpers/testDatabase.js';

const ENV = ['AI_KEYS_SECRET', 'GEMINI_API_KEY', 'GEMINI_API_KEY_FOUNDER', 'GEMINI_API_KEY_ADMIN', 'GEMINI_API_KEY_ADVISOR', 'GEMINI_API_KEY_MEMBER', 'GROQ_API_KEY'];
const KEYS = { gemini: 'AIza-personal-gemini-key-GEM1', groq: 'gsk_personal-groq-key-GRQ1', openrouter: 'sk-or-v1-personal-router-key-ORT1' };
const HOSTS = { 'generativelanguage.googleapis.com': 'gemini', 'api.groq.com': 'groq', 'openrouter.ai': 'openrouter' };
const savedEnv = ENV.map((name) => process.env[name]);
let database, api, restoreFetch, restoreConsole, lists, answers, listCalls, asked, founder, member, number = 0;

const gemini = (id, more) => ({ name: `models/${id}`, displayName: id, supportedGenerationMethods: ['generateContent'], ...more });
const router = (id, more) => ({ id, name: id, architecture: { input_modalities: ['text'], output_modalities: ['text'] }, supported_parameters: ['tools'], ...more });
const refuse = (status) => () => Response.json({ error: { message: 'no' } }, { status });
const models = async (user, body) => {
  const response = await api.request(user, 'POST', '/api/v1/ai/models', body);
  assert.equal(response.status, 200, response.body.error);
  return response.body;
};
const add = (user, provider, more) => api.request(user, 'POST', '/api/v1/ai/keys', { provider, key: KEYS[provider], ...more });
const settings = async (user) => (await api.request(user, 'GET', '/api/v1/ai/keys')).body;
const choose = (user, more) => api.request(user, 'PUT', '/api/v1/ai/preferences', { preferred: 'workspace', fallback: 'all', ...more });

before(async () => {
  database = await useTestDatabase();
  api = await startTestApi();
  const inner = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const provider = HOSTS[url.hostname];
    if (!provider) return inner(input, init);
    if (url.pathname.endsWith('/key')) return refuse(404)();
    if (!init.body) {
      listCalls.push([provider, url.pathname, init.headers['x-goog-api-key'] || init.headers.Authorization]);
      const list = lists[provider];
      return typeof list === 'function' ? list() : Response.json(provider === 'gemini' ? { models: list } : { data: list });
    }
    const body = JSON.parse(init.body);
    const model = body.model || url.pathname.match(/models\/(.+):/)[1];
    asked.push({ model, body });
    return answers(model, body) || Response.json(provider === 'gemini' ? { candidates: [{ content: { parts: [{ text: 'OK' }] } }] } : { choices: [{ message: { content: 'OK' } }] });
  };
  restoreFetch = () => { globalThis.fetch = inner; };
  const { error } = console;
  console.error = () => {};
  restoreConsole = () => { console.error = error; };
});
after(async () => {
  restoreConsole();
  restoreFetch();
  await api.close();
  ENV.forEach((name, index) => (savedEnv[index] === undefined ? delete process.env[name] : (process.env[name] = savedEnv[index])));
});
beforeEach(async () => {
  number += 1;
  [founder, member] = [await database.createUser(`Founder ${number}`, 'FOUNDER'), await database.createUser(`Member ${number}`)];
  for (const name of ENV) process.env[name] = `workspace-${name}`;
  delete process.env.GROQ_API_KEY;
  process.env.AI_KEYS_SECRET = 'test-only-secret-with-more-than-32-characters';
  await query('DELETE FROM public.ai_model_lists');
  listCalls = [];
  asked = [];
  answers = () => null;
  lists = {
    gemini: [gemini('gemini-3.5-flash-lite'), gemini('gemini-9-next', { displayName: 'Gemini 9 Next', description: 'New', inputTokenLimit: 1000000, outputTokenLimit: 65536, thinking: true }), gemini('gemini-4-helium'), gemini('gemma-5-it'), gemini('gemini-9-tts')],
    groq: [{ id: 'openai/gpt-oss-120b', active: true, created: 1754408224, context_window: 131072, max_completion_tokens: 65536 }, { id: 'new/model', active: true }],
    openrouter: [
      router('maker/cheap', { name: 'Cheap', created: 1766000000, context_length: 200000, pricing: { prompt: '0.0000001', completion: '0.0000025' }, architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] }, top_provider: { max_completion_tokens: 8192 } }),
      router('maker/plain', { supported_parameters: ['temperature'], pricing: { prompt: '-1', completion: '-1' }, expiration_date: '2027-01-31' }),
      router('maker/thinks', { supported_parameters: ['tools', 'reasoning', 'structured_outputs'], reasoning: { supported_efforts: ['xhigh', 'high', 'medium'] } }),
      router('maker/pictures', { architecture: { output_modalities: ['image'] } })]
  };
});

describe('Lists of models', () => {
  it('shows a new model without a new release, with what the provider says and nothing else', async () => {
    const { models: found, fetchedAt } = await models(founder, { provider: 'gemini' });
    assert.ok(fetchedAt);
    assert.deepEqual(found.map(({ id }) => id), ['gemini-3.5-flash-lite', 'gemini-9-next', 'gemini-4-helium', 'gemma-5-it']);
    assert.deepEqual(found[1], { id: 'gemini-9-next', label: 'Gemini 9 Next', description: 'New', created: null, expires: null, context: 1000000, maxOutput: 65536, inputs: null, tools: null, structured: null, reasoning: true, price: null, modes: ['low', 'normal', 'high'] });
    assert.deepEqual(found.slice(2).map(({ modes }) => modes), [['minimal', 'low', 'normal', 'high', 'xhigh'], ['normal']]);
  });

  it('reads prices, dates, inputs and levels of effort from OpenRouter, before there is a key', async () => {
    const { models: found } = await models(member, { provider: 'openrouter' });
    const by = Object.fromEntries(found.map((model) => [model.id, model]));
    assert.deepEqual([by['maker/cheap'].price, by['maker/cheap'].inputs, by['maker/cheap'].created, by['maker/cheap'].tools], [{ input: 0.1, output: 2.5 }, ['text', 'image'], '2025-12-17', true]);
    assert.deepEqual([by['maker/plain'].price, by['maker/plain'].tools, by['maker/plain'].expires, by['maker/plain'].modes], [null, false, '2027-01-31', ['normal']]);
    assert.deepEqual([by['maker/thinks'].modes, by['maker/thinks'].structured], [['normal', 'high', 'xhigh'], true]);
    assert.equal(by['maker/pictures'], undefined);
    assert.equal(listCalls[0][2], undefined, 'the public list is asked without a key');
  });

  it('says that Groq needs a key first, and then lists what it has', async () => {
    const before = await models(member, { provider: 'groq' });
    assert.deepEqual([before.needsKey, before.models.length], [true, 1]);
    const { models: found } = await models(member, { provider: 'groq', key: KEYS.groq });
    assert.deepEqual(found.find(({ id }) => id === 'openai/gpt-oss-120b'), { id: 'openai/gpt-oss-120b', label: 'openai/gpt-oss-120b', description: null, created: '2025-08-05', expires: null, context: 131072, maxOutput: 65536, inputs: null, tools: true, structured: null, reasoning: null, price: null, modes: ['low', 'normal', 'high'] });
  });

  it('keeps a list for some hours, asks again when wanted, and says when it is old', async () => {
    await models(member, { provider: 'openrouter' });
    await models(founder, { provider: 'openrouter' });
    assert.equal(listCalls.length, 1);
    lists.openrouter.push(router('maker/brand-new'));
    assert.ok((await models(founder, { provider: 'openrouter', refresh: true })).models.some(({ id }) => id === 'maker/brand-new'));
    lists.openrouter = refuse(503);
    const stale = await models(founder, { provider: 'openrouter', refresh: true });
    assert.ok(stale.models.some(({ id }) => id === 'maker/brand-new'));
    assert.match(stale.problem, /not available/);
    await query("UPDATE public.ai_model_lists SET fetched_at = now() - interval '7 hours'");
    assert.match((await models(founder, { provider: 'openrouter' })).problem, /not available/);
    await query('DELETE FROM public.ai_model_lists');
    assert.equal((await api.request(founder, 'POST', '/api/v1/ai/models', { provider: 'openrouter' })).status, 502);
  });

  it('does not use up the questions to the AI', async () => {
    for (let i = 0; i < 25; i += 1) await models(member, { provider: 'openrouter' });
    assert.equal((await api.request(member, 'POST', '/api/v1/ai/generate', { prompt: 'Hi' })).status, 200);
  });

  it('never gives the list of a key to somebody else', async () => {
    const { body } = await add(member, 'openrouter', { model: 'maker/cheap' });
    assert.equal((await models(member, { keyId: body.savedKey })).models.length, 5);
    assert.equal((await api.request(founder, 'POST', '/api/v1/ai/models', { keyId: body.savedKey })).status, 404);
  });
});

describe('The chosen model', () => {
  it('is saved with what is known about it, and shows when the provider no longer offers it', async () => {
    const { body } = await add(member, 'openrouter', { model: 'maker/thinks', mode: 'xhigh' });
    const [key] = body.keys;
    assert.deepEqual([key.mode, key.modes, key.info.structured, key.isModelGone], ['xhigh', ['normal', 'high', 'xhigh'], true, false]);
    assert.deepEqual(asked.at(-1).body.reasoning, { effort: 'xhigh' });
    lists.openrouter = lists.openrouter.filter(({ id }) => id !== 'maker/thinks');
    await models(member, { keyId: key.id, refresh: true });
    assert.equal((await settings(member)).keys[0].isModelGone, true);
    // Another model does not have this level.
    const changed = await api.request(member, 'PATCH', `/api/v1/ai/keys/${key.id}`, { model: 'maker/cheap' });
    assert.deepEqual([changed.body.keys[0].mode, changed.body.keys[0].isModelGone], ['normal', false]);
  });

  it('cannot be an address', async () => {
    for (const model of ['../files', 'a/../../v1/x', 'x?key=1', 'x y']) assert.equal((await add(member, 'gemini', { model })).status, 400, model);
    assert.equal(asked.length, 0);
  });

  it('is tested with a tool when the provider does not say whether it has them', async () => {
    answers = (model, { tools }) => (model === 'gemma-5-it' && tools ? refuse(400)() : null);
    const { body } = await add(member, 'gemini', { model: 'gemma-5-it' });
    assert.equal(body.keys[0].info.tools, false);
    const { body: other } = await add(member, 'gemini', { model: 'gemini-9-next' });
    assert.equal(other.keys.at(-1).info.tools, true);
  });

  it('does not run the Copilot without tools: says so, or goes on as the person chose', async () => {
    const { body } = await add(member, 'openrouter', { model: 'maker/plain' });
    const ask = () => api.request(member, 'POST', '/api/v1/ai/copilot', { messages: [{ role: 'user', text: 'Hi' }] });
    const refused = await ask();
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /maker\/plain cannot use tools.*Choose another model/);
    await add(member, 'openrouter', { model: 'maker/cheap', label: 'Second' });
    const { body: answer } = await ask();
    assert.equal(answer.model, 'maker/cheap');
    assert.match(answer.notice, /cannot use tools.*Second.*answered instead/);
    await choose(member, { preferred: body.savedKey, fallback: 'none' });
    assert.equal((await ask()).status, 409);
    // Everything without tools still works with it.
    assert.equal((await api.request(member, 'POST', '/api/v1/ai/generate', { prompt: 'Hi' })).body.model, 'maker/plain');
  });
});

describe('The model of the workspace AI', () => {
  it('can be chosen by leadership, is used everywhere and remembered', async () => {
    const { status, body } = await choose(founder, { workspaceModel: 'gemini-9-next', workspaceMode: 'high' });
    assert.equal(status, 200, body.error);
    assert.deepEqual([body.workspace.model, body.workspace.mode, body.workspace.modes], ['gemini-9-next', 'high', ['low', 'normal', 'high']]);
    await choose(founder, {}); // another choice leaves it as it is
    assert.equal((await settings(founder)).workspace.model, 'gemini-9-next');
    for (const [path, request] of [['generate', { prompt: 'Hi' }], ['copilot', { messages: [{ role: 'user', text: 'Hi' }] }]]) {
      assert.equal((await api.request(founder, 'POST', `/api/v1/ai/${path}`, request)).body.model, 'gemini-9-next', path);
      assert.equal(asked.at(-1).body.generationConfig.thinkingConfig.thinkingLevel, 'high');
    }
    assert.equal((await choose(founder, { workspaceModel: null })).body.workspace.model, null);
  });

  it('is not changed silently when it does not answer', async () => {
    await choose(founder, { workspaceModel: 'gemini-9-next' });
    answers = (model) => (model === 'gemini-9-next' ? refuse(503)() : null);
    const { body } = await api.request(founder, 'POST', '/api/v1/ai/generate', { prompt: 'Hi' });
    assert.match(body.notice, /gemini-9-next did not answer, so gemini-3\.5-flash-lite did/);
    await choose(founder, { workspaceModel: 'gemini-9-next', fallback: 'none' });
    assert.equal((await api.request(founder, 'POST', '/api/v1/ai/generate', { prompt: 'Hi' })).status, 502);
  });

  it('refuses Members, and models or levels that do not exist', async () => {
    assert.equal((await choose(member, { workspaceModel: 'gemini-9-next' })).status, 403);
    assert.equal((await choose(founder, { workspaceModel: 'gemini-invented' })).status, 400);
    assert.equal((await choose(founder, { workspaceModel: 'gemma-5-it', workspaceMode: 'high' })).status, 400);
    assert.equal((await settings(member)).workspace.canChoose, false);
  });
});
