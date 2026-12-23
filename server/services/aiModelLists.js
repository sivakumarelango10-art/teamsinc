import { query } from '../db.js';
import { AI_PROVIDERS } from './aiProviders.js';
import { workspaceKeys } from './workspaceAi.js';

const FRESH_FOR = '6 hours';

/** 'key:<id>' holds what one key can use. 'shared:<provider>' is for everybody, from before a key was entered. */
export const sourceOfKey = (id) => `key:${id}`;

const readList = async (source) => (await query(
  `SELECT models, fetched_at AS "fetchedAt", fetched_at > now() - interval '${FRESH_FOR}' AS "isFresh" FROM public.ai_model_lists WHERE source = $1`, [source])).rows[0];

/**
 * The models of a source: { models, fetchedAt, problem }. Asks the provider when the saved list is old or `refresh` is
 * set. When the provider does not answer, the saved list is returned with the `problem`, so that the page can say so.
 */
export async function getModelList({ source, keyId = null, refresh = false }, load) {
  const saved = await readList(source);
  if (saved?.isFresh && !refresh) return { models: saved.models, fetchedAt: saved.fetchedAt };
  let models;
  try {
    models = await load();
  } catch (err) {
    if (!saved || !err.statusCode) throw err;
    return { models: saved.models, fetchedAt: saved.fetchedAt, problem: err.message };
  }
  const { rows: [{ fetchedAt }] } = await query(
    `INSERT INTO public.ai_model_lists (source, key_id, models) VALUES ($1, $2, $3)
     ON CONFLICT (source) DO UPDATE SET models = EXCLUDED.models, fetched_at = now() RETURNING fetched_at AS "fetchedAt"`, [source, keyId, JSON.stringify(models)]);
  return { models, fetchedAt };
}

/** Another key can use other models. */
export const forgetModelList = (id) => query('DELETE FROM public.ai_model_lists WHERE source = $1', [sourceOfKey(id)]);

/** A key of the app that may ask for the general list of a provider, or null. The list says nothing about the person. */
export function sharedListKey(provider, role) {
  if (AI_PROVIDERS[provider].hasPublicList) return '';
  return workspaceKeys(role)[provider] || null;
}
