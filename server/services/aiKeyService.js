import { query, transaction } from '../db.js';
import { httpError } from '../utils/httpError.js';
import { canStoreKeys, decryptKey, encryptKey, requireSecret } from './aiKeyCipher.js';
import { AI_PROVIDERS, explainFailure } from './aiProviders.js';

const WORKSPACE = 'workspace';
const NONE = 'none';
const CHECK_MS = 20_000;

function getProvider(id) {
  if (!Object.hasOwn(AI_PROVIDERS, id)) throw httpError(404, 'This AI provider is not supported.');
  return AI_PROVIDERS[id];
}

const loadKeys = async (profileId) => (await query('SELECT * FROM public.ai_keys WHERE profile_id = $1', [profileId])).rows
  .filter(({ provider }) => Object.hasOwn(AI_PROVIDERS, provider));

export const hasOwnKeys = async (profileId) => (await loadKeys(profileId)).length > 0;

async function findKey(profileId, provider) {
  const { rows } = await query('SELECT * FROM public.ai_keys WHERE profile_id = $1 AND provider = $2', [profileId, provider]);
  return rows[0];
}

async function loadChoice(profileId, keys) {
  const { rows } = await query('SELECT ai_provider, ai_fallback FROM public.user_settings WHERE profile_id = $1', [profileId]);
  const isSaved = (id) => keys.some(({ provider }) => provider === id);
  const { ai_provider: preferred, ai_fallback: fallback } = rows[0] || {};
  return {
    preferred: isSaved(preferred) ? preferred : WORKSPACE,
    fallback: fallback === NONE || isSaved(fallback) ? fallback : WORKSPACE
  };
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

/** A request with someone's own key. Failures come back as errors that person can read. */
async function askProvider(id, request) {
  const { name, ask } = AI_PROVIDERS[id];
  try {
    return await ask(request);
  } catch (err) {
    if (!err.kind) throw err;
    console.error(`[AI] ${id} failed with a personal key:`, err.kind, err.status || err.reason);
    const { statusCode, message } = explainFailure(err.kind, name, request.model);
    throw Object.assign(httpError(statusCode, message), { kind: err.kind, retryAfter: err.retryAfter });
  }
}

/** A tiny request: only a real answer shows that the key, the model and the quota work. */
const checkKey = (provider, model, key) => askProvider(provider, { model, key, prompt: 'Reply with OK.', maxTokens: 16, timeoutMs: CHECK_MS });

// Compares the stored key, because it can be replaced while a request is on its way.
const saveStatus = ({ profile_id: profileId, provider, encrypted_key: stored }, status) => query(
  'UPDATE public.ai_keys SET status = $4, checked_at = now() WHERE profile_id = $1 AND provider = $2 AND encrypted_key = $3', [profileId, provider, stored, status]
);

/** Everything the settings page shows. Of a key itself, that is only the last four characters. */
export async function getAiSettings(profileId) {
  const keys = await loadKeys(profileId);
  return {
    available: canStoreKeys(),
    ...(await loadChoice(profileId, keys)),
    providers: Object.entries(AI_PROVIDERS).map(([id, { name, keyPage, models }]) => {
      const saved = keys.find(({ provider }) => provider === id);
      return { id, name, keyPage, models, key: saved ? { lastFour: saved.last_four, model: saved.model, status: saved.status, checkedAt: saved.checked_at } : null };
    })
  };
}

function readInput({ key, model } = {}) {
  if (key !== undefined && (typeof key !== 'string' || !/^[\x21-\x7e]{16,500}$/.test(key.trim()))) {
    throw httpError(400, 'This is not a complete API key. Copy it again from the page of the provider.');
  }
  if (model !== undefined && (typeof model !== 'string' || !/^[\w~][\w.:~/-]{0,99}$/.test(model.trim()))) {
    throw httpError(400, 'Enter the model as the provider writes it, such as openai/gpt-oss-120b.');
  }
  return { key: key?.trim(), model: model?.trim() };
}

/** Adds or replaces a key, or changes only its model. Nothing is saved unless the provider accepts it. */
export async function saveKey(profileId, provider, input) {
  const { models } = getProvider(provider);
  const { key: newKey, model: newModel } = readInput(input);
  requireSecret();
  const saved = await findKey(profileId, provider);
  if (!newKey && !saved) throw httpError(400, 'Enter your API key.');

  const key = newKey || openKey(saved);
  const model = newModel || saved?.model || models[0].id;
  let status = 'connected';
  try {
    await checkKey(provider, model, key);
  } catch (err) {
    if (err.kind !== 'limited') throw err;
    status = 'limited'; // the key itself is fine
  }

  await transaction(async (client) => {
    await client.query(
      `INSERT INTO public.ai_keys (profile_id, provider, encrypted_key, last_four, model, status) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (profile_id, provider) DO UPDATE SET encrypted_key = EXCLUDED.encrypted_key, last_four = EXCLUDED.last_four,
         model = EXCLUDED.model, status = EXCLUDED.status, checked_at = now()`,
      [profileId, provider, encryptKey(key, { profileId, provider }), key.slice(-4), model, status]
    );
    // The first key is used at once. A choice made earlier stays.
    await client.query(
      `INSERT INTO public.user_settings (profile_id, ai_provider) VALUES ($1, $2)
       ON CONFLICT (profile_id) DO UPDATE SET ai_provider = COALESCE(user_settings.ai_provider, EXCLUDED.ai_provider)`,
      [profileId, provider]
    );
  });
}

export async function testKey(profileId, provider) {
  const { name } = getProvider(provider);
  const saved = await findKey(profileId, provider);
  if (!saved) throw httpError(404, `You have no ${name} key.`);
  try {
    await checkKey(provider, saved.model, openKey(saved));
    await saveStatus(saved, 'connected');
  } catch (err) {
    if (err.kind) await saveStatus(saved, err.kind);
    throw err;
  }
}

export async function removeKey(profileId, provider) {
  const { name } = getProvider(provider);
  await transaction(async (client) => {
    const { rowCount } = await client.query('DELETE FROM public.ai_keys WHERE profile_id = $1 AND provider = $2', [profileId, provider]);
    if (!rowCount) throw httpError(404, `You have no ${name} key.`);
    // The fallback moves up when the preferred key goes.
    await client.query(
      `UPDATE public.user_settings SET
         ai_provider = CASE WHEN ai_provider = $2 THEN NULLIF(NULLIF(ai_fallback, '${WORKSPACE}'), '${NONE}') ELSE ai_provider END,
         ai_fallback = CASE WHEN ai_fallback = $2 OR (ai_provider = $2 AND ai_fallback <> '${NONE}') THEN '${WORKSPACE}' ELSE ai_fallback END
       WHERE profile_id = $1`, [profileId, provider]
    );
  });
}

export async function saveChoice(profileId, { preferred, fallback } = {}) {
  const own = (await loadKeys(profileId)).map(({ provider }) => provider);
  if (![WORKSPACE, ...own].includes(preferred) || ![WORKSPACE, NONE, ...own].includes(fallback) || (preferred === fallback && preferred !== WORKSPACE)) {
    throw httpError(400, 'Choose the workspace AI or a provider you added a key for, and another one as the fallback.');
  }
  await query(
    `INSERT INTO public.user_settings (profile_id, ai_provider, ai_fallback) VALUES ($1, $2, $3)
     ON CONFLICT (profile_id) DO UPDATE SET ai_provider = EXCLUDED.ai_provider, ai_fallback = EXCLUDED.ai_fallback`, [profileId, preferred, fallback]
  );
}

/**
 * Answers with the person's own keys in the order they chose, then with the workspace AI if they allow that.
 *
 * `withOwnKey({ provider, name, readsPdf, model, ask })` returns the answer; `ask` already knows the key and
 * the model. `withWorkspace()` does the same with the shared keys. When a fallback answered, `notice` in the
 * result tells the person why. When nothing answered, the error names every reason.
 */
export async function askAi(profileId, withOwnKey, withWorkspace) {
  const keys = await loadKeys(profileId);
  const { preferred, fallback } = await loadChoice(profileId, keys);
  const order = preferred === WORKSPACE ? [] : [preferred, fallback];
  const failures = [];
  for (const saved of order.map((id) => keys.find(({ provider }) => provider === id)).filter(Boolean)) {
    const { provider, model } = saved;
    const { name, readsPdf } = AI_PROVIDERS[provider];
    try {
      const key = openKey(saved);
      const ask = async (request) => {
        const answer = await askProvider(provider, { ...request, model, key });
        if (!answer.text) throw httpError(502, `${name} returned an empty answer.`);
        return answer;
      };
      const answer = await withOwnKey({ provider, name, readsPdf, model, ask });
      if (saved.status !== 'connected') await saveStatus(saved, 'connected');
      return failures.length ? { ...answer, notice: `${failures[0].message} ${name} answered instead.` } : answer;
    } catch (err) {
      if (!err.statusCode) throw err;
      if (err.kind && err.kind !== saved.status) await saveStatus(saved, err.kind);
      failures.push(err);
    }
  }
  if (!failures.length) return withWorkspace();
  const reasons = failures.map(({ message }) => message).join(' ');
  if (fallback === WORKSPACE) {
    try {
      return { ...(await withWorkspace()), notice: `${reasons} The workspace AI answered instead.` };
    } catch (err) {
      if (err.statusCode) err.message = `${reasons} ${err.message}`;
      throw err;
    }
  }
  throw Object.assign(httpError(failures[0].statusCode, reasons), { retryAfter: failures[0].retryAfter });
}
