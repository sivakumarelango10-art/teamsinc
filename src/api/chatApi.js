import { supabase } from './supabase.js';

const STORAGE_CHAT_KEY = 'teamsync_chat_messages';
const ATTACHMENT_BUCKET = 'chat-attachments';
const SIGNED_URL_SECONDS = 60 * 60 * 24 * 7;
// Without storage, a small file can still travel inside the message row. Large ones must not.
const MAX_INLINE_ATTACHMENT_BYTES = 1024 * 1024;

const getSignedAttachmentPath = (url) => {
  const match = /\/storage\/v1\/object\/sign\/chat-attachments\/([^?]+)/.exec(url || '');
  return match ? decodeURIComponent(match[1]) : null;
};

/** Attachment links are signed for seven days, so older messages need a fresh link when loaded. */
export async function refreshAttachmentUrls(messages) {
  const paths = [...new Set(messages.map((m) => getSignedAttachmentPath(m.file_url)).filter(Boolean))];
  if (!supabase || paths.length === 0) return messages;
  try {
    const { data, error } = await supabase.storage.from(ATTACHMENT_BUCKET).createSignedUrls(paths, SIGNED_URL_SECONDS);
    if (error) throw error;
    const fresh = new Map((data || []).filter((row) => row.signedUrl).map((row) => [row.path, row.signedUrl]));
    return messages.map((m) => {
      const url = fresh.get(getSignedAttachmentPath(m.file_url));
      return url ? { ...m, file_url: url } : m;
    });
  } catch (err) {
    console.warn('Could not refresh attachment links:', err?.message);
    return messages;
  }
}

const fileToDataUrl = (file) => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
};

