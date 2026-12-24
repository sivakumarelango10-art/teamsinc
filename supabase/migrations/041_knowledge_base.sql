-- The knowledge base: spaces, folders, articles with versions, drafts, comments, favourites and views.
-- Published text and unpublished drafts are separate tables, so a reader can never reach a draft.
SET LOCAL lock_timeout = '10s';

CREATE TABLE IF NOT EXISTS public.kb_spaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 100),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  access TEXT NOT NULL CHECK (access IN ('WORKSPACE', 'DEPARTMENT', 'PROJECT', 'RESTRICTED')),
  department_id UUID REFERENCES public.departments(id) ON DELETE CASCADE,
  project_id UUID REFERENCES public.projects(id) ON DELETE CASCADE,
  needs_approval BOOLEAN NOT NULL DEFAULT false,
  review_days INTEGER CHECK (review_days BETWEEN 7 AND 1095),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((access = 'DEPARTMENT') = (department_id IS NOT NULL)),
  CHECK ((access = 'PROJECT') = (project_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_kb_spaces_department ON public.kb_spaces(department_id) WHERE department_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_kb_spaces_project ON public.kb_spaces(project_id) WHERE project_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.kb_space_members (
  space_id UUID NOT NULL REFERENCES public.kb_spaces(id) ON DELETE CASCADE,
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  can_edit BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (space_id, profile_id)
);
CREATE INDEX IF NOT EXISTS idx_kb_space_members_profile ON public.kb_space_members(profile_id);

CREATE TABLE IF NOT EXISTS public.kb_folders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id UUID NOT NULL REFERENCES public.kb_spaces(id) ON DELETE CASCADE,
  parent_id UUID REFERENCES public.kb_folders(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100)
);
CREATE INDEX IF NOT EXISTS idx_kb_folders_space ON public.kb_folders(space_id);
CREATE INDEX IF NOT EXISTS idx_kb_folders_parent ON public.kb_folders(parent_id) WHERE parent_id IS NOT NULL;

-- What readers see. An article that was never published has version 0 and is visible to its owner only.
CREATE TABLE IF NOT EXISTS public.kb_articles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id UUID NOT NULL REFERENCES public.kb_spaces(id) ON DELETE CASCADE,
  folder_id UUID REFERENCES public.kb_folders(id) ON DELETE SET NULL,
  owner_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  category TEXT NOT NULL DEFAULT 'GUIDE' CHECK (category IN ('GUIDE', 'POLICY', 'PROCESS', 'REFERENCE', 'ONBOARDING', 'OTHER')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 200),
  body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 200000),
  tags TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 15),
  version INTEGER NOT NULL DEFAULT 0,
  is_archived BOOLEAN NOT NULL DEFAULT false,
  published_at TIMESTAMPTZ,
  published_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  review_due_on DATE,
  review_reminded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  search TSVECTOR
);
CREATE INDEX IF NOT EXISTS idx_kb_articles_space ON public.kb_articles(space_id);
CREATE INDEX IF NOT EXISTS idx_kb_articles_folder ON public.kb_articles(folder_id) WHERE folder_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_kb_articles_owner ON public.kb_articles(owner_id);
CREATE INDEX IF NOT EXISTS idx_kb_articles_search ON public.kb_articles USING gin (search);
CREATE INDEX IF NOT EXISTS idx_kb_articles_review ON public.kb_articles(review_due_on) WHERE review_due_on IS NOT NULL AND NOT is_archived;

-- to_tsvector refuses text with too many words. The limit of the body keeps well below that.
CREATE OR REPLACE FUNCTION public.index_kb_article()
RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.search := setweight(to_tsvector('english', NEW.title), 'A') || setweight(to_tsvector('english', array_to_string(NEW.tags, ' ')), 'B') || setweight(to_tsvector('english', NEW.body), 'D');
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_index_kb_article ON public.kb_articles;
CREATE TRIGGER trg_index_kb_article BEFORE INSERT OR UPDATE OF title, tags, body ON public.kb_articles FOR EACH ROW EXECUTE FUNCTION public.index_kb_article();

