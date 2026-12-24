import { createClient } from '@supabase/supabase-js';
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

export const supabase = isConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, { auth: { detectSessionInUrl: isSignInAnswer } })
  : null;
