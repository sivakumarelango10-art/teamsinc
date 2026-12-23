import { query, transaction } from '../db.js';
import { httpError } from '../utils/httpError.js';
import { canStoreKeys, decryptKey, encryptKey, requireSecret } from './aiKeyCipher.js';
import { forgetModelList, getModelList, sharedListKey, sourceOfKey } from './aiModelLists.js';
import { AI_PROVIDERS, explainFailure, MODES } from './aiProviders.js';
import { askRecorded } from './aiUsageService.js';
import { openWorkspaceAi, WORKSPACE_MODEL, workspaceKeys } from './workspaceAi.js';

const WORKSPACE = 'workspace';
const FALLBACKS = ['all', 'keys', WORKSPACE, 'none'];
const MAX_KEYS = 10;
const CHECK_MS = 20_000;
const LAST_START_MS = 40_000; // a later attempt could run into the time limit of the server
const LEADERSHIP = ['FOUNDER', 'ADMIN', 'FOUNDING_ADVISOR'];

/** The shared AI runs the Copilot for leadership only. Everyone else can use it with a key of their own. */
export const mayUseWorkspaceCopilot = (role) => LEADERSHIP.includes(role);

function getProvider(id) {
  if (typeof id !== 'string' || !Object.hasOwn(AI_PROVIDERS, id)) throw httpError(404, 'This AI provider is not supported.');
  return AI_PROVIDERS[id];
}

const loadKeys = async (profileId) => (await query('SELECT * FROM public.ai_keys WHERE profile_id = $1 ORDER BY created_at, id', [profileId])).rows
  .filter(({ provider }) => Object.hasOwn(AI_PROVIDERS, provider));

export const hasOwnKeys = async (profileId) => (await loadKeys(profileId)).some(({ enabled }) => enabled);

async function findKey(profileId, id) {
  const { rows } = await query('SELECT * FROM public.ai_keys WHERE profile_id = $1 AND id::text = $2', [profileId, String(id)]);
  if (!rows[0]) throw httpError(404, 'You have no such key.');
  return rows[0];
}

/** Which AI answers first ('workspace' or the id of a key) and what happens when it fails. */
async function loadChoice(profileId, keys) {
  const { rows: [saved = {}] } = await query('SELECT ai_provider, ai_key_id, ai_fallback, ai_workspace_model, ai_workspace_mode FROM public.user_settings WHERE profile_id = $1', [profileId]);
  const usable = keys.filter(({ enabled }) => enabled);
  const first = usable.find(({ id }) => id === saved.ai_key_id) || usable[0];
  return { preferred: saved.ai_provider === WORKSPACE || !first ? WORKSPACE : first.id, fallback: saved.ai_fallback || 'all', workspaceModel: saved.ai_workspace_model || null, workspaceMode: saved.ai_workspace_mode || null };
}

function openKey({ profile_id: profileId, provider, encrypted_key: stored }) {
  requireSecret();
  try {
    return decryptKey(stored, { profileId, provider });
  } catch (cause) {
    const { name } = AI_PROVIDERS[provider];
    throw Object.assign(httpError(422, `Your ${name} key can no longer be read. Add it again in Settings.`), { kind: 'invalid', cause });
  }
}

/** Runs a request to a provider. Failures come back as errors the owner of the key can read. */
async function explained(provider, name, model, run) {
  try {
    return await run();
  } catch (err) {
    if (!err.kind) throw err;
    console.error(`[AI] ${provider} failed with a personal key:`, err.kind, err.status || err.reason);
    const { statusCode, message } = explainFailure(err.kind, name, model);
    throw Object.assign(httpError(statusCode, message), { kind: err.kind, retryAfter: err.retryAfter });
  }
}

const TEST_TOOL = { name: 'test', description: 'Only for a test. Do not use it.', parameters: { type: 'object', properties: {} } };

/** What is known about a model: from the list of the key, or the general one. Without a list, only what is known without it. */
async function findModelInfo({ id: keyId, provider, model }, key) {
  try {
    const { models } = await (keyId ? getModelList({ source: sourceOfKey(keyId), keyId }, () => loadModels(provider, key)) : { models: await loadModels(provider, key) });
    return { models, info: models.find(({ id }) => id === model) || null };
  } catch (err) {
    if (!err.statusCode) throw err;
    return { models: null, info: null }; // the test request says what is wrong with the key
  }
}

