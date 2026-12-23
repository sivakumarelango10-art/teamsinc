import { supabase } from './supabase.js';
import { refreshAttachmentUrls } from './chatApi.js';
import { cleanUpDeletedFiles } from './storageCleanupApi.js';

const PERSON = '(id, full_name, email, role, avatar_url, last_seen_at)';
const CONVERSATION_COLUMNS = `
  id, participant_one_id, participant_two_id, last_message_at, last_message_preview, last_message_sender_id,
  participant_one:profiles!direct_conversations_participant_one_id_fkey${PERSON},
  participant_two:profiles!direct_conversations_participant_two_id_fkey${PERSON}`;
const MESSAGE_COLUMNS = `
  id, conversation_id, sender_id, recipient_id, content, file_url, file_name, file_size, file_type,
  metadata, is_read, read_at, created_at,
  sender:profiles!direct_messages_sender_id_fkey(id, full_name, email, role, avatar_url)`;

/** The two participants in the order the database stores them. */
export function canonicalParticipantPair(userIdA, userIdB) {
  if (!userIdA || !userIdB) return [null, null];
  return userIdA.localeCompare(userIdB) < 0 ? [userIdA, userIdB] : [userIdB, userIdA];
}

function toConversation(row, currentUserId, unreadCount = 0) {
  const isFirst = row.participant_one_id === currentUserId;
  return {
    id: row.id,
    lastMessageAt: row.last_message_at,
    lastMessagePreview: row.last_message_preview || '',
    unreadCount,
    otherParticipant: (isFirst ? row.participant_two : row.participant_one) || {
      id: isFirst ? row.participant_two_id : row.participant_one_id, full_name: 'Team Member', role: 'MEMBER'
    }
  };
}

export const directChatApi = {
  async getOrCreateConversation(currentUserId, otherUserId) {
    if (!currentUserId || !otherUserId || currentUserId === otherUserId) {
      throw new Error('Choose another person to start a chat.');
    }
    const [one, two] = canonicalParticipantPair(currentUserId, otherUserId);
    const find = async () => {
      const { data, error } = await supabase.from('direct_conversations').select(CONVERSATION_COLUMNS)
        .eq('participant_one_id', one).eq('participant_two_id', two).maybeSingle();
      if (error) throw error;
      return data;
    };

    let row = await find();
    if (!row) {
      const { data, error } = await supabase.from('direct_conversations')
        .insert([{ participant_one_id: one, participant_two_id: two, last_message_preview: '' }])
        .select(CONVERSATION_COLUMNS).single();
      // 23505: the other person, or another tab, created it a moment ago.
      if (error && error.code !== '23505') throw error;
      row = data || await find();
    }
    return toConversation(row, currentUserId);
  },

  async getConversations(currentUserId) {
    const { data: rows, error } = await supabase
      .from('direct_conversations')
      .select(CONVERSATION_COLUMNS)
      .or(`participant_one_id.eq.${currentUserId},participant_two_id.eq.${currentUserId}`)
      .order('last_message_at', { ascending: false });
    if (error) throw error;
    if (!rows.length) return [];

    const { data: unread, error: unreadError } = await supabase
      .from('direct_messages')
      .select('conversation_id')
      .in('conversation_id', rows.map((row) => row.id))
      .eq('recipient_id', currentUserId)
      .eq('is_read', false);
    if (unreadError) throw unreadError;

    const counts = {};
    for (const { conversation_id: id } of unread) counts[id] = (counts[id] || 0) + 1;
    return rows.map((row) => toConversation(row, currentUserId, counts[row.id]));
  },

  async getMessages(conversationId, { limit = 60, before = null } = {}) {
    let query = supabase
      .from('direct_messages')
      .select(MESSAGE_COLUMNS)
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: false })
      .limit(limit);
    if (before) query = query.lt('created_at', before);

    const { data, error } = await query;
    if (error) throw error;
    return refreshAttachmentUrls((data || []).reverse());
  },

  async getRecipientId(conversationId, senderId) {
    const { data, error } = await supabase.from('direct_conversations')
      .select('participant_one_id, participant_two_id').eq('id', conversationId).single();
    if (error) throw error;
    return data.participant_one_id === senderId ? data.participant_two_id : data.participant_one_id;
  },

  async sendMessage({ conversationId, senderId, recipientId, content = '', attachment = null, metadata = {} }) {
    const text = content.trim() || attachment?.name;
    if (!text) throw new Error('Type a message, or add a file or voice message.');

    const { data, error } = await supabase
      .from('direct_messages')
      .insert([{
        conversation_id: conversationId,
        sender_id: senderId,
        recipient_id: recipientId,
        content: text,
        file_url: attachment?.url ?? null,
        file_name: attachment?.name ?? null,
        file_size: attachment?.size ?? null,
        file_type: attachment?.type ?? null,
        metadata
      }])
      .select(MESSAGE_COLUMNS)
      .single();
    if (error) throw error;
    return data;
  },

  async markAsRead(conversationId, currentUserId) {
    const { error } = await supabase
      .from('direct_messages')
      .update({ is_read: true, read_at: new Date().toISOString() })
      .eq('conversation_id', conversationId)
      .eq('recipient_id', currentUserId)
      .eq('is_read', false);
    if (error) console.warn('Could not mark messages as read:', error.message);
  },

  async deleteMessage(messageId) {
    const { data, error } = await supabase.from('direct_messages').delete().eq('id', messageId).select('id');
    if (error) throw error;
    if (!data?.length) throw new Error('This message no longer exists or you cannot delete it.');
    cleanUpDeletedFiles();
  }
};
