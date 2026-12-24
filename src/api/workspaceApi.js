import { apiRequest } from './apiRequest.js';
import { supabase } from './supabase.js';

const BUCKET = 'workspace-files';
const LINK_SECONDS = 10 * 60;
export const MAX_FILE_BYTES = 20 * 1024 * 1024;

/** 'a=1&b=2' without the empty values, starting with '?' when there is something. */
export function toQuery(values = {}) {
  const query = new URLSearchParams(Object.entries(values).filter(([, value]) => value !== undefined && value !== null && value !== '')).toString();
  return query && `?${query}`;
}

/** Calls of one part of the API, e.g. const { get, post } = callsTo('/requests'). */
export const callsTo = (base) => ({
  get: (path, query) => apiRequest(`${base}${path}${toQuery(query)}`),
  post: (path, body = {}) => apiRequest(`${base}${path}`, { method: 'POST', body }),
  put: (path, body = {}) => apiRequest(`${base}${path}`, { method: 'PUT', body }),
  remove: (path) => apiRequest(`${base}${path}`, { method: 'DELETE' })
});

const { get, put } = callsTo('/workspace');

export const workspaceApi = {
  getSettings: async () => (await get('/settings')).settings,
  saveSettings: async (settings) => (await put('/settings', settings)).settings,

  async getNotificationPreferences(profileId) {
    const { data, error } = await supabase.from('user_settings').select('notification_preferences').eq('profile_id', profileId).maybeSingle();
    if (error) throw error;
    return data?.notification_preferences || {};
  },
  saveNotificationPreferences: async (preferences) => (await put('/notification-preferences', preferences)).preferences
};

/** Files of requests, articles, incidents and other records. The server connects an uploaded file with its record. */
export const workspaceFiles = {
  /** Uploads and returns [{ path, name }] for the server. When one fails, the others are taken back. */
  async upload(files) {
    const { data: { session }, error: sessionError } = await supabase.auth.getSession();
    if (sessionError || !session) throw sessionError || new Error('Please sign in again.');
    const uploaded = [];
    try {
      for (const file of files) {
        if (file.size > MAX_FILE_BYTES) throw new Error(`"${file.name}" is larger than 20 MB.`);
        const extension = file.name.includes('.') ? file.name.split('.').pop().replace(/[^\w]/g, '').slice(0, 10) : 'bin';
        const path = `${session.user.id}/${crypto.randomUUID()}.${extension}`;
        const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type || undefined });
        if (error) throw new Error(`"${file.name}" could not be uploaded. Pictures, PDF, Office, text and ZIP files are accepted.`, { cause: error });
        uploaded.push({ path, name: file.name });
      }
      return uploaded;
    } catch (err) {
      await workspaceFiles.discard(uploaded);
      throw err;
    }
  },

  /** Removes uploads whose record was not saved. */
  async discard(files) {
    if (!files.length) return;
    const { error } = await supabase.storage.from(BUCKET).remove(files.map(({ path }) => path));
    if (error) console.error('Uploaded files without a record remain until the next storage check:', error);
  },

  /** Uploads, then runs `save(files)`. When saving fails, the uploads are removed. */
  async saveWith(files, save) {
    const uploaded = files.length ? await workspaceFiles.upload(files) : [];
    try {
      return await save(uploaded);
    } catch (err) {
      await workspaceFiles.discard(uploaded);
      throw err;
    }
  },

  /** An address that works for ten minutes. */
  async getUrl(path, { downloadAs } = {}) {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, LINK_SECONDS, downloadAs ? { download: downloadAs } : undefined);
    if (error) throw error;
    return data.signedUrl;
  }
};
