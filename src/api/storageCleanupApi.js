import { supabase } from './supabase.js';

let running = null;

async function removePendingFiles() {
  const { data, error } = await supabase.rpc('get_pending_file_deletions');
  if (error) throw error;
  const byBucket = new Map();
  for (const { bucket_id: bucket, name } of data || []) byBucket.set(bucket, [...(byBucket.get(bucket) || []), name]);
  for (const [bucket, names] of byBucket) {
    const { error: removeError } = await supabase.storage.from(bucket).remove(names);
    if (removeError) throw removeError;
  }
}

/**
 * Removes the files of records this person deleted. The database queues them (migration 024) and
 * keeps them queued until they are gone, so a failed run is only postponed until the next one.
 */
export function cleanUpDeletedFiles() {
  if (!supabase) return Promise.resolve();
  running ??= removePendingFiles()
    .catch((err) => console.warn('Deleted files will be cleaned up later:', err?.message || err))
    .finally(() => { running = null; });
  return running;
}

/** Founder only: counts files and groups nothing uses any more; with remove, deletes them. */
export async function checkUnusedStorage({ remove = false } = {}) {
  const { data, error } = await supabase.rpc('check_unused_storage', { p_queue: remove });
  if (error) throw error;
  if (remove) await cleanUpDeletedFiles();
  return data[0];
}
