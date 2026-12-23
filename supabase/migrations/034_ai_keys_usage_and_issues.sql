-- Several AI keys for each person, a record of AI requests, and a list of problems the app noticed.
-- All three are read and written by the server only. No row is deleted.
SET LOCAL lock_timeout = '10s';

-- 1. Several keys, also of the same provider.
ALTER TABLE public.ai_keys
  ADD COLUMN IF NOT EXISTS id UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS label TEXT NOT NULL DEFAULT 'My key' CHECK (char_length(label) BETWEEN 1 AND 40),
  ADD COLUMN IF NOT EXISTS enabled BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'normal' CHECK (mode IN ('low', 'normal', 'high')),
  ADD COLUMN IF NOT EXISTS quota JSONB, -- what the provider itself reported, with the time in quota_at
  ADD COLUMN IF NOT EXISTS quota_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE public.ai_keys DROP CONSTRAINT IF EXISTS ai_keys_pkey;
ALTER TABLE public.ai_keys ADD CONSTRAINT ai_keys_pkey PRIMARY KEY (id);
CREATE INDEX IF NOT EXISTS idx_ai_keys_profile ON public.ai_keys (profile_id, created_at);

-- 2. The order: ai_provider is 'workspace' when the shared AI answers first, anything else means the own keys.
--    ai_key_id is the preferred key, or empty for the oldest one that is switched on. ai_fallback: 'all' (other own keys, then the workspace AI), 'keys', 'workspace' or 'none'.
ALTER TABLE public.user_settings ADD COLUMN IF NOT EXISTS ai_key_id UUID REFERENCES public.ai_keys(id) ON DELETE SET NULL;
UPDATE public.user_settings s SET ai_key_id = k.id FROM public.ai_keys k WHERE k.profile_id = s.profile_id AND k.provider = s.ai_provider;
UPDATE public.user_settings SET ai_fallback = 'all' WHERE ai_provider IS NULL OR ai_fallback NOT IN ('all', 'keys', 'workspace', 'none');
ALTER TABLE public.user_settings ALTER COLUMN ai_fallback SET DEFAULT 'all';

-- 3. One row for each request to an AI provider. Never the question or the answer.
CREATE TABLE IF NOT EXISTS public.ai_usage (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  key_id UUID REFERENCES public.ai_keys(id) ON DELETE SET NULL, -- empty for the workspace AI
  is_workspace BOOLEAN NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  feature TEXT NOT NULL,
  outcome TEXT NOT NULL, -- 'ok' or the kind of failure
  input_tokens INTEGER,
  output_tokens INTEGER,
  cost_usd NUMERIC(12, 6), -- only when the provider reports it
  duration_ms INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_usage_profile ON public.ai_usage (profile_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_usage_key ON public.ai_usage (key_id) WHERE key_id IS NOT NULL;
ALTER TABLE public.ai_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_usage FROM PUBLIC, anon, authenticated, service_role;

-- 4. Failed and slow requests and errors in the page. The same problem is one row that counts, so the table stays small.
CREATE TABLE IF NOT EXISTS public.system_issues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fingerprint TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('api_error', 'slow_request', 'page_error')),
  source TEXT NOT NULL,
  message TEXT NOT NULL,
  occurrences INTEGER NOT NULL DEFAULT 1,
  first_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  resolved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_system_issues_last_seen ON public.system_issues (last_seen DESC);
ALTER TABLE public.system_issues ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.system_issues FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON TABLE public.ai_usage IS 'AI requests without their content. Read and written by the server only.';
COMMENT ON TABLE public.system_issues IS 'Problems the app noticed. Read and written by the server only.';
