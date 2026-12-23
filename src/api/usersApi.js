import { supabase } from './supabase.js';
import { deleteRow } from './deleteRow.js';
import { cleanUpDeletedFiles } from './storageCleanupApi.js';

// A short cache keeps moving between pages instant.
const CACHE_TTL_MS = 15000;
let cache = { users: null, time: 0 };

export const invalidateUsersCache = () => {
  cache = { users: null, time: 0 };
};

/** Row security and triggers decide who may manage whom; refusals surface as errors. */
export const usersApi = {
  async getUsers(forceRefresh = false) {
    if (!forceRefresh && cache.users && Date.now() - cache.time < CACHE_TTL_MS) return cache.users;
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .order('role', { ascending: false })
      .order('full_name', { ascending: true });
    if (error) throw error;
    cache = { users: data, time: Date.now() };
    return data;
  },

  async createUser({ full_name, email, role = 'MEMBER', is_active = true }) {
    const { data, error } = await supabase
      .from('profiles')
      .insert({ full_name: full_name.trim(), email: email.trim().toLowerCase(), role, is_active })
      .select()
      .single();
    if (error?.code === '23505') throw new Error(`A user with email "${email.trim()}" already exists.`);
    if (error) throw error;
    invalidateUsersCache();
    return data;
  },

  async updateUser(id, updates) {
    const { data, error } = await supabase
      .from('profiles')
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    invalidateUsersCache();
    return data;
  },

  async deleteUser(id) {
    await deleteRow('profiles', id);
    invalidateUsersCache();
    cleanUpDeletedFiles();
  }
};
