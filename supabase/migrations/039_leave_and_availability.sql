-- Leave, holidays, working schedules and who is available. Decisions run through the Approval Centre (038).
-- No entitlement is assumed: a balance exists only when an Admin entered one, with the reason for it.
SET LOCAL lock_timeout = '10s';

-- The row without a person is the schedule of everybody who has none of their own. 1 is Monday, 7 is Sunday.
CREATE TABLE IF NOT EXISTS public.work_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID REFERENCES public.profiles(id) ON DELETE CASCADE,
  weekdays SMALLINT[] NOT NULL CHECK (weekdays <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::smallint[] AND cardinality(weekdays) BETWEEN 1 AND 7),
  hours_per_day NUMERIC(4, 2) NOT NULL CHECK (hours_per_day > 0 AND hours_per_day <= 24),
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_work_schedules_profile ON public.work_schedules ((COALESCE(profile_id, '00000000-0000-0000-0000-000000000000'::uuid)));
-- A starting value for the calculation. updated_by stays empty until an Admin confirms or changes it, and the pages say so.
INSERT INTO public.work_schedules (profile_id, weekdays, hours_per_day) VALUES (NULL, '{1,2,3,4,5}', 8) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.holidays (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  day DATE NOT NULL UNIQUE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- effect: what the calendar of the others shows, and whether the person can work.
CREATE TABLE IF NOT EXISTS public.leave_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  description TEXT NOT NULL DEFAULT '',
  effect TEXT NOT NULL DEFAULT 'AWAY' CHECK (effect IN ('AWAY', 'REMOTE', 'OUT_OF_OFFICE')),
  needs_document BOOLEAN NOT NULL DEFAULT false,
  allows_half_day BOOLEAN NOT NULL DEFAULT true,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_leave_categories_name ON public.leave_categories (lower(name));
INSERT INTO public.leave_categories (name, effect) VALUES ('Casual leave', 'AWAY'), ('Sick leave', 'AWAY'), ('Personal leave', 'AWAY'), ('Unpaid leave', 'AWAY'), ('Work from home', 'REMOTE'), ('Out of office', 'OUT_OF_OFFICE')
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.leave_entitlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES public.leave_categories(id) ON DELETE CASCADE,
  year SMALLINT NOT NULL CHECK (year BETWEEN 2020 AND 2100),
  days NUMERIC(5, 1) NOT NULL CHECK (days >= 0 AND days <= 366),
  basis TEXT NOT NULL CHECK (length(basis) BETWEEN 3 AND 500),
  set_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (profile_id, category_id, year)
);
CREATE INDEX IF NOT EXISTS idx_leave_entitlements_category ON public.leave_entitlements(category_id);

CREATE TABLE IF NOT EXISTS public.leaves (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES public.leave_categories(id),
  starts_on DATE NOT NULL,
  ends_on DATE NOT NULL,
  part TEXT NOT NULL DEFAULT 'FULL' CHECK (part IN ('FULL', 'MORNING', 'AFTERNOON')),
  days NUMERIC(5, 1) NOT NULL CHECK (days > 0),
  basis JSONB NOT NULL, -- the schedule and holidays that "days" was worked out with
  reason TEXT NOT NULL DEFAULT '' CHECK (length(reason) <= 2000),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'WITHDRAWAL_REQUESTED')),
  request_id UUID REFERENCES public.requests(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ends_on >= starts_on),
  CHECK (part = 'FULL' OR starts_on = ends_on)
);
CREATE INDEX IF NOT EXISTS idx_leaves_profile ON public.leaves(profile_id, starts_on DESC);
CREATE INDEX IF NOT EXISTS idx_leaves_approved ON public.leaves(starts_on, ends_on) WHERE status IN ('APPROVED', 'WITHDRAWAL_REQUESTED');
CREATE INDEX IF NOT EXISTS idx_leaves_category ON public.leaves(category_id);
CREATE INDEX IF NOT EXISTS idx_leaves_request ON public.leaves(request_id) WHERE request_id IS NOT NULL;

SELECT private.open_for_reading('work_schedules', 'profile_id IS NULL OR profile_id = (SELECT public.current_profile_id()) OR (SELECT public.is_leadership()) OR profile_id IN (SELECT private.people_i_manage())', false);
SELECT private.open_for_reading('holidays', 'true');
SELECT private.open_for_reading('leave_categories', 'true', false);
SELECT private.open_for_reading('leave_entitlements', 'profile_id = (SELECT public.current_profile_id()) OR (SELECT public.is_admin_or_founder()) OR profile_id IN (SELECT private.people_i_manage())', false);
-- The kind of leave and the reason can be about health. Colleagues only see that somebody is away, through get_availability().
SELECT private.open_for_reading('leaves', 'profile_id = (SELECT public.current_profile_id()) OR (SELECT public.is_admin_or_founder()) OR profile_id IN (SELECT private.people_i_manage())
  OR request_id IN (SELECT private.requests_i_decide())');

-- Who is away, for everybody in the workspace, without the kind and the reason.
CREATE OR REPLACE FUNCTION public.get_availability(p_from DATE, p_to DATE)
RETURNS TABLE (profile_id UUID, starts_on DATE, ends_on DATE, part TEXT, effect TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT l.profile_id, l.starts_on, l.ends_on, l.part, c.effect
  FROM public.leaves l JOIN public.leave_categories c ON c.id = l.category_id JOIN public.profiles p ON p.id = l.profile_id
  WHERE public.current_profile_id() IS NOT NULL AND p.is_active AND l.status IN ('APPROVED', 'WITHDRAWAL_REQUESTED') AND l.starts_on <= p_to AND l.ends_on >= p_from
  ORDER BY l.starts_on;
$$;
REVOKE ALL ON FUNCTION public.get_availability(DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_availability(DATE, DATE) TO authenticated;
