-- Recognition, suggestions and surveys. An anonymous answer or suggestion is stored without a person and without a time.
SET LOCAL lock_timeout = '10s';

-- -----------------------------------------------------------------------------
-- Recognition
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.kudos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('KUDOS', 'APPRECIATION', 'PROJECT', 'COLLABORATION', 'INNOVATION', 'PROBLEM_SOLVING', 'MENTORSHIP')),
  message TEXT NOT NULL CHECK (length(message) BETWEEN 3 AND 1000),
  -- TEAM: everybody, DEPARTMENT: people who share a department with a recipient, PRIVATE: only the people named.
  visibility TEXT NOT NULL DEFAULT 'TEAM' CHECK (visibility IN ('TEAM', 'DEPARTMENT', 'PRIVATE')),
  project_id UUID REFERENCES public.projects(id) ON DELETE SET NULL,
  sender_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_kudos_created ON public.kudos(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_kudos_sender ON public.kudos(sender_id) WHERE sender_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_kudos_project ON public.kudos(project_id) WHERE project_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.kudos_recipients (
  kudos_id UUID NOT NULL REFERENCES public.kudos(id) ON DELETE CASCADE,
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- The recipient does not want it in the feed of others.
  is_hidden BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (kudos_id, profile_id)
);
CREATE INDEX IF NOT EXISTS idx_kudos_recipients_profile ON public.kudos_recipients(profile_id);

-- Everything the person may see, asked once per question instead of once per row.
CREATE OR REPLACE FUNCTION private.my_kudos()
RETURNS SETOF UUID
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  me UUID := public.current_profile_id();
BEGIN
  RETURN QUERY SELECT k.id FROM public.kudos k
  WHERE k.sender_id = me
    OR k.id IN (SELECT r.kudos_id FROM public.kudos_recipients r WHERE r.profile_id = me)
    -- Others see it as long as one recipient still shows it.
    OR (k.visibility = 'TEAM' AND k.id IN (SELECT r.kudos_id FROM public.kudos_recipients r WHERE NOT r.is_hidden))
    OR (k.visibility = 'DEPARTMENT' AND k.id IN (
      SELECT r.kudos_id FROM public.kudos_recipients r JOIN public.department_members theirs ON theirs.user_id = r.profile_id
      JOIN public.department_members mine ON mine.department_id = theirs.department_id WHERE mine.user_id = me AND NOT r.is_hidden));
END;
$$;
CREATE OR REPLACE FUNCTION private.kudos_i_sent()
RETURNS SETOF UUID
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$ BEGIN RETURN QUERY SELECT id FROM public.kudos WHERE sender_id = public.current_profile_id(); END; $$;
REVOKE ALL ON FUNCTION private.my_kudos(), private.kudos_i_sent() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.my_kudos(), private.kudos_i_sent() TO authenticated;

SELECT private.open_for_reading('kudos', 'id IN (SELECT private.my_kudos())');
SELECT private.open_for_reading('kudos_recipients', 'profile_id = (SELECT public.current_profile_id()) OR kudos_id IN (SELECT private.kudos_i_sent()) OR (NOT is_hidden AND kudos_id IN (SELECT private.my_kudos()))');

-- -----------------------------------------------------------------------------
-- Suggestions
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.suggestions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 5 AND 3000),
  audience TEXT NOT NULL DEFAULT 'ALL' CHECK (audience IN ('ALL', 'LEADERS')),
  is_anonymous BOOLEAN NOT NULL DEFAULT false,
  author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  -- Only the month, so an anonymous suggestion cannot be matched with who was online.
  month DATE NOT NULL CHECK (extract(day FROM month) = 1),
  -- An anonymous suggestion appears some hours after it was written.
  visible_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  status TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW', 'DISCUSSING', 'PLANNED', 'DONE', 'DECLINED')),
  reply TEXT NOT NULL DEFAULT '' CHECK (length(reply) <= 2000),
  reply_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  CHECK (NOT (is_anonymous AND author_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_suggestions_month ON public.suggestions(month DESC);
SELECT private.open_for_reading('suggestions', $$visible_from <= now() AND (audience = 'ALL' OR author_id = (SELECT public.current_profile_id()) OR (SELECT public.is_admin_or_founder()) OR (SELECT public.is_founding_advisor()))$$);

CREATE TABLE IF NOT EXISTS public.suggestion_votes (
  suggestion_id UUID NOT NULL REFERENCES public.suggestions(id) ON DELETE CASCADE,
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  PRIMARY KEY (suggestion_id, profile_id)
);
SELECT private.open_for_reading('suggestion_votes', 'suggestion_id IN (SELECT s.id FROM public.suggestions s)', false);
CREATE TABLE IF NOT EXISTS public.suggestion_comments (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  suggestion_id UUID NOT NULL REFERENCES public.suggestions(id) ON DELETE CASCADE,
  author_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_suggestion_comments_suggestion ON public.suggestion_comments(suggestion_id, id);
SELECT private.open_for_reading('suggestion_comments', 'suggestion_id IN (SELECT s.id FROM public.suggestions s)');

-- -----------------------------------------------------------------------------
-- Surveys
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.surveys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 3 AND 200),
  introduction TEXT NOT NULL DEFAULT '' CHECK (length(introduction) <= 2000),
  kind TEXT NOT NULL DEFAULT 'PULSE' CHECK (kind IN ('PULSE', 'RETROSPECTIVE', 'FEEDBACK')),
  is_anonymous BOOLEAN NOT NULL,
  min_answers SMALLINT NOT NULL CHECK (min_answers BETWEEN 1 AND 100),
  department_id UUID REFERENCES public.departments(id) ON DELETE CASCADE,
  project_id UUID REFERENCES public.projects(id) ON DELETE CASCADE,
  -- Whether everybody who was asked sees the results in the end.
  shares_results BOOLEAN NOT NULL DEFAULT true,
  closes_on DATE NOT NULL,
  closed_at TIMESTAMPTZ,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (NOT is_anonymous OR min_answers >= 4),
  CHECK (department_id IS NULL OR project_id IS NULL)
);
CREATE INDEX IF NOT EXISTS idx_surveys_open ON public.surveys(closes_on) WHERE closed_at IS NULL;
CREATE TABLE IF NOT EXISTS public.survey_questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  survey_id UUID NOT NULL REFERENCES public.surveys(id) ON DELETE CASCADE,
  position SMALLINT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('SCALE', 'CHOICE', 'TEXT')),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 3 AND 500),
  options TEXT[] NOT NULL DEFAULT '{}',
  UNIQUE (survey_id, position)
);
-- The answers of one person are not connected with each other. In an anonymous survey profile_id stays empty, and the
-- server writes all rows again in a new order with every answer, so their place in the table says nothing either.
CREATE TABLE IF NOT EXISTS public.survey_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id UUID NOT NULL REFERENCES public.survey_questions(id) ON DELETE CASCADE,
  value TEXT NOT NULL CHECK (length(value) BETWEEN 1 AND 3000),
  profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_survey_answers_question ON public.survey_answers(question_id);
