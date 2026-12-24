-- Clients: contacts, deals, history and follow-ups for the people who look after them, and a portal for the clients.
-- A client has no profile. So every table keeps refusing them (033), and the portal of the server gives out only what
-- was shared with their organisation. The one thing they read directly is a shared file in the storage.
SET LOCAL lock_timeout = '10s';

CREATE TABLE IF NOT EXISTS public.clients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 160),
  kind TEXT NOT NULL DEFAULT 'COMPANY' CHECK (kind IN ('COMPANY', 'PERSON')),
  status TEXT NOT NULL DEFAULT 'PROSPECT' CHECK (status IN ('PROSPECT', 'ACTIVE', 'PAUSED', 'FORMER')),
  website TEXT NOT NULL DEFAULT '' CHECK (length(website) <= 300),
  industry TEXT NOT NULL DEFAULT '' CHECK (length(industry) <= 120),
  address TEXT NOT NULL DEFAULT '' CHECK (length(address) <= 500),
  notes TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 8000),
  owner_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_clients_name ON public.clients(lower(name));
CREATE INDEX IF NOT EXISTS idx_clients_owner ON public.clients(owner_id) WHERE owner_id IS NOT NULL;

-- Who works for a client besides the owner.
CREATE TABLE IF NOT EXISTS public.client_team (
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  PRIMARY KEY (client_id, profile_id)
);
CREATE INDEX IF NOT EXISTS idx_client_team_profile ON public.client_team(profile_id);

CREATE TABLE IF NOT EXISTS public.client_contacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL CHECK (length(full_name) BETWEEN 2 AND 120),
  position TEXT NOT NULL DEFAULT '' CHECK (length(position) <= 120),
  email TEXT NOT NULL DEFAULT '' CHECK (length(email) <= 254),
  phone TEXT NOT NULL DEFAULT '' CHECK (length(phone) <= 40),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (id, client_id)
);
CREATE INDEX IF NOT EXISTS idx_client_contacts_client ON public.client_contacts(client_id);

-- An enquiry becomes a lead and an opportunity by moving through the stages.
CREATE TABLE IF NOT EXISTS public.client_deals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  contact_id UUID REFERENCES public.client_contacts(id) ON DELETE SET NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 200),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 8000),
  source TEXT NOT NULL DEFAULT '' CHECK (length(source) <= 120),
  stage TEXT NOT NULL DEFAULT 'ENQUIRY' CHECK (stage IN ('ENQUIRY', 'QUALIFIED', 'PROPOSAL', 'NEGOTIATION', 'WON', 'LOST')),
  value NUMERIC(14, 2) CHECK (value >= 0),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (currency ~ '^[A-Z]{3}$'),
  close_on DATE,
  deliver_on DATE,
  owner_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  project_id UUID REFERENCES public.projects(id) ON DELETE SET NULL,
  lost_reason TEXT NOT NULL DEFAULT '' CHECK (length(lost_reason) <= 1000),
  stage_since TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at TIMESTAMPTZ,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((stage IN ('WON', 'LOST')) = (closed_at IS NOT NULL)),
  CHECK (stage <> 'LOST' OR lost_reason <> '')
);
CREATE INDEX IF NOT EXISTS idx_client_deals_client ON public.client_deals(client_id);
CREATE INDEX IF NOT EXISTS idx_client_deals_open ON public.client_deals(stage) WHERE closed_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_client_deals_contact ON public.client_deals(contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_client_deals_owner ON public.client_deals(owner_id) WHERE owner_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_client_deals_project ON public.client_deals(project_id) WHERE project_id IS NOT NULL;

-- What was said, and what was promised to happen next.
CREATE TABLE IF NOT EXISTS public.client_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  deal_id UUID REFERENCES public.client_deals(id) ON DELETE SET NULL,
  contact_id UUID REFERENCES public.client_contacts(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('NOTE', 'CALL', 'MEETING', 'EMAIL', 'MESSAGE')),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 8000),
  happened_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  follow_up_on DATE,
  follow_up_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  followed_up_at TIMESTAMPTZ,
  reminded_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_client_notes_client ON public.client_notes(client_id, happened_at DESC);
