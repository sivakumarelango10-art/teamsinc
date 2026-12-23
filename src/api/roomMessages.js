import { chatApi, getRoomFolder } from './chatApi.js';
import { directChatApi } from './directChatApi.js';

/** Sends to a chat room by its id: 'general', 'leadership', 'group_<id>' or 'dm_<id>'. */
export async function sendRoomMessage({ roomId, sender, recipientId = null, content = '', file = null, mentions = [], metadata = {} }) {
  const attachment = file ? await chatApi.uploadAttachment(file, { folder: getRoomFolder(roomId) }) : null;
  if (roomId.startsWith('dm_')) {
    const conversationId = roomId.slice(3);
    return directChatApi.sendMessage({
      conversationId,
      senderId: sender.id,
      recipientId: recipientId || await directChatApi.getRecipientId(conversationId, sender.id),
      content,
      attachment,
      metadata
    });
  }
  const groupId = roomId.startsWith('group_') ? roomId.slice(6) : null;
  return chatApi.sendMessage({ content, sender, attachment, channel: roomId, groupId, mentions, metadata });
}
