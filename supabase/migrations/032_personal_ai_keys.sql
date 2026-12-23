-- Personal keys for AI providers. The server encrypts them (AES-256-GCM) before they are stored, and
-- only the server reads this table: no browser client can, not even the owner of a key.
-- Provider names are checked by the server, so a new provider needs no migration.

CREATE TABLE IF NOT EXISTS public.ai_keys (
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider ~ '^[a-z][a-z0-9_-]{1,29}$'),
  encrypted_key TEXT NOT NULL,
  last_four TEXT NOT NULL CHECK (char_length(last_four) = 4),
  model TEXT NOT NULL CHECK (char_length(model) BETWEEN 1 AND 100),
  status TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'invalid', 'denied', 'limited', 'model', 'unavailable')),
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (profile_id, provider)
);

ALTER TABLE public.ai_keys ENABLE ROW LEVEL SECURITY; -- without policies: refused even if a grant is added by mistake
REVOKE ALL ON TABLE public.ai_keys FROM PUBLIC, anon, authenticated, service_role;

-- Which AI answers first and which one steps in. 'workspace' is the shared AI, 'none' means no fallback,
-- anything else is a provider in ai_keys. Without a choice (NULL) the workspace AI answers.
-- Browser clients may only write the theme (031), so these are changed through the server.
ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS ai_provider TEXT CHECK (ai_provider ~ '^[a-z][a-z0-9_-]{1,29}$'),
  ADD COLUMN IF NOT EXISTS ai_fallback TEXT NOT NULL DEFAULT 'workspace' CHECK (ai_fallback ~ '^[a-z][a-z0-9_-]{1,29}$');

COMMENT ON TABLE public.ai_keys IS 'Encrypted personal AI keys. Read and written by the server only.';