/**
 * A tiny request: only a real answer shows that the key, the model, the mode and the quota work. When the provider does not
 * say whether the model can use tools, the request has one. Returns the answer and `tools`.
 */
async function checkKey(profileId, { id: keyId, provider, model, mode }, key, info) {
  const { name } = getProvider(provider);
  const ask = (more) => askRecorded({ profileId, keyId, provider, feature: 'key test' }, { model, key, mode, prompt: 'Reply with OK.', maxTokens: 16, timeoutMs: CHECK_MS, ...more });
  return explained(provider, name, model, async () => {
    if ((info?.tools ?? null) !== null) return { answer: await ask(), tools: info.tools };
    try {
      return { answer: await ask({ tools: [TEST_TOOL] }), tools: true };
    } catch (err) {
      if (err.kind !== 'model') throw err;
      return { answer: await ask(), tools: false };
    }
  });
}

const loadModels = (provider, key) => explained(provider, AI_PROVIDERS[provider].name, 'its models', () => AI_PROVIDERS[provider].listModels(key));

/** What the provider itself says is left, from the answer or from its page about the key. Never an estimate. */
async function readQuota(provider, key, answer) {
  const { getQuota } = AI_PROVIDERS[provider];
  if (!getQuota) return answer?.quota || null;
  return getQuota(key).catch((err) => {
    console.error(`[AI] ${provider} did not report its limits:`, err.kind || err.name);
    return null; // shown as "not reported"
  });
}

// Compares the stored key, because it can be replaced while a request is on its way.
const saveStatus = ({ id, encrypted_key: stored }, status, quota) => query(
  `UPDATE public.ai_keys SET status = $3, checked_at = now(), quota = COALESCE($4::jsonb, quota), quota_at = CASE WHEN $4::jsonb IS NULL THEN quota_at ELSE now() END
   WHERE id = $1 AND encrypted_key = $2`, [id, stored, status, quota ? JSON.stringify(quota) : null]
);

/** Everything the settings page shows. Of a key itself, that is only the last four characters. */
export async function getAiSettings({ id: profileId, role }) {
  const keys = await loadKeys(profileId);
  const { gemini, groq } = workspaceKeys(role);
  const { workspaceModel, workspaceMode, ...choice } = await loadChoice(profileId, keys);
  const gone = new Set((await query(
    "SELECT k.id FROM public.ai_keys k JOIN public.ai_model_lists l ON l.key_id = k.id WHERE k.profile_id = $1 AND NOT l.models @> jsonb_build_array(jsonb_build_object('id', k.model))", [profileId])).rows.map(({ id }) => id));
  return {
    available: canStoreKeys(),
    workspace: {
      isReady: Boolean(gemini || groq), inCopilot: Boolean(gemini || groq) && mayUseWorkspaceCopilot(role),
      // Without Gemini there is only one shared model.
      canChoose: Boolean(gemini) && mayUseWorkspaceCopilot(role), model: workspaceModel, mode: workspaceMode || 'normal', modes: AI_PROVIDERS.gemini.modesOf(workspaceModel || WORKSPACE_MODEL), defaultModel: WORKSPACE_MODEL
    },
    ...choice,
    providers: Object.entries(AI_PROVIDERS).map(([id, { name, keyPage, defaultModel, quotaNote }]) => ({ id, name, keyPage, defaultModel, quotaNote })),
    keys: keys.map((key) => ({
      id: key.id, provider: key.provider, label: key.label, lastFour: key.last_four, model: key.model, mode: key.mode, modes: modesOf(key.provider, key.model, key.model_info), info: key.model_info, isModelGone: gone.has(key.id),
      isEnabled: key.enabled, status: key.status, checkedAt: key.checked_at, quota: key.quota, quotaAt: key.quota_at
    }))
  };
}

function readInput({ key, model, label, mode, isEnabled } = {}) {
  if (key !== undefined && (typeof key !== 'string' || !/^[\x21-\x7e]{16,500}$/.test(key.trim()))) {
    throw httpError(400, 'This is not a complete API key. Copy it again from the page of the provider.');
  }
  if (model !== undefined && (typeof model !== 'string' || !/^(?!.*\.\.)[\w~][\w.:~/-]{0,99}$/.test(model.trim()))) {
    throw httpError(400, 'Choose a model from the list of the provider.');
  }
  if (label !== undefined && (typeof label !== 'string' || !label.trim() || label.trim().length > 40)) throw httpError(400, 'Enter a name with at most 40 characters.');
  if (mode !== undefined && !MODES.includes(mode)) throw httpError(400, 'Choose one of the levels of effort.');
  if (isEnabled !== undefined && typeof isEnabled !== 'boolean') throw httpError(400, 'A key is either switched on or off.');
  return { key: key?.trim(), model: model?.trim(), label: label?.trim(), mode, isEnabled };
}

