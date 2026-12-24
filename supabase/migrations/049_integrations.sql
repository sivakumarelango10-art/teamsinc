-- Connections to other services (Gmail, Google Calendar, Google Drive, GitHub) and MCP servers.
-- Everything secret is encrypted by the server and lies in the schema private, which no browser can reach.
SET LOCAL lock_timeout = '10s';

-- ---------------------------------------------------------------------------
-- Connections
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.integrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL CHECK (provider IN ('gmail', 'calendar', 'drive', 'github')),
  scope TEXT NOT NULL DEFAULT 'PERSONAL' CHECK (scope IN ('PERSONAL', 'DEPARTMENT', 'WORKSPACE')),
  owner_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  department_id UUID REFERENCES public.departments(id) ON DELETE CASCADE,
  account TEXT NOT NULL DEFAULT '',
  -- What the person allowed the service to do, and what others may do through a shared connection.
  rights TEXT[] NOT NULL DEFAULT '{read}' CHECK (rights <@ ARRAY['read', 'write'] AND cardinality(rights) > 0),
  shared_rights TEXT[] NOT NULL DEFAULT '{}' CHECK (shared_rights <@ rights),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'EXPIRED')),
  error TEXT NOT NULL DEFAULT '',
  settings JSONB NOT NULL DEFAULT '{}',
  last_used_at TIMESTAMPTZ,
  last_synced_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT integrations_scope_fits CHECK ((scope = 'DEPARTMENT') = (department_id IS NOT NULL) AND (scope <> 'PERSONAL' OR shared_rights = '{}'))
);
CREATE UNIQUE INDEX IF NOT EXISTS integrations_one_personal ON public.integrations(owner_id, provider) WHERE scope = 'PERSONAL';
CREATE UNIQUE INDEX IF NOT EXISTS integrations_one_department ON public.integrations(department_id, provider) WHERE scope = 'DEPARTMENT';
CREATE UNIQUE INDEX IF NOT EXISTS integrations_one_workspace ON public.integrations(provider) WHERE scope = 'WORKSPACE';
CREATE INDEX IF NOT EXISTS idx_integrations_owner ON public.integrations(owner_id);

CREATE TABLE IF NOT EXISTS private.integration_secrets (
  integration_id UUID PRIMARY KEY REFERENCES public.integrations(id) ON DELETE CASCADE,
  tokens TEXT NOT NULL,
  expires_at TIMESTAMPTZ
);
-- One sign-in that was started. It is used once, by the person who started it, within ten minutes.
CREATE TABLE IF NOT EXISTS private.oauth_states (
  state_hash TEXT PRIMARY KEY,
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  wanted JSONB NOT NULL,
  verifier TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + interval '10 minutes'
);
CREATE INDEX IF NOT EXISTS idx_oauth_states_profile ON private.oauth_states(profile_id);

