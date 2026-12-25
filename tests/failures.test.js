import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';

process.env.VITE_SUPABASE_URL = 'http://supabase.test';
process.env.VITE_SUPABASE_ANON_KEY = 'test-anon-key';
const { apiRequest } = await import('../src/api/apiRequest.js');
const { supabase } = await import('../src/api/supabase.js');
const { fetchInTime } = await import('../src/utils/fetchInTime.js');
const { failureKind } = await import('../src/utils/failures.js');
const { describeError } = await import('../src/utils/notices.js');

const realFetch = globalThis.fetch;
// An open connection keeps the program running. The pretend server below has none, and the time limit does not count.
const connection = setInterval(() => {}, 1000);
after(() => { clearInterval(connection); globalThis.fetch = realFetch; });
/** A server that never answers, but notices that the page gave up, like a real one. */
const neverAnswers = () => {
  const calls = [];
  globalThis.fetch = (url, init) => {
    calls.push(String(url));
    return new Promise((_, reject) => { init.signal.addEventListener('abort', () => reject(init.signal.reason)); });
  };
  return calls;
};

describe('Requests that are never answered', () => {
  it('end with a failure that says so, and are not repeated', async () => {
    const calls = neverAnswers();
    const error = await apiRequest('/x', { timeoutMs: 20 }).catch((err) => err);
    assert.equal(failureKind(error), 'timeout');
    assert.equal(calls.length, 1);
    assert.match(describeError(error, 'The list could not be loaded.'), /^The list could not be loaded\. The server took too long/);
  });

  it('warn after a write that it may have been saved', async () => {
    neverAnswers();
    const error = await apiRequest('/x', { method: 'POST', body: {}, timeoutMs: 20 }).catch((err) => err);
    assert.match(describeError(error, 'It was not sent.'), /may have been saved/);
  });

  it('also end when only the content of the answer is missing', async () => {
    globalThis.fetch = async (url, init) => new Response(new ReadableStream({
      start(controller) { init.signal.addEventListener('abort', () => controller.error(init.signal.reason)); }
    }));
    assert.equal(failureKind(await apiRequest('/x', { timeoutMs: 20 }).catch((err) => err)), 'timeout');
  });

  it('stop at once when the person stops them, without a second try', async () => {
    const calls = neverAnswers();
    const stopper = new AbortController();
    const request = apiRequest('/x', { signal: stopper.signal }).catch((err) => err);
    setTimeout(() => stopper.abort(), 20);
    assert.equal((await request).name, 'AbortError');
    assert.equal(calls.length, 1);
  });

  it('end for the database too', async () => {
    neverAnswers();
    const error = await fetchInTime('http://supabase.test/rest/v1/tasks', {}, 20).catch((err) => err);
    assert.equal(failureKind(error), 'timeout');
    // The client turns what fetch throws into an answer with an error.
    globalThis.fetch = async () => { throw error; };
    const { error: reported } = await supabase.from('tasks').insert({ title: 'x' });
    assert.equal(failureKind(reported), 'timeout');
  });
});

describe('What kind of failure it was', () => {
  const kinds = [
    [new TypeError('Failed to fetch'), 'unreachable'], [new TypeError('Load failed'), 'unreachable'], [{ message: 'TypeError: Failed to fetch', code: '' }, 'unreachable'],
    [{ status: 401, message: 'Sign in again' }, 'signedOut'], [{ code: 'PGRST301', message: 'JWT expired' }, 'signedOut'],
    [{ status: 403, message: 'No' }, 'forbidden'], [{ code: '42501', message: 'policy' }, 'forbidden'],
    [{ status: 404, message: 'Gone' }, 'missing'], [{ code: 'PGRST116', message: 'no rows' }, 'missing'],
    [{ status: 500, message: 'x' }, 'server'], [{ status: 503, message: 'x' }, 'server'],
    [new TypeError("Cannot read properties of undefined (reading 'id')"), 'other'], [new Error('Choose a date.'), 'other']
  ];
  it('is told apart', () => {
    for (const [error, kind] of kinds) assert.equal(failureKind(error), kind, error.message);
  });

  it('is offline when the device has no connection', () => {
    const real = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
    try {
      assert.equal(failureKind(new TypeError('Failed to fetch')), 'offline');
      assert.match(describeError(new TypeError('Failed to fetch'), 'Not loaded.'), /You are offline/);
    } finally {
      Object.defineProperty(globalThis, 'navigator', real);
    }
  });

  it('never blames the connection for a mistake in the page', () => {
    assert.equal(describeError(new TypeError('x is not a function'), 'The page could not be shown.'), 'The page could not be shown.');
  });

  it('keeps messages that were written for people, and hides those of the database', () => {
    assert.equal(describeError(new Error('Choose a date.'), 'Not saved.'), 'Choose a date.');
    assert.equal(describeError({ code: 'P0001', message: 'Only the owner may do this.' }, 'Not saved.'), 'Only the owner may do this.');
    assert.equal(describeError({ code: '23514', message: 'violates check constraint' }, 'Not saved.'), 'Not saved.');
    assert.match(describeError({ code: '42501', message: 'policy' }, 'Not saved.'), /do not have permission/);
  });
});
