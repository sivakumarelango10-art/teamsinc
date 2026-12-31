-- People can report a message, a profile or an answer of the Copilot. The Founder and Admins decide about it.
SET LOCAL lock_timeout = '10s';

-- A report holds a copy of the one thing it is about, so that nobody needs access to the chat, and so that it can still be
-- judged when the message is deleted. Decided reports are removed after 90 days (contentReportService.js).
CREATE TABLE IF NOT EXISTS public.content_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind TEXT NOT NULL CHECK (kind IN ('MESSAGE', 'DIRECT_MESSAGE', 'PROFILE', 'AI_ANSWER')),
  -- The message or profile. No foreign key, because the report outlives it. Copilot answers are not stored and have none.
  subject_id UUID,
  reason TEXT NOT NULL CHECK (reason IN ('HARASSMENT', 'HATE', 'SEXUAL', 'UNLAWFUL', 'PRIVATE', 'WRONG', 'OTHER')),
  note TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
  content TEXT NOT NULL DEFAULT '',
  file_name TEXT,
  place TEXT NOT NULL DEFAULT '',
  reporter_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reported_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACTED', 'DISMISSED')),
  answer TEXT NOT NULL DEFAULT '' CHECK (char_length(answer) <= 1000),
  decided_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((kind = 'AI_ANSWER') = (subject_id IS NULL)),
  CHECK ((status = 'OPEN') = (decided_at IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_content_reports_status ON public.content_reports(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_content_reports_reporter ON public.content_reports(reporter_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_content_reports_reported ON public.content_reports(reported_id);
CREATE INDEX IF NOT EXISTS idx_content_reports_decided_by ON public.content_reports(decided_by);
CREATE UNIQUE INDEX IF NOT EXISTS uq_content_reports_open ON public.content_reports(reporter_id, subject_id) WHERE status = 'OPEN' AND subject_id IS NOT NULL;

-- The person who sent it, the Founder and Admins. Never the one it is about, whatever their role is.
SELECT private.open_for_reading('content_reports', 'reporter_id = (SELECT public.current_profile_id())
  OR ((SELECT public.is_admin_or_founder()) AND reported_id IS DISTINCT FROM (SELECT public.current_profile_id()))');