-- Who answered, so nobody answers twice. Without a time.
CREATE TABLE IF NOT EXISTS public.survey_participation (
  survey_id UUID NOT NULL REFERENCES public.surveys(id) ON DELETE CASCADE,
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  PRIMARY KEY (survey_id, profile_id)
);

CREATE OR REPLACE FUNCTION public.refuse_named_anonymous_answer()
RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.profile_id IS NOT NULL AND (SELECT s.is_anonymous FROM public.surveys s JOIN public.survey_questions q ON q.survey_id = s.id WHERE q.id = NEW.question_id) THEN
    RAISE EXCEPTION 'An answer to an anonymous survey cannot name a person.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_refuse_named_anonymous_answer ON public.survey_answers;
CREATE TRIGGER trg_refuse_named_anonymous_answer BEFORE INSERT OR UPDATE ON public.survey_answers FOR EACH ROW EXECUTE FUNCTION public.refuse_named_anonymous_answer();
-- A survey cannot become a named one after people trusted it.
CREATE OR REPLACE FUNCTION public.keep_survey_promises()
RETURNS TRIGGER
LANGUAGE plpgsql SET search_path = public, pg_temp
AS $$
BEGIN
  IF (NEW.is_anonymous, NEW.min_answers, NEW.shares_results, NEW.department_id, NEW.project_id) IS DISTINCT FROM (OLD.is_anonymous, OLD.min_answers, OLD.shares_results, OLD.department_id, OLD.project_id) THEN
    RAISE EXCEPTION 'What a survey promised cannot change.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_keep_survey_promises ON public.surveys;
CREATE TRIGGER trg_keep_survey_promises BEFORE UPDATE ON public.surveys FOR EACH ROW EXECUTE FUNCTION public.keep_survey_promises();

CREATE OR REPLACE FUNCTION private.is_asked(p_department_id UUID, p_project_id UUID)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT CASE WHEN p_department_id IS NOT NULL THEN EXISTS (SELECT 1 FROM public.department_members WHERE department_id = p_department_id AND user_id = public.current_profile_id())
    WHEN p_project_id IS NOT NULL THEN EXISTS (SELECT 1 FROM public.project_members WHERE project_id = p_project_id AND user_id = public.current_profile_id())
      OR EXISTS (SELECT 1 FROM public.projects WHERE id = p_project_id AND owner_id = public.current_profile_id())
    ELSE true END;
$$;
REVOKE ALL ON FUNCTION private.is_asked(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_asked(UUID, UUID) TO authenticated;
SELECT private.open_for_reading('surveys', 'created_by = (SELECT public.current_profile_id()) OR (SELECT public.is_admin_or_founder()) OR private.is_asked(department_id, project_id)');
SELECT private.open_for_reading('survey_questions', 'survey_id IN (SELECT s.id FROM public.surveys s)', false);
-- Answers leave the database only as results, through the server and its threshold.
SELECT private.open_for_reading('survey_answers', 'false', false);
SELECT private.open_for_reading('survey_participation', 'profile_id = (SELECT public.current_profile_id())', false);