/** Changing the model can leave a mode it does not have. */
const modesOf = (provider, model, info) => info?.modes || AI_PROVIDERS[provider].modesOf(model);
const fitMode = (provider, model, mode, info) => (modesOf(provider, model, info).includes(mode) ? mode : 'normal');

/** The status and limits to save after a check. A reached limit is no reason to refuse a key: the key itself is fine. */
async function verify(profileId, row, key, info) {
  try {
    const { answer, tools } = await checkKey(profileId, row, key, info);
    return { status: 'connected', quota: await readQuota(row.provider, key, answer), info: info && { ...info, tools } };
  } catch (err) {
    if (err.kind !== 'limited') throw err;
    return { status: 'limited', quota: null, info };
  }
}

/** Adds a key. Nothing is saved unless the provider accepts it. Returns its id. */
export async function addKey(profileId, input = {}) {
  const { provider } = input;
  const { name, defaultModel } = getProvider(provider);
  const { key, model = defaultModel.id, label, mode = 'normal' } = readInput(input);
  if (!key) throw httpError(400, 'Enter your API key.');
  requireSecret();
  const others = await loadKeys(profileId);
  if (others.length >= MAX_KEYS) throw httpError(400, `You can save ${MAX_KEYS} keys. Remove one first.`);

  const { models, info } = await findModelInfo({ provider, model }, key);
  const row = { provider, model, mode: fitMode(provider, model, mode, info) };
  const { status, quota, info: checkedInfo } = await verify(profileId, row, key, info);
  const sameProvider = others.filter((other) => other.provider === provider).length;
  const { rows } = await query(
    `INSERT INTO public.ai_keys (profile_id, provider, encrypted_key, last_four, model, status, label, mode, quota, quota_at, model_info)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, CASE WHEN $9::jsonb IS NULL THEN NULL ELSE now() END, $10) RETURNING id`,
    [profileId, provider, encryptKey(key, { profileId, provider }), key.slice(-4), model, status, label || (sameProvider ? `${name} ${sameProvider + 1}` : name), row.mode, quota ? JSON.stringify(quota) : null, checkedInfo && JSON.stringify(checkedInfo)]
  );
  const [{ id }] = rows;
  if (models) await getModelList({ source: sourceOfKey(id), keyId: id }, async () => models);
  return id;
}

/** Changes the name or the switch at once, and the key, model or mode only if the provider accepts them. */
export async function changeKey(profileId, id, input) {
  const changes = readInput(input);
  const saved = await findKey(profileId, id);
  const { provider } = saved;
  const model = changes.model || saved.model;
  const isOtherModel = model !== saved.model;
  const newKey = changes.key || (isOtherModel ? openKey(saved) : null);
  const { models, info } = newKey ? await findModelInfo({ id: changes.key ? null : saved.id, provider, model }, newKey) : { info: saved.model_info };
  const mode = fitMode(provider, model, changes.mode || saved.mode, info);
  const encrypted = changes.key ? encryptKey(changes.key, { profileId, provider }) : saved.encrypted_key;
  const needsCheck = Boolean(changes.key) || isOtherModel || mode !== saved.mode;
  const checked = needsCheck ? await verify(profileId, { id: saved.id, provider, model, mode }, newKey || openKey(saved), info) : { status: saved.status, info };
  await transaction(async (client) => {
    const { rowCount } = await client.query(
      `UPDATE public.ai_keys SET encrypted_key = $3, last_four = $4, model = $5, mode = $6, label = $7, enabled = $8, status = $9, checked_at = CASE WHEN $10 THEN now() ELSE checked_at END, model_info = $12
       WHERE id = $1 AND profile_id = $2 AND encrypted_key = $11`,
      [saved.id, profileId, encrypted, changes.key ? changes.key.slice(-4) : saved.last_four, model, mode, changes.label ?? saved.label, changes.isEnabled ?? saved.enabled, checked.status, needsCheck, saved.encrypted_key, checked.info && JSON.stringify(checked.info)]
    );
    if (!rowCount) throw httpError(409, 'This key was changed or removed in the meantime. Try again.');
    // Limits of the old key say nothing about the new one.
    if (changes.key || checked.quota) {
      await client.query('UPDATE public.ai_keys SET quota = $2::jsonb, quota_at = CASE WHEN $2::jsonb IS NULL THEN NULL ELSE now() END WHERE id = $1', [saved.id, checked.quota ? JSON.stringify(checked.quota) : null]);
    }
  });
  if (!changes.key) return;
  await forgetModelList(saved.id);
  if (models) await getModelList({ source: sourceOfKey(saved.id), keyId: saved.id }, async () => models);
}

