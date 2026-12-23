import { supabase } from './supabase.js';

const MAX_PICTURE_BYTES = 5 * 1024 * 1024;
const EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/** Returns what is wrong with a chosen picture, or ''. */
export function validatePicture(file) {
  if (!EXTENSIONS[file?.type]) return 'Choose a PNG, JPG or WebP image.';
  if (file.size > MAX_PICTURE_BYTES) return 'Choose an image smaller than 5 MB.';
  return '';
}

/**
 * Stores a profile ('avatar') or group ('group') picture and returns its address. The database
 * removes a picture from storage once nothing shows it any more.
 */
export async function uploadPicture(file, kind) {
  const problem = validatePicture(file);
  if (problem) throw new Error(problem);
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Sign in again to upload an image.');
  const path = `avatars/${user.id}/${kind}_${crypto.randomUUID()}.${EXTENSIONS[file.type]}`;
  const { error } = await supabase.storage.from('avatars').upload(path, file, { contentType: file.type, cacheControl: '3600' });
  if (error) throw new Error('The picture could not be uploaded. Please try again.');
  return supabase.storage.from('avatars').getPublicUrl(path).data.publicUrl;
}
