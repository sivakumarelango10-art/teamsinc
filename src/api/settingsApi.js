import { supabase } from './supabase.js';

export const settingsApi = {
  /** The saved theme, or null when this person never chose one. */
  async getTheme(profileId) {
    const { data, error } = await supabase.from('user_settings').select('theme').eq('profile_id', profileId).maybeSingle();
    if (error) throw error;
    return data?.theme ?? null;
  },

  async saveTheme(profileId, theme) {
    const { error } = await supabase
      .from('user_settings')
      .upsert({ profile_id: profileId, theme, updated_at: new Date().toISOString() }, { onConflict: 'profile_id' });
    if (error) throw error;
  }
};