export async function testKey(profileId, id) {
  const saved = await findKey(profileId, id);
  try {
    const key = openKey(saved);
    const { answer } = await checkKey(profileId, saved, key, saved.model_info || { tools: true });
    await saveStatus(saved, 'connected', await readQuota(saved.provider, key, answer));
  } catch (err) {
    if (err.kind) await saveStatus(saved, err.kind);
    throw err;
  }
}

export async function removeKey(profileId, id) {
  const { rowCount } = await query('DELETE FROM public.ai_keys WHERE profile_id = $1 AND id::text = $2', [profileId, String(id)]);
  if (!rowCount) throw httpError(404, 'You have no such key.');
}

/**
 * The models a person can choose from: { models, fetchedAt, problem }, asked from the provider and kept for some hours.
 * With `keyId` those of a saved key, with `key` those of a key that is being added, otherwise the general list of the
 * provider. `needsKey` says that the provider shows its list only to a key.
 */
export async function listModels({ id: profileId, role }, { keyId, provider, key: typedKey, refresh } = {}) {
  const saved = keyId === undefined ? null : await findKey(profileId, keyId);
  const id = saved?.provider || provider;
  const { defaultModel } = getProvider(id);
  const { key } = readInput({ key: typedKey });
  if (key) return { models: await loadModels(id, key), fetchedAt: new Date() };
  if (saved) return getModelList({ source: sourceOfKey(saved.id), keyId: saved.id, refresh: refresh === true }, () => loadModels(id, openKey(saved)));
  const sharedKey = sharedListKey(id, role);
  if (sharedKey === null) return { models: [defaultModel], needsKey: true };
  return getModelList({ source: `shared:${id}`, refresh: refresh === true }, () => loadModels(id, sharedKey));
}

async function readWorkspaceChoice(user, { workspaceModel: model, workspaceMode: mode }) {
  if (model === undefined) return null;
  if (!mayUseWorkspaceCopilot(user.role)) throw httpError(403, 'Only the Founder, Admins and Founding Advisors choose the model of the workspace AI.');
  if (model === null) return { model, mode: null };
  const { models } = await listModels(user, { provider: 'gemini' });
  const known = models.find(({ id }) => id === model);
  if (!known || (mode && !known.modes.includes(mode))) throw httpError(400, 'Choose a model and an effort from the list.');
  return { model, mode: mode || 'normal' };
}

/** Saves which AI answers first, what happens when it fails, and for leadership the model of the workspace AI. */
export async function saveChoice(user, { preferred, fallback, ...workspace } = {}) {
  const isWorkspace = preferred === WORKSPACE;
  const isOwn = (await loadKeys(user.id)).some(({ id, enabled }) => enabled && id === preferred);
  if ((!isWorkspace && !isOwn) || !FALLBACKS.includes(fallback)) throw httpError(400, 'Choose the workspace AI or one of your keys that is switched on, and what happens when it fails.');
  const chosen = await readWorkspaceChoice(user, workspace);
  await query(
    `INSERT INTO public.user_settings (profile_id, ai_provider, ai_key_id, ai_fallback, ai_workspace_model, ai_workspace_mode) VALUES ($1, $2, $3, $4, $6, $7)
     ON CONFLICT (profile_id) DO UPDATE SET ai_provider = EXCLUDED.ai_provider, ai_key_id = EXCLUDED.ai_key_id, ai_fallback = EXCLUDED.ai_fallback,
       ai_workspace_model = CASE WHEN $5 THEN EXCLUDED.ai_workspace_model ELSE user_settings.ai_workspace_model END, ai_workspace_mode = CASE WHEN $5 THEN EXCLUDED.ai_workspace_mode ELSE user_settings.ai_workspace_mode END`,
    [user.id, isWorkspace ? WORKSPACE : 'own', isWorkspace ? null : preferred, fallback, Boolean(chosen), chosen?.model ?? null, chosen?.mode ?? null]
  );
}

