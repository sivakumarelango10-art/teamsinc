import { chatApi, getRoomFolder } from './chatApi.js';
import { directChatApi } from './directChatApi.js';

export const uploadToRoom = (roomId, file) => chatApi.uploadAttachment(file, { folder: getRoomFolder(roomId) });

/** Sends to a chat room by its id: 'general', 'leadership', 'group_<id>' or 'dm_<id>'. */
export async function sendRoomMessage({ id = crypto.randomUUID(), roomId, sender, recipientId = null, content = '', attachment = null, mentions = [], metadata = {} }) {
  if (roomId.startsWith('dm_')) {
    const conversationId = roomId.slice(3);
    return directChatApi.sendMessage({
      id,
      conversationId,
      senderId: sender.id,
      recipientId: recipientId || await directChatApi.getRecipientId(conversationId, sender.id),
      content,
      attachment,
      metadata
    });
  }
  const groupId = roomId.startsWith('group_') ? roomId.slice(6) : null;
  return chatApi.sendMessage({ id, content, sender, attachment, channel: roomId, groupId, mentions, metadata });
}
