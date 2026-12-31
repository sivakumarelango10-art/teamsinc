import { supabase } from './supabase.js';

export const authApi = {
  async signInWithGoogle() {
    if (!supabase) throw new Error('Sign-in is not configured for this deployment.');
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin }
    });
    if (error) throw error;
  },

  /** For the few accounts that were given a password, such as those of the demo and the testers of the Microsoft Store. */
  async signInWithPassword(email, password) {
    if (!supabase) throw new Error('Sign-in is not configured for this deployment.');
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error?.code === 'invalid_credentials') throw new Error('This e-mail address and password do not belong together.');
    if (error) throw error;
  },

  async signOut() {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
  },

  /** The profile the Founder registered for this account, or null when there is none. */
  async getOwnProfile(authUserId) {
    const { data, error } = await supabase.from('profiles').select('*').eq('auth_user_id', authUserId).maybeSingle();
    if (error) throw error;
    return data;
  }
};
