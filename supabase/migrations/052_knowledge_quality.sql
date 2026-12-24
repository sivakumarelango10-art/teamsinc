-- Knowledge base: a saved summary for each article, and what people search for.
SET LOCAL lock_timeout = '10s';

-- The summary belongs to one version. An empty text for the current version means that somebody removed it on purpose.
ALTER TABLE public.kb_articles
  ADD COLUMN IF NOT EXISTS summary TEXT CHECK (length(summary) <= 4000),
  ADD COLUMN IF NOT EXISTS summary_version INTEGER;

-- Searches are counted per day and words. Who searched is not stored.
CREATE TABLE IF NOT EXISTS public.kb_searches (
  day DATE NOT NULL,
  words TEXT NOT NULL CHECK (length(words) BETWEEN 3 AND 100),
  times INTEGER NOT NULL DEFAULT 1,
  without_result INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, words)
);
SELECT private.open_for_reading('kb_searches', '(SELECT public.is_admin_or_founder())', false);
