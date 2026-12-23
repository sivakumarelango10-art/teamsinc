import { supabase } from './supabase.js';

/** Calls the TeamSync server as the signed-in person. Failures throw the server's own message. */
export async function apiRequest(path, { method = 'GET', body, headers } = {}) {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;

  const response = await fetch(`/api/v1${path}`, {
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
    const failure = new Error(result?.error || 'The server could not complete this request. Please try again.');
    failure.status = response.status;
    failure.code = result?.code;
    throw failure;
  }
  return result;
}
