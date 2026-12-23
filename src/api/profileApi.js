import { apiRequest } from './apiRequest.js';
import { supabase } from './supabase.js';
import { uploadPicture } from './pictureApi.js';
import { cleanUpDeletedFiles } from './storageCleanupApi.js';
import { invalidateUsersCache } from './usersApi.js';

const BUCKET = 'profile-media'; // resumes
const LINK_SECONDS = 60 * 60;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

const RESUME_TYPES = {
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx'
};
const RESUME_EXTENSIONS = Object.values(RESUME_TYPES);
export const RESUME_ACCEPT = [...Object.keys(RESUME_TYPES), ...RESUME_EXTENSIONS.map((extension) => `.${extension}`)].join(',');

/** The type of a resume, or null. Some phones and computers without Word do not name it, so the file name decides then. */
export function resumeTypeOf({ name, type }) {
  if (RESUME_TYPES[type]) return type;
  if (type && type !== 'application/octet-stream') return null;
  const extension = name.split('.').pop().toLowerCase();
  return Object.keys(RESUME_TYPES).find((known) => RESUME_TYPES[known] === extension) || null;
}

export const profileApi = {
  /** A person's profile with only the fields they share with the signed-in person. */
  async getProfile(profileId) {
    const { data: profile, error } = await supabase.rpc('get_profile', { p_profile_id: profileId });
    if (error) throw error;
    if (!profile) return null;

    if (!profile.resume) return profile;
    const { data: link, error: linkError } = await supabase.storage.from(BUCKET).createSignedUrl(profile.resume.path, LINK_SECONDS);
    if (linkError) throw linkError;
    return { ...profile, resume: { ...profile.resume, url: link.signedUrl } };
  },

  /** Name and picture, which everybody can see. */
  async updateProfile(profileId, updates) {
    const { data, error } = await supabase
      .from('profiles')
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq('id', profileId)
      .select()
      .single();
    if (error) throw error;
    invalidateUsersCache();
    cleanUpDeletedFiles();
    return data;
  },

  uploadAvatar: (file) => uploadPicture(file, 'avatar'),

  /** Everything on the profile but the name and picture, and who may see it. */
  async saveDetails(profileId, details) {
    const { error } = await supabase
      .from('profile_details')
      .upsert({ ...details, profile_id: profileId, updated_at: new Date().toISOString() }, { onConflict: 'profile_id' });
    if (error) throw error;
  },

  /** Saves checked form values: the name everybody sees, and the details with their own privacy. */
  async saveFields(person, { full_name: fullName = person.full_name, ...details }) {
    await profileApi.saveDetails(person.id, details);
    if (fullName !== person.full_name) await profileApi.updateProfile(person.id, { full_name: fullName });
  },

  async saveResume(profileId, file) {
    const type = resumeTypeOf(file);
    if (!type) throw new Error('Choose a PDF or Word document.');
    if (!file.size) throw new Error('This file is empty. Choose another one.');
    if (file.size > MAX_FILE_BYTES) throw new Error('Choose a file smaller than 10 MB.');
    const path = `${profileId}/resume/${crypto.randomUUID()}.${RESUME_TYPES[type]}`;
    // Storage checks the type of the file itself.
    const { error } = await supabase.storage.from(BUCKET).upload(path, file.type === type ? file : new Blob([file], { type }), { contentType: type });
    if (error) throw new Error('The file could not be uploaded. Please try again.');
    try {
      await profileApi.saveDetails(profileId, { resume_path: path, resume_name: file.name.slice(0, 200) });
    } catch (err) {
      await supabase.storage.from(BUCKET).remove([path]); // without a record nobody could find the file again
      throw err;
    }
    cleanUpDeletedFiles();
  },

  /** What an AI service finds in the saved resume, as form values: { values, email, provider }. Nothing is saved. */
  readResume: () => apiRequest('/ai/resume', { method: 'POST' }),

  async removeResume(profileId) {
    await profileApi.saveDetails(profileId, { resume_path: null, resume_name: null });
    cleanUpDeletedFiles();
  }
};