/** The AIs to try, one after the other. */
function planOrder(keys, { preferred, fallback }, hasWorkspace) {
  const own = keys.filter(({ enabled }) => enabled).map(({ id }) => id);
  const first = preferred === WORKSPACE && !hasWorkspace ? own[0] : preferred;
  const others = { all: [...own, WORKSPACE], keys: own, [WORKSPACE]: [WORKSPACE], none: [] }[fallback];
  return [...new Set([first, ...others])].filter((id) => (id === WORKSPACE ? hasWorkspace : id));
}

// Google refuses a search that the plan does not include in the same way as one above the limit.
const SEARCH_HELP = "Google's free plan has no web search. A Google key with billing, or a key of another provider in Settings, can search.";
const failureOf = (err, name, feature) => {
  if (feature === 'research' && err.kind === 'limited') err.message = `${name} has no web search left for your key.`;
  return err;
};

/**
 * Answers with the person's own keys and the workspace AI, in the order that person chose.
 *
 * `answer({ provider, name, readsPdf, model, ask })` returns the result; `ask` already knows the key, the model
 * and the mode. `withWorkspace(startedAt, choice)` does the same with the shared keys; without it, only own keys are used.
 * When a later AI answered, `notice` tells the person why. When none did, the error names every reason.
 */
export async function askAi({ id: profileId, role }, feature, answer, { withWorkspace, allowWorkspace = true } = {}) {
  const startedAt = Date.now();
  const keys = await loadKeys(profileId);
  const choice = await loadChoice(profileId, keys);
  const order = planOrder(keys, choice, allowWorkspace);
  if (!order.length) throw Object.assign(httpError(409, 'Add an AI key in Settings to use this.'), { code: 'AI_SETUP_NEEDED' });

  const askWorkspace = withWorkspace || (() => answer({ ...openWorkspaceAi({ id: profileId, role }, feature, startedAt, choice), model: null }));
  const askOwn = async (saved, name) => {
    const { id: keyId, provider } = saved;
    const model = (feature === 'research' && AI_PROVIDERS[provider].searchModel) || saved.model;
    if (feature === 'copilot' && saved.model_info?.tools === false) {
      throw httpError(409, `${saved.model} cannot use tools, and the Copilot needs them to look things up and do things. Choose another model for ${name}.`);
    }
    const key = openKey(saved);
    let quota = null;
    const ask = async (request) => {
      const given = await explained(provider, name, model, () => askRecorded({ profileId, keyId, provider, feature }, { mode: saved.mode, ...request, model, key }));
      quota = given.quota || quota;
      if (!given.text && !given.toolCalls.length) throw httpError(502, `${name} returned an empty answer.`);
      return { ...given, model };
    };
    const result = await answer({ provider, name, readsPdf: AI_PROVIDERS[provider].readsPdf, model, ask });
    if (saved.status !== 'connected' || quota) await saveStatus(saved, 'connected', quota);
    return result;
  };

  const failures = [];
  for (const id of order) {
    if (failures.length && Date.now() - startedAt > LAST_START_MS) break;
    const saved = keys.find((key) => key.id === id);
    const hasSeveral = saved && keys.filter(({ provider }) => provider === saved.provider).length > 1;
    const name = saved ? `${AI_PROVIDERS[saved.provider].name}${hasSeveral ? ` (${saved.label})` : ''}` : 'The workspace AI';
    try {
      const result = await (saved ? askOwn(saved, name) : askWorkspace(startedAt, choice));
      return failures.length ? { ...result, notice: [...failures.map(({ message }) => message), `${name} answered instead.`, result.notice].filter(Boolean).join(' ') } : result;
    } catch (err) {
      if (!err.statusCode) throw err;
      // A web search has limits of its own, which say nothing about the key.
      if (saved && err.kind && err.kind !== saved.status && feature !== 'research') await saveStatus(saved, err.kind);
      failures.push(Object.assign(failureOf(err, name, feature), { isShared: !saved }));
    }
  }
  const main = failures.find(({ isShared }) => isShared) || failures[0];
  const help = feature === 'research' && failures.some(({ statusCode }) => statusCode === 429) ? [SEARCH_HELP] : [];
  throw Object.assign(httpError(main.statusCode, [...failures.map(({ message }) => message), ...help].join(' ')), { retryAfter: main.retryAfter });
}