-- Which event of a calendar belongs to which meeting. Without a reference to the meeting, so that the event of a
-- deleted meeting can still be found and removed.
CREATE TABLE IF NOT EXISTS private.calendar_links (
  integration_id UUID NOT NULL REFERENCES public.integrations(id) ON DELETE CASCADE,
  meeting_id UUID NOT NULL,
  event_id TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT '',
  -- An event that came from the calendar is never written back, or both sides would answer each other for ever.
  is_origin BOOLEAN NOT NULL DEFAULT false,
  -- The Google Meet link of an event that was made for a meeting which is not saved yet. meeting_id is then only a placeholder.
  link TEXT NOT NULL DEFAULT '',
  ends_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (integration_id, meeting_id),
  UNIQUE (integration_id, event_id)
);
-- Something that must happen once outside, such as an email of an automation. Written down before it is tried.
CREATE TABLE IF NOT EXISTS private.external_calls (
  key TEXT PRIMARY KEY,
  result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- When the background work last asked another service for the start of an automation.
CREATE TABLE IF NOT EXISTS private.workflow_watches (
  workflow_id UUID PRIMARY KEY REFERENCES public.workflows(id) ON DELETE CASCADE,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- MCP servers
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mcp_servers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  host TEXT NOT NULL,
  access TEXT NOT NULL DEFAULT 'LEADERS' CHECK (access IN ('LEADERS', 'DEPARTMENT', 'EVERYBODY')),
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'OFF' CHECK (status IN ('ACTIVE', 'OFF')),
  has_secret BOOLEAN NOT NULL DEFAULT false,
  identity TEXT NOT NULL DEFAULT '',
  health TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (health IN ('UNKNOWN', 'OK', 'FAILED')),
  error TEXT NOT NULL DEFAULT '',
  checked_at TIMESTAMPTZ,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- The address can contain a key, so it is as secret as the key itself.
CREATE TABLE IF NOT EXISTS private.mcp_secrets (
  server_id UUID PRIMARY KEY REFERENCES public.mcp_servers(id) ON DELETE CASCADE,
  connection TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS public.mcp_tools (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  server_id UUID NOT NULL REFERENCES public.mcp_servers(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  input_schema JSONB NOT NULL DEFAULT '{}',
  -- Only a hint of the server. It decides nothing.
  says_read_only BOOLEAN NOT NULL DEFAULT false,
  is_enabled BOOLEAN NOT NULL DEFAULT false,
  needs_confirmation BOOLEAN NOT NULL DEFAULT true,
  -- A tool that changes after it was approved is switched off until somebody looks at it again.
  fingerprint TEXT NOT NULL,
  has_changed BOOLEAN NOT NULL DEFAULT false,
  is_gone BOOLEAN NOT NULL DEFAULT false,
  UNIQUE (server_id, name)
);

-- What was done through a connection: who, what, whether it worked. Never what was in it.
CREATE TABLE IF NOT EXISTS public.integration_log (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  integration_id UUID REFERENCES public.integrations(id) ON DELETE CASCADE,
  server_id UUID REFERENCES public.mcp_servers(id) ON DELETE CASCADE,
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_kind TEXT NOT NULL DEFAULT 'PERSON' CHECK (actor_kind IN ('PERSON', 'COPILOT', 'AUTOMATION', 'SYSTEM')),
  operation TEXT NOT NULL,
  is_ok BOOLEAN NOT NULL,
  error TEXT NOT NULL DEFAULT '',
  duration_ms INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(integration_id, server_id) = 1)
);
CREATE INDEX IF NOT EXISTS idx_integration_log_integration ON public.integration_log(integration_id, created_at DESC) WHERE integration_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_integration_log_server ON public.integration_log(server_id, created_at DESC) WHERE server_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_integration_log_actor ON public.integration_log(actor_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- Who sees what
-- ---------------------------------------------------------------------------
-- A personal connection is seen only by its owner, not even by the Founder. A shared one by the people it is shared with.
CREATE OR REPLACE FUNCTION private.my_integrations()
RETURNS SETOF UUID
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_me UUID := public.current_profile_id();
  v_role TEXT := public.current_user_role();
BEGIN
  RETURN QUERY SELECT i.id FROM public.integrations i WHERE i.owner_id = v_me OR i.scope = 'WORKSPACE'
    OR (i.scope = 'DEPARTMENT' AND (v_role IN ('FOUNDER', 'ADMIN') OR EXISTS (SELECT 1 FROM public.department_members m WHERE m.department_id = i.department_id AND m.user_id = v_me)
      OR EXISTS (SELECT 1 FROM public.departments d WHERE d.id = i.department_id AND d.manager_id = v_me)));
END;
$$;
CREATE OR REPLACE FUNCTION private.my_mcp_servers()
RETURNS SETOF UUID
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_me UUID := public.current_profile_id();
  v_role TEXT := public.current_user_role();
BEGIN
  RETURN QUERY SELECT s.id FROM public.mcp_servers s WHERE v_role IN ('FOUNDER', 'ADMIN')
    OR (s.status = 'ACTIVE' AND (s.access = 'EVERYBODY' OR (s.access = 'DEPARTMENT' AND EXISTS (SELECT 1 FROM public.department_members m WHERE m.department_id = s.department_id AND m.user_id = v_me))));
END;
$$;
REVOKE ALL ON FUNCTION private.my_integrations() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.my_mcp_servers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.my_integrations(), private.my_mcp_servers() TO authenticated;

SELECT private.open_for_reading('integrations', 'id IN (SELECT private.my_integrations())');
SELECT private.open_for_reading('mcp_servers', 'id IN (SELECT private.my_mcp_servers())');
SELECT private.open_for_reading('mcp_tools', 'server_id IN (SELECT private.my_mcp_servers()) AND ((is_enabled AND NOT is_gone) OR (SELECT public.current_user_role()) IN (''FOUNDER'', ''ADMIN''))', false);
SELECT private.open_for_reading('integration_log', 'actor_id = (SELECT public.current_profile_id()) OR (server_id IS NOT NULL AND (SELECT public.current_user_role()) IN (''FOUNDER'', ''ADMIN''))
  OR integration_id IN (SELECT i.id FROM public.integrations i WHERE i.owner_id = (SELECT public.current_profile_id()))', false);