-- One draft per article. base_version tells which version it changes.
CREATE TABLE IF NOT EXISTS public.kb_drafts (
  article_id UUID PRIMARY KEY REFERENCES public.kb_articles(id) ON DELETE CASCADE,
  author_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 200),
  body TEXT NOT NULL DEFAULT '' CHECK (length(body) <= 200000),
  tags TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(tags) <= 15),
  category TEXT NOT NULL,
  folder_id UUID REFERENCES public.kb_folders(id) ON DELETE SET NULL,
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  base_version INTEGER NOT NULL,
  request_id UUID REFERENCES public.requests(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_kb_drafts_author ON public.kb_drafts(author_id);
CREATE INDEX IF NOT EXISTS idx_kb_drafts_request ON public.kb_drafts(request_id) WHERE request_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.kb_versions (
  article_id UUID NOT NULL REFERENCES public.kb_articles(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  tags TEXT[] NOT NULL DEFAULT '{}',
  note TEXT NOT NULL DEFAULT '',
  author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (article_id, version)
);

CREATE TABLE IF NOT EXISTS public.kb_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  article_id UUID NOT NULL REFERENCES public.kb_articles(id) ON DELETE CASCADE,
  author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_kb_comments_article ON public.kb_comments(article_id, created_at);

CREATE TABLE IF NOT EXISTS public.kb_favourites (
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  article_id UUID NOT NULL REFERENCES public.kb_articles(id) ON DELETE CASCADE,
  PRIMARY KEY (profile_id, article_id)
);
CREATE INDEX IF NOT EXISTS idx_kb_favourites_article ON public.kb_favourites(article_id);
CREATE TABLE IF NOT EXISTS public.kb_views (
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  article_id UUID NOT NULL REFERENCES public.kb_articles(id) ON DELETE CASCADE,
  viewed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (profile_id, article_id)
);
CREATE INDEX IF NOT EXISTS idx_kb_views_article ON public.kb_views(article_id);

-- The spaces a person may read, and whether they may write there. Restricted spaces are for their members and the Founder.
CREATE OR REPLACE FUNCTION private.my_spaces()
RETURNS TABLE (space_id UUID, can_edit BOOLEAN)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  WITH me AS (SELECT public.current_profile_id() AS id, public.is_founder() AS is_founder, public.is_admin_or_founder() AS is_manager, public.is_leadership() AS is_leader),
  spaces AS (
    SELECT s.id, s.access, m.can_edit AS member_edits, me.is_founder, me.is_manager, me.is_leader,
      EXISTS (SELECT 1 FROM public.departments d WHERE d.id = s.department_id AND d.manager_id = me.id) AS leads_department,
      EXISTS (SELECT 1 FROM public.department_members dm WHERE dm.department_id = s.department_id AND dm.user_id = me.id) AS in_department,
      EXISTS (SELECT 1 FROM public.projects p WHERE p.id = s.project_id AND p.owner_id = me.id) AS owns_project,
      EXISTS (SELECT 1 FROM public.project_members pm WHERE pm.project_id = s.project_id AND pm.user_id = me.id) AS in_project
    FROM me CROSS JOIN public.kb_spaces s LEFT JOIN public.kb_space_members m ON m.space_id = s.id AND m.profile_id = me.id
    WHERE me.id IS NOT NULL
  )
  SELECT id, COALESCE(member_edits, false) OR is_founder OR (is_manager AND access <> 'RESTRICTED') OR leads_department OR owns_project
  FROM spaces
  WHERE member_edits IS NOT NULL OR is_founder OR (access <> 'RESTRICTED' AND is_leader) OR access = 'WORKSPACE' OR leads_department OR in_department OR owns_project OR in_project;
$$;
REVOKE ALL ON FUNCTION private.my_spaces() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.my_spaces() TO authenticated;

-- The server asks this as the signed-in person, who may not use the schema "private" directly.
CREATE OR REPLACE FUNCTION public.get_my_spaces()
RETURNS TABLE (space_id UUID, can_edit BOOLEAN)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$ SELECT * FROM private.my_spaces() $$;
REVOKE ALL ON FUNCTION public.get_my_spaces() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_spaces() TO authenticated;

-- Drafts that wait for a decision of the signed-in person, or that they decided.
CREATE OR REPLACE FUNCTION private.drafts_i_review()
RETURNS SETOF UUID
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT d.article_id FROM public.kb_drafts d JOIN public.request_stages s ON s.request_id = d.request_id
  WHERE public.current_profile_id() IN (s.approver_id, s.decided_by) OR (s.approver_role = 'ADMIN' AND public.is_admin_or_founder()) OR public.is_founder();
$$;
REVOKE ALL ON FUNCTION private.drafts_i_review() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.drafts_i_review() TO authenticated;

SELECT private.open_for_reading('kb_spaces', 'id IN (SELECT m.space_id FROM private.my_spaces() m)', false);
SELECT private.open_for_reading('kb_space_members', 'space_id IN (SELECT m.space_id FROM private.my_spaces() m)', false);
SELECT private.open_for_reading('kb_folders', 'space_id IN (SELECT m.space_id FROM private.my_spaces() m)', false);
-- Archived articles stay with the people who may write.
SELECT private.open_for_reading('kb_articles', 'CASE WHEN version = 0 THEN owner_id = (SELECT public.current_profile_id()) OR id IN (SELECT d.article_id FROM public.kb_drafts d)
  WHEN is_archived THEN space_id IN (SELECT m.space_id FROM private.my_spaces() m WHERE m.can_edit)
  ELSE space_id IN (SELECT m.space_id FROM private.my_spaces() m) END');
-- A draft belongs to its author, and to the people who decide about it.
SELECT private.open_for_reading('kb_drafts', 'author_id = (SELECT public.current_profile_id()) OR article_id IN (SELECT private.drafts_i_review())', false);
SELECT private.open_for_reading('kb_versions', 'article_id IN (SELECT a.id FROM public.kb_articles a)', false);
SELECT private.open_for_reading('kb_comments', 'article_id IN (SELECT a.id FROM public.kb_articles a)');
SELECT private.open_for_reading('kb_favourites', 'profile_id = (SELECT public.current_profile_id())', false);
SELECT private.open_for_reading('kb_views', 'profile_id = (SELECT public.current_profile_id())', false);

DROP TRIGGER IF EXISTS trg_delete_article_files ON public.kb_articles;
CREATE TRIGGER trg_delete_article_files AFTER DELETE ON public.kb_articles FOR EACH ROW EXECUTE FUNCTION public.delete_files_of_record('article');
REVOKE ALL ON FUNCTION public.index_kb_article() FROM PUBLIC, anon, authenticated;