export const chatApi = {
  /** Group messages use the same table: pass channel 'group' together with the group id. */
  async getMessages(limit = 100, before = null, channel = 'general', groupId = null) {
    if (supabase) {
      try {
        let query = supabase
          .from('messages')
          .select('id, content, sender_id, sender_name, sender_email, sender_role, file_url, file_name, file_size, file_type, channel, metadata, created_at')
          .eq('channel', channel)
          .order('created_at', { ascending: false })
          .limit(limit);

        if (groupId) query = query.eq('group_id', groupId);
        if (before) {
          query = query.lt('created_at', before);
        }

        const { data, error } = await query;
        if (error) throw error;
        // Reverse so stream renders ascending chronologically
        return refreshAttachmentUrls((data || []).reverse());
      } catch (err) {
        // A private group must show the failure, never another chat's locally cached messages.
        if (groupId) throw err;
        console.error('Error fetching chat messages:', err);
      }
    }

    try {
      const storageKey = `${STORAGE_CHAT_KEY}_${channel}`;
      const stored = localStorage.getItem(storageKey) || localStorage.getItem(STORAGE_CHAT_KEY);
      const all = stored ? JSON.parse(stored) : [];
      const channelMessages = all.filter(m => (m.channel || 'general') === channel);
      if (before) {
        const beforeTime = new Date(before).getTime();
        return channelMessages.filter(m => new Date(m.created_at).getTime() < beforeTime).slice(-limit);
      }
      return channelMessages.slice(-limit);
    } catch {
      return [];
    }
  },

  async uploadAttachment(file, { folder = 'uploads' } = {}) {
    if (!file) return null;

    const resolveType = (f) => {
      const name = (f.name || '').toLowerCase();
      const mime = (f.type || '').toLowerCase();
      if (mime.startsWith('audio/') || name.startsWith('voice_note') || (name.endsWith('.webm') && (mime.includes('audio') || name.startsWith('voice_note')))) {
        return 'audio';
      }
      if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg)$/i.test(name)) return 'image';
      if (mime.startsWith('video/') || /\.(mp4|mov|avi|mkv)$/i.test(name)) return 'video';
      if (/\.(mp3|wav|ogg|m4a|aac|opus)$/i.test(name)) return 'audio';
      return 'document';
    };

    const detectedType = resolveType(file);

    if (supabase) {
      try {
        const safeName = (file.name || `audio_${Date.now()}.webm`).replace(/[^a-zA-Z0-9._-]/g, '_');
        const filePath = `${folder}/${crypto.randomUUID()}/${safeName}`;

        const { data: uploadData, error: uploadErr } = await supabase.storage
          .from('chat-attachments')
          .upload(filePath, file, {
            cacheControl: '3600',
            upsert: false,
            contentType: file.type || (detectedType === 'audio' ? 'audio/webm' : undefined)
          });

        if (!uploadErr && uploadData) {
          // Generate 7-day signed URL for private bucket attachment
          const { data: signData } = await supabase.storage
            .from('chat-attachments')
            .createSignedUrl(filePath, SIGNED_URL_SECONDS);

          const finalUrl = signData?.signedUrl || supabase.storage
            .from('chat-attachments')
            .getPublicUrl(filePath)?.data?.publicUrl;

          return {
            url: finalUrl,
            name: file.name || 'Voice Message',
            size: file.size || 0,
            type: detectedType
          };
        }
        console.warn('Attachment upload failed:', uploadErr?.message);
      } catch (err) {
        console.warn('Supabase storage upload notice, using DataURL fallback:', err);
      }
      if (file.size > MAX_INLINE_ATTACHMENT_BYTES) {
        throw new Error('The file could not be uploaded. Please try again.');
      }
    }

    // High-res DataURL fallback
    try {
      const dataUrl = await fileToDataUrl(file);
      return {
        url: dataUrl,
        name: file.name || 'Voice Message',
        size: file.size || 0,
        type: detectedType
      };
    } catch (err) {
      console.error('Failed to encode attachment:', err);
      return null;
    }
  },

  async sendMessage({ content = '', senderId, senderName, senderEmail, senderRole, attachment = null, channel = 'general', groupId = null, metadata = {} }) {
    let fileUrl = null;
    let fileName = null;
    let fileSize = null;
    let fileType = null;

    if (attachment) {
      fileUrl = attachment.url;
      fileName = attachment.name;
      fileSize = attachment.size;
      fileType = attachment.type;
    }

    // Ensure non-null content for schema constraints if text was empty
    let cleanContent = content.trim();
    if (!cleanContent && attachment) {
      cleanContent = fileType === 'audio' ? 'Voice message' : (attachment.name || 'Attachment');
    }
    if (!cleanContent && metadata && (metadata.type || metadata.question || metadata.title)) {
      cleanContent = metadata.title || metadata.question || `Shared ${metadata.type || 'collaboration item'}`;
    }

    if (!cleanContent && !attachment) {
      throw new Error('Please type a message, record audio, or select a collaboration item to send');
    }

    if (supabase) {
      const { data, error } = await supabase
        .from('messages')
        .insert([{
          content: cleanContent,
          sender_id: senderId || null,
          sender_name: senderName || 'Team Member',
          sender_email: senderEmail || '',
          sender_role: senderRole || 'MEMBER',
          file_url: fileUrl,
          file_name: fileName,
          file_size: fileSize,
          file_type: fileType,
          channel: groupId ? 'group' : (channel || 'general'),
          ...(groupId ? { group_id: groupId } : {}),
          metadata: metadata || {}
        }])
        .select()
        .single();

      if (error) {
        console.error('Error sending message:', error);
        throw error;
      }
      return data;
    }

    // Local fallback
    const newMessage = {
      id: 'msg-' + Date.now(),
      content: cleanContent,
      sender_id: senderId,
      sender_name: senderName,
      sender_email: senderEmail,
      sender_role: senderRole,
      file_url: fileUrl,
      file_name: fileName,
      file_size: fileSize,
      file_type: fileType,
      channel: channel || 'general',
      created_at: new Date().toISOString()
    };

    try {
      const storageKey = `${STORAGE_CHAT_KEY}_${channel || 'general'}`;
      const current = await this.getMessages(200, null, channel || 'general');
      current.push(newMessage);
      // Keep bounded sliding window of latest 200 messages to protect browser storage quota
      const bounded = current.slice(-200);
      localStorage.setItem(storageKey, JSON.stringify(bounded));
    } catch {}

    return newMessage;
  },

  async deleteMessage(messageId, channel = 'general') {
    if (supabase) {
      const { data, error } = await supabase
        .from('messages')
        .delete()
        .eq('id', messageId)
        .select('id');
      if (error) throw error;
      // Row level security skips rows silently, so an empty result means nothing was deleted.
      if (!data?.length) throw new Error('This message no longer exists or you cannot delete it.');
      return true;
    }

    try {
      const storageKey = `${STORAGE_CHAT_KEY}_${channel}`;
      const current = await this.getMessages(100, null, channel);
      const filtered = current.filter(m => m.id !== messageId);
      localStorage.setItem(storageKey, JSON.stringify(filtered));
    } catch {}
    return true;
  }
};

export default chatApi;