CREATE INDEX IF NOT EXISTS idx_client_notes_deal ON public.client_notes(deal_id) WHERE deal_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_client_notes_contact ON public.client_notes(contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_client_notes_follow_up ON public.client_notes(follow_up_on) WHERE follow_up_on IS NOT NULL AND followed_up_at IS NULL;

-- -----------------------------------------------------------------------------
-- What the client gets to see. Nothing is taken from tasks or chats: people write it, or pick it, for the client.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.client_projects (
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 200), -- the name for the client
  summary TEXT NOT NULL DEFAULT '' CHECK (length(summary) <= 4000),
  deliver_on DATE,
  is_shared BOOLEAN NOT NULL DEFAULT false,
  shared_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (client_id, project_id)
);
CREATE INDEX IF NOT EXISTS idx_client_projects_project ON public.client_projects(project_id);

CREATE TABLE IF NOT EXISTS public.client_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  project_id UUID,
  kind TEXT NOT NULL CHECK (kind IN ('UPDATE', 'MILESTONE', 'DOCUMENT', 'DELIVERABLE')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 200),
  body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 8000),
  percent SMALLINT CHECK (percent BETWEEN 0 AND 100),
  due_on DATE,
  milestone_id UUID REFERENCES public.project_milestones(id) ON DELETE SET NULL,
  -- NONE: nothing to answer. The client answers milestones and deliverables.
  review TEXT NOT NULL DEFAULT 'NONE' CHECK (review IN ('NONE', 'ASKED', 'ACCEPTED', 'CHANGES')),
  feedback TEXT NOT NULL DEFAULT '' CHECK (length(feedback) <= 4000),
  reviewed_by UUID REFERENCES public.client_contacts(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  shared_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  shared_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- A project that is not connected with the client any more takes its items along.
  FOREIGN KEY (client_id, project_id) REFERENCES public.client_projects(client_id, project_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_client_items_client ON public.client_items(client_id, project_id, shared_at DESC);
CREATE INDEX IF NOT EXISTS idx_client_items_milestone ON public.client_items(milestone_id) WHERE milestone_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_client_items_reviewed_by ON public.client_items(reviewed_by) WHERE reviewed_by IS NOT NULL;
DROP TRIGGER IF EXISTS trg_delete_client_item_files ON public.client_items;
CREATE TRIGGER trg_delete_client_item_files AFTER DELETE ON public.client_items FOR EACH ROW EXECUTE FUNCTION public.delete_files_of_record('client_item');

CREATE TABLE IF NOT EXISTS public.client_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number INTEGER GENERATED ALWAYS AS IDENTITY UNIQUE,
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  project_id UUID REFERENCES public.projects(id) ON DELETE SET NULL,
  contact_id UUID REFERENCES public.client_contacts(id) ON DELETE SET NULL,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 200),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 8000),
  status TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW', 'IN_PROGRESS', 'DONE', 'DECLINED')),
  task_id UUID REFERENCES public.tasks(id) ON DELETE SET NULL, -- internal, the portal never names it
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_client_requests_client ON public.client_requests(client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_client_requests_project ON public.client_requests(project_id) WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_client_requests_contact ON public.client_requests(contact_id) WHERE contact_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_client_requests_task ON public.client_requests(task_id) WHERE task_id IS NOT NULL;

-- The conversation of the portal. It is a table of its own, so it can never mix with an internal chat.
CREATE TABLE IF NOT EXISTS public.client_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id UUID NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  request_id UUID REFERENCES public.client_requests(id) ON DELETE CASCADE,
  author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  contact_id UUID REFERENCES public.client_contacts(id) ON DELETE SET NULL,
  is_from_client BOOLEAN NOT NULL,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS idx_client_messages_client ON public.client_messages(client_id, created_at);
CREATE INDEX IF NOT EXISTS idx_client_messages_request ON public.client_messages(request_id) WHERE request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_client_messages_contact ON public.client_messages(contact_id) WHERE contact_id IS NOT NULL;

-- Who of a client may sign in. This is no profile and has no workspace role.
CREATE TABLE IF NOT EXISTS public.client_accounts (
  contact_id UUID PRIMARY KEY,
  client_id UUID NOT NULL,
  email TEXT NOT NULL CHECK (email = lower(email)),
  auth_user_id UUID UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT true,
  invited_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ,
  FOREIGN KEY (contact_id, client_id) REFERENCES public.client_contacts(id, client_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_client_accounts_email ON public.client_accounts(email);
CREATE INDEX IF NOT EXISTS idx_client_accounts_client ON public.client_accounts(client_id);

-- -----------------------------------------------------------------------------
-- Reading: the Founder and Admins everything, others the clients they own or work for
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.my_clients()
RETURNS SETOF UUID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_me UUID := public.current_profile_id();
BEGIN
  IF v_me IS NULL THEN RETURN; END IF;
  RETURN QUERY SELECT c.id FROM public.clients c WHERE c.owner_id = v_me OR public.is_admin_or_founder()
    UNION SELECT m.client_id FROM public.client_team m WHERE m.profile_id = v_me;
END;
$$;
REVOKE ALL ON FUNCTION private.my_clients() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.my_clients() TO authenticated;

SELECT private.open_for_reading('clients', 'id IN (SELECT private.my_clients())');
SELECT private.open_for_reading(name, 'client_id IN (SELECT private.my_clients())', is_live)
FROM (VALUES ('client_team', false), ('client_contacts', false), ('client_deals', true), ('client_notes', true), ('client_projects', false), ('client_items', true), ('client_requests', true), ('client_messages', true), ('client_accounts', false)) AS tables(name, is_live);

CREATE OR REPLACE FUNCTION private.can_see_record(p_type TEXT, p_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_type = 'request' THEN RETURN EXISTS (SELECT 1 FROM public.requests WHERE id = p_id);
  ELSIF p_type = 'article' THEN RETURN EXISTS (SELECT 1 FROM public.kb_articles WHERE id = p_id);
  ELSIF p_type = 'meeting' THEN RETURN EXISTS (SELECT 1 FROM public.meeting_workspaces WHERE meeting_id = p_id);
  ELSIF p_type = 'incident' THEN RETURN EXISTS (SELECT 1 FROM public.incidents WHERE id = p_id);
  ELSIF p_type = 'client_item' THEN RETURN EXISTS (SELECT 1 FROM public.client_items WHERE id = p_id);
  ELSIF p_type = 'journey_item' THEN RETURN EXISTS (
    SELECT 1 FROM public.journey_items i JOIN public.journeys j ON j.id = i.journey_id
    WHERE i.id = p_id AND (public.is_admin_or_founder() OR j.profile_id = public.current_profile_id()));
  END IF;
  RETURN false;
END;
$$;

-- The only thing the storage gives a client: a file of an item that is shared with their organisation right now.
CREATE OR REPLACE FUNCTION private.client_may_open_file(p_name TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.client_accounts a JOIN public.client_items i ON i.client_id = a.client_id
      JOIN public.workspace_files f ON f.entity_type = 'client_item' AND f.entity_id = i.id
      LEFT JOIN public.client_projects p ON p.client_id = i.client_id AND p.project_id = i.project_id
    WHERE a.auth_user_id = auth.uid() AND a.is_active AND f.path = p_name AND (i.project_id IS NULL OR p.is_shared));
$$;
REVOKE ALL ON FUNCTION private.client_may_open_file(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.client_may_open_file(TEXT) TO authenticated;
DROP POLICY IF EXISTS "Clients open files shared with them" ON storage.objects;
CREATE POLICY "Clients open files shared with them" ON storage.objects
  FOR SELECT TO authenticated USING (bucket_id = 'workspace-files' AND (SELECT public.current_profile_id()) IS NULL AND private.client_may_open_file(name));

-- -----------------------------------------------------------------------------
-- Signing in. One address is a member or a client, never both, so nobody turns from one into the other unnoticed.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.keep_clients_and_members_apart()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  -- Both sides wait for each other here, otherwise two people could add the same address at the same moment.
  PERFORM pg_advisory_xact_lock(hashtext('address:' || lower(NEW.email)));
  IF TG_TABLE_NAME = 'profiles' THEN
    IF EXISTS (SELECT 1 FROM public.client_accounts WHERE email = lower(NEW.email)) THEN
      RAISE EXCEPTION 'This address belongs to the portal account of a client. Remove that account first.' USING ERRCODE = '42501';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM public.profiles WHERE lower(email) = NEW.email) THEN
    RAISE EXCEPTION 'This address belongs to a member of the workspace.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_keep_members_apart ON public.profiles;
CREATE TRIGGER trg_keep_members_apart BEFORE INSERT OR UPDATE OF email ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.keep_clients_and_members_apart();

-- Somebody who signed in at Google before they were invited is connected now.
CREATE OR REPLACE FUNCTION public.link_client_sign_in()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.auth_user_id := (SELECT u.id FROM auth.users u WHERE lower(u.email) = NEW.email AND u.email_confirmed_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.auth_user_id = u.id) LIMIT 1);
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_a_keep_clients_apart ON public.client_accounts;
CREATE TRIGGER trg_a_keep_clients_apart BEFORE INSERT OR UPDATE OF email ON public.client_accounts FOR EACH ROW EXECUTE FUNCTION public.keep_clients_and_members_apart();
DROP TRIGGER IF EXISTS trg_link_client_sign_in ON public.client_accounts;
CREATE TRIGGER trg_link_client_sign_in BEFORE INSERT OR UPDATE OF email ON public.client_accounts FOR EACH ROW EXECUTE FUNCTION public.link_client_sign_in();

DROP TRIGGER IF EXISTS end_client_sessions ON public.client_accounts;
CREATE TRIGGER end_client_sessions AFTER UPDATE OF is_active, auth_user_id ON public.client_accounts FOR EACH ROW
  WHEN (OLD.auth_user_id IS NOT NULL AND ((OLD.is_active AND NOT NEW.is_active) OR OLD.auth_user_id IS DISTINCT FROM NEW.auth_user_id)) EXECUTE FUNCTION private.end_sessions_without_access();
DROP TRIGGER IF EXISTS end_client_sessions_on_removal ON public.client_accounts;
CREATE TRIGGER end_client_sessions_on_removal AFTER DELETE ON public.client_accounts FOR EACH ROW
  WHEN (OLD.auth_user_id IS NOT NULL) EXECUTE FUNCTION private.end_sessions_without_access();

-- As in 013. New: an invited client may sign in. They get no profile.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  reg_profile public.profiles%ROWTYPE;
  google_avatar TEXT;
BEGIN
  google_avatar := COALESCE(NEW.raw_user_meta_data->>'avatar_url', NEW.raw_user_meta_data->>'picture');

  SELECT * INTO reg_profile
  FROM public.profiles
  WHERE lower(email) = lower(NEW.email)
  FOR UPDATE;

  IF reg_profile.id IS NULL THEN
    UPDATE public.client_accounts SET auth_user_id = NEW.id WHERE email = lower(NEW.email) AND is_active AND auth_user_id IS NULL;
    IF FOUND THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Access denied: your email is not registered by the Founder.';
  END IF;

  IF NOT reg_profile.is_active THEN
    RAISE EXCEPTION 'Access denied: this TeamSync account has been deactivated.';
  END IF;

  IF reg_profile.auth_user_id IS NOT NULL AND reg_profile.auth_user_id <> NEW.id THEN
    RAISE EXCEPTION 'Access denied: this TeamSync profile is already linked to another Auth account.';
  END IF;

  PERFORM set_config('app.allow_auth_user_link', 'true', true);

  UPDATE public.profiles
  SET auth_user_id = NEW.id,
      avatar_url = COALESCE(profiles.avatar_url, google_avatar),
      updated_at = now()
  WHERE id = reg_profile.id;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.keep_clients_and_members_apart(), public.link_client_sign_in(), public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- What a client did in the portal is kept as theirs, not as something the system did.
ALTER TABLE public.workspace_audit DROP CONSTRAINT IF EXISTS workspace_audit_actor_kind_check;
ALTER TABLE public.workspace_audit ADD CONSTRAINT workspace_audit_actor_kind_check CHECK (actor_kind IN ('PERSON', 'COPILOT', 'AUTOMATION', 'SYSTEM', 'CLIENT'));
