import { createClient } from '@supabase/supabase-js';

const supabaseUrl =
  (typeof import.meta !== 'undefined' ? import.meta.env?.VITE_SUPABASE_URL : undefined) ??
  (typeof process !== 'undefined' ? process.env?.VITE_SUPABASE_URL : undefined) ??
  '';

const supabaseAnonKey =
  (typeof import.meta !== 'undefined' ? import.meta.env?.VITE_SUPABASE_ANON_KEY : undefined) ??
  (typeof process !== 'undefined' ? process.env?.VITE_SUPABASE_ANON_KEY : undefined) ??
  '';

// Check if valid production credentials exist
export const isConfigured = Boolean(
  supabaseUrl &&
  supabaseAnonKey &&
  !supabaseUrl.includes('placeholder') &&
  !supabaseAnonKey.includes('placeholder')
);

// In production, isDemoMode is strictly false unless explicitly set to 'true'
const useMockData =
  (typeof import.meta !== 'undefined' ? import.meta.env?.VITE_USE_MOCK_DATA : undefined) ??
  (typeof process !== 'undefined' ? process.env?.VITE_USE_MOCK_DATA : undefined) ??
  '';

export const isDemoMode = useMockData === 'true';

export const supabase = isConfigured
  ? createClient(supabaseUrl, supabaseAnonKey)
  : null;
