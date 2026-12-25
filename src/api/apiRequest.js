import { failureKind } from '../utils/failures.js';
import { fetchInTime } from '../utils/fetchInTime.js';
import { supabase } from './supabase.js';

const RETRY_DELAYS_MS = [300, 1000];
const RESTARTING = [502, 503, 504];
// The server gives up after 60 seconds, which only AI answers and uploads come near to.
const READ_MS = 30_000;
const WRITE_MS = 75_000;
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Failures of the connection say what happened. A write that got no answer may still have been saved. */
function withoutAnswer(cause, method) {
  if (cause.name === 'AbortError') return cause;
  const kind = failureKind(cause);
  const text = kind === 'timeout' ? cause.message : 'The server could not be reached. Check your connection and try again.';
  return Object.assign(new Error(text, { cause }), { kind, isUnsure: kind === 'timeout' && method !== 'GET' });
}

/** Reads are repeated after a dropped connection or a restarting server. Writes never are: they may have been saved. */
async function send(url, init, timeoutMs) {
  const delays = init.method === 'GET' ? RETRY_DELAYS_MS : [];
  for (let attempt = 0; ; attempt += 1) {
    const isLast = attempt === delays.length;
    try {
      const response = await fetchInTime(url, init, timeoutMs);
      if (isLast || !RESTARTING.includes(response.status)) return response;
    } catch (cause) {
      if (isLast || ['AbortError', 'TimeoutError'].includes(cause.name)) throw withoutAnswer(cause, init.method);
    }
    await wait(delays[attempt]);
  }
}

/** An error with the message, status and code the server sent. */
export function serverError(result, status) {
  const text = result?.error || 'The server could not complete this request. Please try again.';
  const reference = result?.requestId;
  return Object.assign(new Error(status >= 500 && reference ? `${text} Reference: ${reference}` : text), { status, code: result?.code, reference });
}

/** Sends a request as the signed-in person and returns the response itself. */
export async function openRequest(path, { method = 'GET', body, headers, signal, timeoutMs = method === 'GET' ? READ_MS : WRITE_MS } = {}) {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;

  return send(`/api/v1${path}`, {
    method,
    signal,
    headers: {
      ...(data.session && { Authorization: `Bearer ${data.session.access_token}` }),
      ...(body && { 'Content-Type': 'application/json' }),
      ...headers
    },
    body: body && JSON.stringify(body)
  }, timeoutMs);
}

/** Calls the TeamSync server as the signed-in person. Failures throw the server's own message. */
export async function apiRequest(path, options) {
  const response = await openRequest(path, options);
  const result = await response.json().catch((err) => {
    if (['AbortError', 'TimeoutError'].includes(err.name)) throw withoutAnswer(err, options?.method || 'GET');
    return null;
  });
  if (!response.ok || !result) throw serverError(result, response.status);
  return result;
}
