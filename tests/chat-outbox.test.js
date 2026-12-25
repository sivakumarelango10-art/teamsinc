import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { mergeLatest } from '../src/utils/chatMessages.js';

process.env.VITE_SUPABASE_URL = 'http://supabase.test';
process.env.VITE_SUPABASE_ANON_KEY = 'test-anon-key';
const { discardMessage, getOutbox, queueMessage, retryMessage } = await import('../src/api/chatOutbox.js');

const realFetch = globalThis.fetch;
const realError = console.error;
console.error = () => {};
afterEach(() => { globalThis.fetch = realFetch; getOutbox().forEach(({ id }) => discardMessage(id)); });
test.after(() => { console.error = realError; });

const ann = { id: 'ann', full_name: 'Ann', email: 'ann@test.dev', role: 'MEMBER' };
const answer = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
/** A server that stores messages by id, as the primary key does. `fail` may return an answer instead. */
function serve(fail = () => null) {
  const stored = new Map();
  const uploads = [];
  globalThis.fetch = async (url, init = {}) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname.startsWith('/storage/v1/object/sign/')) return answer({ signedURL: '/object/sign/chat-attachments/x?token=1' });
    if (pathname.startsWith('/storage/')) { uploads.push(pathname); return answer({ Key: 'x', Id: 'x' }); }
    if (init.method !== 'POST') return answer(stored.get(searchParams.get('id').slice(3)));
    const row = [JSON.parse(init.body)].flat()[0];
    if (stored.has(row.id)) return answer({ code: '23505', message: 'duplicate key value' }, 409);
    const failure = fail(row, stored);
    if (failure) return failure;
    stored.set(row.id, row);
    return answer(row, 201);
  };
  return { stored, uploads };
}

test('a message is shown at once and leaves the list when it is stored', async () => {
  const { stored } = serve();
  const sent = queueMessage({ roomId: 'general', sender: ann, content: 'Hello' });
  assert.equal(getOutbox()[0].content, 'Hello');
  assert.equal(getOutbox()[0].isOptimistic, true);
  const saved = await sent;
  assert.equal(stored.get(saved.id).content, 'Hello');
  assert.deepEqual(getOutbox(), []);
});

test('a message that failed stays, and can be sent again with its file, which is uploaded once', async () => {
  let isDown = true;
  const { stored, uploads } = serve(() => isDown && answer({ message: 'no' }, 500));
  const file = new File(['voice'], 'voice.webm', { type: 'audio/webm' });
  assert.equal(await queueMessage({ roomId: 'general', sender: ann, content: 'Listen', file }), null);
  const [failed] = getOutbox();
  assert.ok(failed.failure);
  isDown = false;
  const saved = await retryMessage(failed.id);
  assert.equal(saved.id, failed.id);
  assert.equal(stored.size, 1);
  assert.equal(uploads.length, 1);
  assert.deepEqual(getOutbox(), []);
});

test('sending again after the answer got lost does not store the message twice', async () => {
  let isFirst = true;
  const { stored } = serve((row, rows) => {
    if (!isFirst) return null;
    isFirst = false;
    rows.set(row.id, row); // stored, but the connection drops before the answer
    return answer({ message: 'gone' }, 500);
  });
  await queueMessage({ roomId: 'general', sender: ann, content: 'Once' });
  const saved = await retryMessage(getOutbox()[0].id);
  assert.equal(saved.content, 'Once');
  assert.equal(stored.size, 1);
});

test('messages of one chat arrive in the order they were typed', async () => {
  const { stored } = serve();
  await Promise.all(['one', 'two', 'three'].map((content) => queueMessage({ roomId: 'general', sender: ann, content })));
  assert.deepEqual([...stored.values()].map(({ content }) => content), ['one', 'two', 'three']);
});

const rows = (...ids) => ids.map((id) => ({ id }));
const ids = (messages) => messages.map(({ id }) => id).join('');
const known = (text) => new Set(text);

test('after a pause the missed messages are added and the older ones stay', () => {
  assert.equal(ids(mergeLatest(rows('a', 'b', 'c'), rows('b', 'c', 'd'), { limit: 3, known: known('abc') })), 'abcd');
});

test('a message deleted meanwhile disappears', () => {
  assert.equal(ids(mergeLatest(rows('a', 'b', 'c', 'd'), rows('b', 'd', 'e'), { limit: 3, known: known('abcd') })), 'abde');
  assert.equal(ids(mergeLatest(rows('a', 'b'), rows('a'), { limit: 3, known: known('ab') })), 'a');
});

test('history that no longer connects to the new messages is dropped, so no gap stays hidden', () => {
  assert.equal(ids(mergeLatest(rows('a', 'b'), rows('x', 'y', 'z'), { limit: 3, known: known('ab') })), 'xyz');
});

test('what arrived live while loading is kept, once', () => {
  assert.equal(ids(mergeLatest(rows('c', 'd'), rows('a', 'b', 'c'), { limit: 3, known: new Set() })), 'abcd');
});
