import { supabase } from './supabase.js';

// supabase.channel() hands back an existing channel with the same topic, even one that is still
// closing. Reopening a topic therefore waits until its previous channel is gone.
const closing = new Map();

/**
 * Opens a Realtime topic that only authorized people can join. The rules are the policies on
 * realtime.messages (migration 021): call:<room>, chat:<room> and online-presence.
 *
 * listen(channel) registers the event handlers; onStatus(status, channel) follows the connection.
 */
export function openPrivateChannel(topic, { config, listen, onStatus } = {}) {
  let channel = null;
  let isJoined = false;
  let isClosed = false;

  const open = async () => {
    await closing.get(topic);
    // The join must carry the signed-in user's token, not the public key.
    await supabase.realtime.setAuth();
    if (isClosed) return;
    channel = supabase.channel(topic, { config: { ...config, private: true } });
    listen?.(channel);
    channel.subscribe((status, err) => {
      isJoined = status === 'SUBSCRIBED';
      if (err) console.warn(`[Realtime] ${topic}:`, err.message || err);
      if (!isClosed) onStatus?.(status, channel);
    });
  };
  open().catch((err) => {
    console.error(`[Realtime] ${topic} could not be opened:`, err);
    if (!isClosed) onStatus?.('CHANNEL_ERROR', null);
  });

  return {
    /** Resolves to 'ok' once handed to the server; anything else means it was not delivered. */
    send: (event, payload) => (isJoined ? channel.send({ type: 'broadcast', event, payload }) : Promise.resolve('not joined')),
    close() {
      if (isClosed) return;
      isClosed = true;
      if (!channel) return;
      const done = supabase.removeChannel(channel).finally(() => {
        if (closing.get(topic) === done) closing.delete(topic);
      });
      closing.set(topic, done);
    }
  };
}
