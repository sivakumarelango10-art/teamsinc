import { supabase } from './supabase.js';
import { uploadPicture } from './pictureApi.js';
import { cleanUpDeletedFiles } from './storageCleanupApi.js';
import { invalidateUsersCache } from './usersApi.js';

const BUCKET = 'profile-media';
const LINK_SECONDS = 60 * 60;
const MAX_FILE_BYTES = 25 * 1024 * 1024;

const MEDIA_TYPES = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov'
};
const RESUME_TYPES = {
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx'
};
export const MEDIA_ACCEPT = Object.keys(MEDIA_TYPES).join(',');
export const RESUME_ACCEPT = Object.keys(RESUME_TYPES).join(',');

/** Uploads a file, then saves its record. Without a record nobody could find the file again. */
async function storeFile(path, file, saveRecord) {
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type });
  if (error) throw new Error('The file could not be uploaded. Please try again.');
  try {
    await saveRecord();
  } catch (err) {
    await supabase.storage.from(BUCKET).remove([path]);
    throw err;
  }
}

const checkFile = (file, types, description) => {
  if (!types[file?.type]) throw new Error(`Choose ${description}.`);
  if (file.size > MAX_FILE_BYTES) throw new Error('Choose a file smaller than 25 MB.');
};

export const profileApi = {
  /** A person's profile with only the fields they share with the signed-in person. */
  async getProfile(profileId) {
    const { data: profile, error } = await supabase.rpc('get_profile', { p_profile_id: profileId });
    if (error) throw error;
    if (!profile) return null;

    const paths = [...profile.media.map((item) => item.path), profile.resume?.path].filter(Boolean);
    if (paths.length === 0) return profile;
    const { data: links, error: linkError } = await supabase.storage.from(BUCKET).createSignedUrls(paths, LINK_SECONDS);
    if (linkError) throw linkError;
    const urls = new Map(links.map(({ path, signedUrl }) => [path, signedUrl]));
    return {
      ...profile,
      media: profile.media.map((item) => ({ ...item, url: urls.get(item.path) })),
      resume: profile.resume && { ...profile.resume, url: urls.get(profile.resume.path) }
    };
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

  /** Bio, phone, links and who may see them. */
  async saveDetails(profileId, details) {
    const { error } = await supabase
      .from('profile_details')
      .upsert({ ...details, profile_id: profileId, updated_at: new Date().toISOString() }, { onConflict: 'profile_id' });
    if (error) throw error;
  },

  async saveResume(profileId, file) {
    checkFile(file, RESUME_TYPES, 'a PDF or Word document');
    const path = `${profileId}/resume/${crypto.randomUUID()}.${RESUME_TYPES[file.type]}`;
    await storeFile(path, file, () => profileApi.saveDetails(profileId, { resume_path: path, resume_name: file.name.slice(0, 200) }));
    cleanUpDeletedFiles();
  },

  async removeResume(profileId) {
    await profileApi.saveDetails(profileId, { resume_path: null, resume_name: null });
    cleanUpDeletedFiles();
  },

  async addMedia(profileId, file) {
    checkFile(file, MEDIA_TYPES, 'a photo (JPG, PNG, WebP, GIF) or a video (MP4, WebM, MOV)');
    const path = `${profileId}/media/${crypto.randomUUID()}.${MEDIA_TYPES[file.type]}`;
    await storeFile(path, file, async () => {
      const { error } = await supabase
        .from('profile_media')
        .insert({ profile_id: profileId, path, media_type: file.type.split('/')[0] });
      if (error) throw error;
    });
  },

  async deleteMedia(mediaId) {
    const { error } = await supabase.from('profile_media').delete().eq('id', mediaId).select('id').single();
    if (error) throw error;
    cleanUpDeletedFiles();
  }
};
