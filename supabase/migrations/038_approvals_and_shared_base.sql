-- The base that the newer parts of the workspace share, and the Approval Centre.
-- Everything here is written through the server, which checks who may do what. People only read, and row
-- security decides which rows. Nothing that exists is changed or deleted.
SET LOCAL lock_timeout = '10s';

-- -----------------------------------------------------------------------------
-- Shared base
-- -----------------------------------------------------------------------------
-- Makes a table readable for signed-in people under one condition, never writable, and live if wanted.
CREATE OR REPLACE FUNCTION private.open_for_reading(p_table TEXT, p_condition TEXT, p_live BOOLEAN DEFAULT true)
RETURNS VOID
LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
BEGIN
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', p_table);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', p_table);
  EXECUTE format('GRANT SELECT ON public.%I TO authenticated', p_table);
  EXECUTE format('DROP POLICY IF EXISTS "Who may read" ON public.%I', p_table);
  EXECUTE format('CREATE POLICY "Who may read" ON public.%I FOR SELECT TO authenticated USING (%s)', p_table, p_condition);
  EXECUTE format('DROP POLICY IF EXISTS "Active accounts only" ON public.%I', p_table);
  EXECUTE format('CREATE POLICY "Active accounts only" ON public.%I AS RESTRICTIVE FOR ALL TO authenticated
    USING ((SELECT public.current_profile_id()) IS NOT NULL) WITH CHECK ((SELECT public.current_profile_id()) IS NOT NULL)', p_table);
  IF p_live AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = p_table) THEN
    EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', p_table);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION private.open_for_reading(TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;

-- Who leads a department. This is separate from the workspace roles.
ALTER TABLE public.departments ADD COLUMN IF NOT EXISTS manager_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_departments_manager ON public.departments(manager_id) WHERE manager_id IS NOT NULL;

-- The people in the departments that the signed-in person manages.
CREATE OR REPLACE FUNCTION private.people_i_manage()
RETURNS SETOF UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT m.user_id FROM public.department_members m JOIN public.departments d ON d.id = m.department_id
  WHERE d.manager_id = public.current_profile_id();
$$;

