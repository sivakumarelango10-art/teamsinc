import { supabase } from './supabase.js';
import { cleanUpDeletedFiles } from './storageCleanupApi.js';

const ATTACHMENT_BUCKET = 'chat-attachments';
const SIGNED_URL_SECONDS = 60 * 60 * 24 * 7;
const MESSAGE_COLUMNS = 'id, content, sender_id, sender_name, sender_email, sender_role, file_url, file_name, file_size, file_type, channel, group_id, mentions, metadata, created_at';

const getSignedAttachmentPath = (url) => {
  const match = /\/storage\/v1\/object\/sign\/chat-attachments\/([^?]+)/.exec(url || '');
  return match ? decodeURIComponent(match[1]) : null;
};

/** Attachment links are signed for seven days, so older records need a fresh link when loaded. */
export async function refreshAttachmentUrls(rows, field = 'file_url') {
  const paths = [...new Set(rows.map((row) => getSignedAttachmentPath(row[field])).filter(Boolean))];
  if (paths.length === 0) return rows;
  try {
    const { data, error } = await supabase.storage.from(ATTACHMENT_BUCKET).createSignedUrls(paths, SIGNED_URL_SECONDS);
    if (error) throw error;
    const fresh = new Map((data || []).filter((row) => row.signedUrl).map((row) => [row.path, row.signedUrl]));
    return rows.map((row) => {
      const url = fresh.get(getSignedAttachmentPath(row[field]));
      return url ? { ...row, [field]: url } : row;
    });
  } catch (err) {
    console.warn('Could not refresh attachment links:', err?.message);
    return rows;
  }
}

/** Storage folder of a chat room: 'general', 'leadership', 'group_<id>' or 'dm_<id>'. */
export function getRoomFolder(roomId) {
  if (roomId.startsWith('group_')) return `groups/${roomId.slice(6)}`;
  if (roomId.startsWith('dm_')) return `direct/${roomId.slice(3)}`;
  return `channels/${roomId}`;
}

/** 'image', 'video', 'audio' or 'document'. */
export function getAttachmentType(file) {
  const kind = (file.type || '').split('/')[0];
  if (['image', 'video', 'audio'].includes(kind)) return kind;
  if (/\.(png|jpe?g|webp|gif)$/i.test(file.name)) return 'image';
  if (/\.(mp4|mov|avi|mkv|webm)$/i.test(file.name)) return 'video';
  if (/\.(mp3|wav|ogg|m4a|aac|opus)$/i.test(file.name)) return 'audio';
  return 'document';
}

/** Stores a message once: sent again with the same id, because no answer arrived, it returns the stored one. */
export async function insertMessage(table, columns, row) {
  const { data, error } = await supabase.from(table).insert([row]).select(columns).single();
  if (error?.code === '23505') {
    const { data: stored, error: failure } = await supabase.from(table).select(columns).eq('id', row.id).single();
    if (failure) throw failure;
    return stored;
  }
  if (error) throw error;
  return data;
}

export const chatApi = {
  /** Group messages use the same table: pass channel 'group' together with the group id. */
  async getMessages(limit = 100, before = null, channel = 'general', groupId = null) {
    let query = supabase
      .from('messages')
      .select(MESSAGE_COLUMNS)
      .eq('channel', channel)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (groupId) query = query.eq('group_id', groupId);
    if (before) query = query.lt('created_at', before);

    const { data, error } = await query;
    if (error) throw error;
    return refreshAttachmentUrls((data || []).reverse());
  },

  /** The folder names the chat the file belongs to; storage rules check access by it. */
  async uploadAttachment(file, { folder }) {
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const path = `${folder}/${crypto.randomUUID()}/${safeName}`;
    const bucket = supabase.storage.from(ATTACHMENT_BUCKET);

    const { error } = await bucket.upload(path, file, { cacheControl: '3600', contentType: file.type || undefined });
    if (error) throw new Error('The file could not be uploaded. Please try again.');
    const { data, error: signError } = await bucket.createSignedUrl(path, SIGNED_URL_SECONDS);
    if (signError) throw new Error('The file could not be uploaded. Please try again.');

    return { url: data.signedUrl, name: file.name, size: file.size, type: getAttachmentType(file) };
  },

  /** The database fills in the sender from the signed-in profile. */
  async sendMessage({ id, content = '', sender, attachment = null, channel = 'general', groupId = null, mentions = [], metadata = {} }) {
    const text = content.trim() || attachment?.name;
    if (!text) throw new Error('Type a message, or add a file or voice message.');

    return insertMessage('messages', MESSAGE_COLUMNS, {
      id,
      content: text,
      sender_id: sender.id,
      sender_name: sender.full_name,
      sender_email: sender.email,
      sender_role: sender.role,
      file_url: attachment?.url ?? null,
      file_name: attachment?.name ?? null,
      file_size: attachment?.size ?? null,
      file_type: attachment?.type ?? null,
      channel: groupId ? 'group' : channel,
      group_id: groupId,
      mentions,
      metadata
    });
  },

  async deleteMessage(messageId) {
    const { data, error } = await supabase.from('messages').delete().eq('id', messageId).select('id');
    if (error) throw error;
    // Row level security skips rows silently, so an empty result means nothing was deleted.
    if (!data?.length) throw new Error('This message no longer exists or you cannot delete it.');
    cleanUpDeletedFiles();
  }
};
