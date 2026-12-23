import { apiRequest } from '../api/apiRequest.js';
import { supabase } from '../api/supabase.js';

const MAX_REPORTS = 5; // for each time the page is loaded
const reported = new Set();
// Caused by browsers, extensions, the connection or a new version. There is nothing to fix in the app.
const IGNORED = /ResizeObserver loop|Script error|Failed to fetch|NetworkError|Load failed|AbortError|dynamically imported module|could not be reached/i;

/** Tells the server about an unexpected error of the page, so that the Copilot can list it. The server removes personal data and answers with a reference. */
export async function reportPageError(error) {
  const message = String(error?.message || error || '');
  if (!message || IGNORED.test(message) || reported.has(message) || reported.size >= MAX_REPORTS) return null;
  reported.add(message);
  try {
    const { data } = await supabase.auth.getSession();
    if (data.session) return (await apiRequest('/system/page-errors', { method: 'POST', body: { message, page: window.location.pathname } })).reference;
  } catch (err) {
    console.warn('The error could not be reported:', err.message);
  }
  return null;
}

export function watchPageErrors() {
  window.addEventListener('error', ({ error, message }) => reportPageError(error || message));
  window.addEventListener('unhandledrejection', ({ reason }) => reportPageError(reason));
}
