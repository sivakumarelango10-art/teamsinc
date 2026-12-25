import { createClient } from '@supabase/supabase-js';
import { fetchInTime } from '../utils/fetchInTime.js';
import { isSignInAnswer } from '../utils/signInAddress.js';

const supabaseUrl =
  (typeof import.meta !== 'undefined' ? import.meta.env?.VITE_SUPABASE_URL : undefined) ??
  globalThis.process?.env?.VITE_SUPABASE_URL ??
  '';

const supabaseAnonKey =
  (typeof import.meta !== 'undefined' ? import.meta.env?.VITE_SUPABASE_ANON_KEY : undefined) ??
  globalThis.process?.env?.VITE_SUPABASE_ANON_KEY ??
  '';

// Check if valid production credentials exist
const isConfigured = Boolean(
  supabaseUrl &&
  supabaseAnonKey &&
  !supabaseUrl.includes('placeholder') &&
  !supabaseAnonKey.includes('placeholder')
);

// The client closes its connection in a pagehide listener of its own, and listeners run in the order
// they were added. This one is added first, so handlers can still send a message.
const pageCloseHandlers = new Set();
globalThis.addEventListener?.('pagehide', () => pageCloseHandlers.forEach((handler) => handler()));

/** Runs the handler when the page closes. Returns a function that removes it. */
export const onPageClose = (handler) => {
  pageCloseHandlers.add(handler);
  return () => pageCloseHandlers.delete(handler);
};

const ANSWER_MS = 30_000;
/** Files may take as long as the connection needs. Everything else has to answer in time. */
const fetchFromSupabase = (url, init) => (String(url).startsWith(`${supabaseUrl}/storage/`) ? fetch(url, init) : fetchInTime(url, init, ANSWER_MS));

export const supabase = isConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, { auth: { detectSessionInUrl: isSignInAnswer }, global: { fetch: fetchFromSupabase } })
  : null;
