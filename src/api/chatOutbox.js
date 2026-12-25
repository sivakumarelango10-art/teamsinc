import { describeError } from '../utils/notices.js';
import { getAttachmentType } from './chatApi.js';
import { sendRoomMessage, uploadToRoom } from './roomMessages.js';

/**
 * Messages that are not stored yet. They are shown at once, sent one after the other in each chat, and kept when
 * that fails, so nothing typed or recorded gets lost. They stay while somebody opens other pages of the app.
 */
let messages = [];
const orders = new Map(); // id → what has to be sent
const queues = new Map(); // room → the last send of that room
const listeners = new Set();
const publish = (next) => {
  messages = next;
  listeners.forEach((listener) => listener());
};
const change = (id, values) => publish(messages.map((message) => (message.id === id ? { ...message, ...values } : message)));

export const getOutbox = () => messages;
export const subscribeToOutbox = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function discardMessage(id) {
  const order = orders.get(id);
  if (order?.previewUrl) URL.revokeObjectURL(order.previewUrl);
  orders.delete(id);
  publish(messages.filter((message) => message.id !== id));
}

async function send(id) {
  const order = orders.get(id);
  if (!order) return null;
  try {
    // Kept for the next attempt, so a file is uploaded once.
    if (order.file && !order.attachment) order.attachment = await uploadToRoom(order.roomId, order.file);
    const stored = await sendRoomMessage(order);
    discardMessage(id);
    return stored;
  } catch (err) {
    console.error('A message could not be sent:', err);
    change(id, { failure: describeError(err, 'The message could not be sent.') });
    return null;
  }
}

/** Returns the stored message, or null when it failed. Trying again never stores it twice, see insertMessage. */
export function retryMessage(id) {
  const { roomId } = orders.get(id);
  change(id, { failure: '' });
  const sent = (queues.get(roomId) || Promise.resolve()).then(() => send(id));
  queues.set(roomId, sent);
  return sent;
}

export function queueMessage({ roomId, sender, recipientId, content, file = null, metadata = {}, mentions = [] }) {
  const id = crypto.randomUUID();
  const previewUrl = file && URL.createObjectURL(file);
  orders.set(id, { id, roomId, sender, recipientId, content, file, metadata, mentions, previewUrl });
  publish([...messages, {
    id,
    roomId,
    content,
    sender_id: sender.id,
    sender_name: sender.full_name,
    sender_email: sender.email,
    sender_role: sender.role,
    file_url: previewUrl,
    file_name: file?.name,
    file_size: file?.size,
    file_type: file && getAttachmentType(file),
    metadata,
    mentions,
    created_at: new Date().toISOString(),
    isOptimistic: true,
    failure: ''
  }]);
  return retryMessage(id);
}
