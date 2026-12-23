-- The Copilot carries out what people ask for: a record of each action, which also keeps a repeated
-- request from doing it twice. And the model lists of the AI providers, so that they stay up to date
-- without a new release. Only adds things; no row is changed or deleted.
SET LOCAL lock_timeout = '10s';

-- 1. One row for each action. `input` is only kept while the action waits for a confirmation.
CREATE TABLE IF NOT EXISTS public.copilot_actions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL, -- the record outlives the account
  question_id UUID NOT NULL, -- the question it belongs to; trying again keeps it
  action TEXT NOT NULL CHECK (length(action) <= 60),
  action_key TEXT NOT NULL CHECK (length(action_key) = 64), -- a hash of the action and what it is about
  status TEXT NOT NULL CHECK (status IN ('waiting', 'done', 'failed', 'cancelled')),
  input JSONB,
  card JSONB NOT NULL DEFAULT '{}', -- what the page shows; never the text of a message
  target_type TEXT,
  target_id UUID,
  was_confirmed BOOLEAN NOT NULL DEFAULT false,
  failure TEXT CHECK (length(failure) <= 300),
  request_id TEXT CHECK (length(request_id) <= 80), -- the reference in the log of the server
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  CHECK (status = 'waiting' OR input IS NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_copilot_actions_once ON public.copilot_actions (profile_id, question_id, action_key) WHERE status IN ('waiting', 'done');
CREATE INDEX IF NOT EXISTS idx_copilot_actions_person ON public.copilot_actions (profile_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_copilot_actions_recent ON public.copilot_actions (created_at DESC);
ALTER TABLE public.copilot_actions ENABLE ROW LEVEL SECURITY; -- without policies: the server only
REVOKE ALL ON TABLE public.copilot_actions FROM PUBLIC, anon, authenticated, service_role;

-- 2. What a provider offers, as it reported it: for one key, or for everybody ('shared:<provider>').
CREATE TABLE IF NOT EXISTS public.ai_model_lists (
  source TEXT PRIMARY KEY CHECK (length(source) <= 80),
  key_id UUID REFERENCES public.ai_keys(id) ON DELETE CASCADE,
  models JSONB NOT NULL,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_model_lists_key ON public.ai_model_lists (key_id) WHERE key_id IS NOT NULL;
ALTER TABLE public.ai_model_lists ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_model_lists FROM PUBLIC, anon, authenticated, service_role;

-- 3. What is known about the chosen model of a key, and more levels of effort.
ALTER TABLE public.ai_keys ADD COLUMN IF NOT EXISTS model_info JSONB;
ALTER TABLE public.ai_keys DROP CONSTRAINT IF EXISTS ai_keys_mode_check;
ALTER TABLE public.ai_keys ADD CONSTRAINT ai_keys_mode_check CHECK (mode IN ('minimal', 'low', 'normal', 'high', 'xhigh', 'max'));

-- 4. The model of the shared AI, for the people who may choose it. Empty means the app picks one.
ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS ai_workspace_model TEXT CHECK (length(ai_workspace_model) <= 100),
  ADD COLUMN IF NOT EXISTS ai_workspace_mode TEXT CHECK (ai_workspace_mode IN ('minimal', 'low', 'normal', 'high', 'xhigh', 'max'));

COMMENT ON TABLE public.copilot_actions IS 'What the Copilot did or prepared for a person. Read and written by the server only.';
COMMENT ON TABLE public.ai_model_lists IS 'Models the AI providers reported. Read and written by the server only.';
