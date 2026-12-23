import { supabase } from './supabase.js';

const RETRY_DELAYS_MS = [300, 1000];
const RESTARTING = [502, 503, 504];
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Reads are repeated after a dropped connection or a restarting server. Writes never are: they may have been saved. */
async function send(url, init) {
  const delays = init.method === 'GET' ? RETRY_DELAYS_MS : [];
  for (let attempt = 0; ; attempt += 1) {
    const isLast = attempt === delays.length;
    try {
      const response = await fetch(url, init);
      if (isLast || !RESTARTING.includes(response.status)) return response;
    } catch (cause) {
      if (isLast) throw new Error('The server could not be reached. Check your connection and try again.', { cause });
    }
    await wait(delays[attempt]);
  }
}

/** Calls the TeamSync server as the signed-in person. Failures throw the server's own message. */
export async function apiRequest(path, { method = 'GET', body, headers } = {}) {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;

  const response = await send(`/api/v1${path}`, {
    method,
    headers: {
      ...(data.session && { Authorization: `Bearer ${data.session.access_token}` }),
      ...(body && { 'Content-Type': 'application/json' }),
      ...headers
    },
    body: body && JSON.stringify(body)
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const text = result?.error || 'The server could not complete this request. Please try again.';
    const reference = result?.requestId;
    const failure = new Error(response.status >= 500 && reference ? `${text} Reference: ${reference}` : text);
    failure.status = response.status;
    failure.code = result?.code;
    failure.reference = reference;
    throw failure;
  }
  return result;
}
