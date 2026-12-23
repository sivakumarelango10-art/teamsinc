import { supabase } from './supabase.js';

/**
 * Deletes one row. Row security silently skips rows a person may not delete, so an answer
 * without the row means nothing happened and has to reach the user.
 */
export async function deleteRow(table, id) {
  const { data, error } = await supabase.from(table).delete().eq('id', id).select('id');
  if (error?.code === '23503') throw new Error('Other records still depend on this. Remove or hand over those first.');
  if (error) throw error;
  if (data.length === 0) throw new Error('Nothing was deleted. It is already gone, or you do not have permission to delete it.');
}