CREATE TABLE IF NOT EXISTS public.workspace_settings (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  severity_labels JSONB NOT NULL DEFAULT '{"P0": "Critical outage", "P1": "Major problem", "P2": "Limited problem", "P3": "Minor problem"}',
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO public.workspace_settings DEFAULT VALUES ON CONFLICT DO NOTHING;
SELECT private.open_for_reading('workspace_settings', 'true', false);

-- Who did what. Rows are only added.
CREATE TABLE IF NOT EXISTS public.workspace_audit (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_kind TEXT NOT NULL DEFAULT 'PERSON' CHECK (actor_kind IN ('PERSON', 'COPILOT', 'AUTOMATION', 'SYSTEM')),
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id UUID NOT NULL,
  detail JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_workspace_audit_entity ON public.workspace_audit(entity_type, entity_id, id);
CREATE INDEX IF NOT EXISTS idx_workspace_audit_actor ON public.workspace_audit(actor_id, id DESC);
SELECT private.open_for_reading('workspace_audit', '(SELECT public.is_admin_or_founder())', false);

-- Which kinds of notification somebody turned off, e.g. {"recognition": false}. All others are on.
ALTER TABLE public.user_settings ADD COLUMN IF NOT EXISTS notification_preferences JSONB NOT NULL DEFAULT '{}';
GRANT INSERT (notification_preferences), UPDATE (notification_preferences) ON public.user_settings TO authenticated;

-- The database calls the server for work that nobody waits for. Only the server and the database know the secret.
CREATE TABLE IF NOT EXISTS private.background_runner (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  url TEXT NOT NULL DEFAULT 'https://team.sincommunity.in/api/v1/jobs/run',
  secret TEXT NOT NULL DEFAULT replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  last_run_at TIMESTAMPTZ,
  last_result JSONB
);
INSERT INTO private.background_runner DEFAULT VALUES ON CONFLICT DO NOTHING;
REVOKE ALL ON private.background_runner FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.wake_background_runner()
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF to_regnamespace('net') IS NULL THEN RETURN; END IF;
  PERFORM net.http_post(url := r.url, body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'X-Job-Secret', r.secret), timeout_milliseconds := 55000)
  FROM private.background_runner r;
END;
$$;
REVOKE ALL ON FUNCTION private.wake_background_runner() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF to_regnamespace('cron') IS NOT NULL THEN
    PERFORM cron.schedule('teamsinc-background-work', '*/5 * * * *', 'SELECT private.wake_background_runner()');
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- Approval Centre: one system for every kind of request
-- -----------------------------------------------------------------------------
-- kind says what happens after approval. The kinds of other modules are created there, not by hand.
CREATE TABLE IF NOT EXISTS public.request_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  description TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'GENERAL' CHECK (kind IN ('GENERAL', 'PROJECT_ACCESS', 'DEPARTMENT_TRANSFER', 'LEAVE', 'TIMESHEET', 'DOCUMENT', 'WORKFLOW')),
  stages JSONB NOT NULL CHECK (jsonb_typeof(stages) = 'array' AND jsonb_array_length(stages) BETWEEN 1 AND 5),
  due_days SMALLINT NOT NULL DEFAULT 3 CHECK (due_days BETWEEN 1 AND 90),
  allow_self_approval BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO public.request_categories (key, name, description, kind, stages, due_days) VALUES
  ('leave', 'Leave', 'Time away from work or working from home', 'LEAVE', '[{"approver": "MANAGER"}]', 3),
  ('timesheet', 'Timesheet', 'The recorded hours of a week', 'TIMESHEET', '[{"approver": "MANAGER"}]', 5),
  ('document', 'Document approval', 'An article before it is published', 'DOCUMENT', '[{"approver": "ADMIN"}]', 5),
  ('workflow', 'Workflow approval', 'An automation that waits for a decision', 'WORKFLOW', '[{"approver": "ADMIN"}]', 2),
  ('project-access', 'Project access', 'Join the team of a project', 'PROJECT_ACCESS', '[{"approver": "PROJECT_OWNER"}]', 3),
  ('department-transfer', 'Department transfer', 'Move to another department', 'DEPARTMENT_TRANSFER', '[{"approver": "MANAGER"}, {"approver": "ADMIN"}]', 7),
  ('resource', 'Resources', 'People, budget or tools for your work', 'GENERAL', '[{"approver": "MANAGER"}, {"approver": "ADMIN"}]', 5),
  ('equipment', 'Equipment', 'A laptop, a phone or other equipment', 'GENERAL', '[{"approver": "MANAGER"}, {"approver": "ADMIN"}]', 7),
  ('other', 'Something else', 'Any other request that needs a decision', 'GENERAL', '[{"approver": "ADMIN"}]', 5)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
  category_id UUID NOT NULL REFERENCES public.request_categories(id),
  requester_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 200),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 8000),
  priority TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'URGENT')),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'CHANGES_REQUESTED', 'APPROVED', 'REJECTED', 'CANCELLED')),
  project_id UUID REFERENCES public.projects(id) ON DELETE SET NULL,
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  from_department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  subject_id UUID, -- the leave, timesheet, article or workflow run, by the kind of the category
  due_at TIMESTAMPTZ NOT NULL,
  overdue_notified_at TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_requests_requester ON public.requests(requester_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_requests_open ON public.requests(due_at) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS idx_requests_category ON public.requests(category_id);
CREATE INDEX IF NOT EXISTS idx_requests_project ON public.requests(project_id) WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_requests_department ON public.requests(department_id) WHERE department_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_requests_from_department ON public.requests(from_department_id) WHERE from_department_id IS NOT NULL;
-- A leave or timesheet waits for one decision at a time.
CREATE UNIQUE INDEX IF NOT EXISTS uq_requests_open_subject ON public.requests(subject_id) WHERE subject_id IS NOT NULL AND status IN ('PENDING', 'CHANGES_REQUESTED');

-- Either one person decides, or anybody with the workspace role.
CREATE TABLE IF NOT EXISTS public.request_stages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES public.requests(id) ON DELETE CASCADE,
  position SMALLINT NOT NULL,
  approver_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  approver_role TEXT CHECK (approver_role IN ('ADMIN', 'FOUNDER')),
  status TEXT NOT NULL DEFAULT 'WAITING' CHECK (status IN ('WAITING', 'CURRENT', 'APPROVED', 'REJECTED', 'CHANGES_REQUESTED', 'CLOSED')),
  decided_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  note TEXT NOT NULL DEFAULT '',
  UNIQUE (request_id, position)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_request_current_stage ON public.request_stages(request_id) WHERE status = 'CURRENT';
CREATE INDEX IF NOT EXISTS idx_request_stages_approver ON public.request_stages(approver_id) WHERE approver_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_request_stages_decided_by ON public.request_stages(decided_by) WHERE decided_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.request_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES public.requests(id) ON DELETE CASCADE,
  author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_request_comments_request ON public.request_comments(request_id, created_at);
CREATE INDEX IF NOT EXISTS idx_request_comments_author ON public.request_comments(author_id) WHERE author_id IS NOT NULL;

-- Requests in which the signed-in person decides or decided. A function, because stages ask requests and the other way round.
CREATE OR REPLACE FUNCTION private.requests_i_decide()
RETURNS SETOF UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$ SELECT request_id FROM public.request_stages WHERE public.current_profile_id() IN (approver_id, decided_by) $$;

SELECT private.open_for_reading('request_categories', 'true', false);
SELECT private.open_for_reading('requests', '(SELECT public.is_admin_or_founder()) OR requester_id = (SELECT public.current_profile_id()) OR id IN (SELECT private.requests_i_decide())');
SELECT private.open_for_reading('request_stages', 'request_id IN (SELECT r.id FROM public.requests r)', false);
SELECT private.open_for_reading('request_comments', 'request_id IN (SELECT r.id FROM public.requests r)');

-- -----------------------------------------------------------------------------
-- Files of requests and of the newer modules. Whoever may see the record may see its files.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.workspace_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type TEXT NOT NULL,
  entity_id UUID NOT NULL,
  path TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 255),
  size BIGINT NOT NULL,
  type TEXT NOT NULL,
  owner_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_workspace_files_entity ON public.workspace_files(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_workspace_files_owner ON public.workspace_files(owner_id) WHERE owner_id IS NOT NULL;

-- Runs with the rights of the person, so the row security of the record decides. Each kind is a branch of its own,
-- because the tables of the later kinds (041, 043) do not exist yet and a branch is only read when it is reached.
CREATE OR REPLACE FUNCTION private.can_see_record(p_type TEXT, p_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql STABLE SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_type = 'request' THEN RETURN EXISTS (SELECT 1 FROM public.requests WHERE id = p_id);
  ELSIF p_type = 'article' THEN RETURN EXISTS (SELECT 1 FROM public.kb_articles WHERE id = p_id);
  ELSIF p_type = 'meeting' THEN RETURN EXISTS (SELECT 1 FROM public.meeting_workspaces WHERE meeting_id = p_id);
  ELSIF p_type = 'incident' THEN RETURN EXISTS (SELECT 1 FROM public.incidents WHERE id = p_id);
  END IF;
  RETURN false;
END;
$$;
SELECT private.open_for_reading('workspace_files', 'private.can_see_record(entity_type, entity_id)', false);

-- No SVG and no HTML: they can carry scripts.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('workspace-files', 'workspace-files', false, 20971520, ARRAY[
  'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf', 'text/plain', 'text/csv', 'text/markdown', 'application/zip',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE OR REPLACE FUNCTION private.is_attached_file(p_name TEXT)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$ SELECT EXISTS (SELECT 1 FROM public.workspace_files WHERE path = p_name) $$;

DROP POLICY IF EXISTS "Files are visible with their record" ON storage.objects;
CREATE POLICY "Files are visible with their record" ON storage.objects
  FOR SELECT TO authenticated USING (bucket_id = 'workspace-files' AND (SELECT public.current_profile_id()) IS NOT NULL AND (
    split_part(name, '/', 1) = (SELECT auth.uid())::text AND NOT private.is_attached_file(name)
    OR EXISTS (SELECT 1 FROM public.workspace_files f WHERE f.path = objects.name)));
DROP POLICY IF EXISTS "People upload files into their own folder" ON storage.objects;
CREATE POLICY "People upload files into their own folder" ON storage.objects
  FOR INSERT TO authenticated WITH CHECK (bucket_id = 'workspace-files' AND (SELECT public.current_profile_id()) IS NOT NULL
    AND split_part(name, '/', 1) = (SELECT auth.uid())::text);
-- An upload whose record was never saved. Files of a record go through the queue.
DROP POLICY IF EXISTS "People remove their files without a record" ON storage.objects;
CREATE POLICY "People remove their files without a record" ON storage.objects
  FOR DELETE TO authenticated USING (bucket_id = 'workspace-files' AND split_part(name, '/', 1) = (SELECT auth.uid())::text
    AND NOT private.is_attached_file(name));

CREATE OR REPLACE FUNCTION public.queue_workspace_file()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  -- The server checked who uploaded it when the file was attached.
  INSERT INTO private.storage_cleanup_queue (bucket_id, name, requested_by) VALUES ('workspace-files', OLD.path, public.current_profile_id())
  ON CONFLICT (bucket_id, name) DO NOTHING;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_queue_workspace_file ON public.workspace_files;
CREATE TRIGGER trg_queue_workspace_file AFTER DELETE ON public.workspace_files FOR EACH ROW EXECUTE FUNCTION public.queue_workspace_file();

-- The files go with their record. The argument is the entity_type.
CREATE OR REPLACE FUNCTION public.delete_files_of_record()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  DELETE FROM public.workspace_files WHERE entity_type = TG_ARGV[0] AND entity_id = OLD.id;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_delete_request_files ON public.requests;
CREATE TRIGGER trg_delete_request_files AFTER DELETE ON public.requests FOR EACH ROW EXECUTE FUNCTION public.delete_files_of_record('request');

-- As in 030, plus the files of this migration.
CREATE OR REPLACE FUNCTION public.check_unused_storage(p_queue BOOLEAN DEFAULT false)
RETURNS TABLE (file_count INTEGER, total_bytes BIGINT, empty_groups INTEGER)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  me UUID := public.current_profile_id();
BEGIN
  IF NOT public.is_founder() THEN
    RAISE EXCEPTION 'Only the Founder can check workspace storage.' USING ERRCODE = '42501';
  END IF;

  SELECT count(*)::int INTO empty_groups FROM public.chat_groups g
  WHERE NOT EXISTS (SELECT 1 FROM public.chat_group_members m WHERE m.group_id = g.id);
  IF p_queue THEN
    DELETE FROM public.chat_groups g
    WHERE NOT EXISTS (SELECT 1 FROM public.chat_group_members m WHERE m.group_id = g.id);
  END IF;

  CREATE TEMP TABLE unused_files ON COMMIT DROP AS
  SELECT o.bucket_id AS bucket, o.name AS file, COALESCE((o.metadata->>'size')::bigint, 0) AS bytes
  FROM storage.objects o
  WHERE o.created_at < now() - interval '1 day'
    AND CASE o.bucket_id
      WHEN 'chat-attachments' THEN NOT EXISTS (
        SELECT 1 FROM (
          SELECT file_url AS link FROM public.messages UNION ALL SELECT file_url FROM public.direct_messages
          UNION ALL SELECT screenshot_url FROM public.bug_reports UNION ALL SELECT file_url FROM public.ticket_attachments
          UNION ALL SELECT attachments::text FROM public.meetings UNION ALL SELECT attachments::text FROM public.task_progress_reports
          UNION ALL SELECT avatar_url FROM public.profiles
        ) used WHERE position(o.name IN used.link) > 0)
      WHEN 'avatars' THEN NOT EXISTS (
        SELECT 1 FROM (SELECT avatar_url AS link FROM public.profiles UNION ALL SELECT avatar_url FROM public.chat_groups) used
        WHERE position(o.name IN used.link) > 0)
      WHEN 'profile-media' THEN NOT EXISTS (SELECT 1 FROM public.profile_details d WHERE d.resume_path = o.name)
      WHEN 'project-showcase' THEN NOT EXISTS (SELECT 1 FROM public.project_posts p WHERE p.media @> ARRAY[o.name])
      WHEN 'weekly-attendance-photos' THEN NOT EXISTS (SELECT 1 FROM public.meeting_attendance a WHERE a.photo_path = o.name)
      WHEN 'workspace-files' THEN NOT EXISTS (SELECT 1 FROM public.workspace_files f WHERE f.path = o.name)
      ELSE false
    END;

  IF p_queue THEN
    INSERT INTO private.storage_cleanup_queue (bucket_id, name, requested_by)
    SELECT bucket, file, me FROM unused_files
    ON CONFLICT ON CONSTRAINT storage_cleanup_queue_pkey DO UPDATE SET requested_by = EXCLUDED.requested_by;
  END IF;
  SELECT count(*)::int, COALESCE(sum(bytes), 0)::bigint INTO file_count, total_bytes FROM unused_files;
  DROP TABLE unused_files;
  RETURN NEXT;
END;
$$;

DO $$
DECLARE
  fn TEXT;
BEGIN
  FOREACH fn IN ARRAY ARRAY['private.people_i_manage()', 'private.requests_i_decide()', 'private.can_see_record(TEXT, UUID)', 'private.is_attached_file(TEXT)'] LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION ' || fn || ' FROM PUBLIC, anon';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || fn || ' TO authenticated';
  END LOOP;
  FOREACH fn IN ARRAY ARRAY['public.queue_workspace_file()', 'public.delete_files_of_record()'] LOOP
    EXECUTE 'REVOKE ALL ON FUNCTION ' || fn || ' FROM PUBLIC, anon, authenticated';
  END LOOP;
END $$;
