-- Expenses and what is paid back. The decision stays a request (038), receipts are files of the workspace.
-- The rules are what the administrators write down: categories without a limit and without a receipt until somebody sets them.
SET LOCAL lock_timeout = '10s';

ALTER TABLE public.request_categories DROP CONSTRAINT IF EXISTS request_categories_kind_check;
ALTER TABLE public.request_categories ADD CONSTRAINT request_categories_kind_check
  CHECK (kind IN ('GENERAL', 'PROJECT_ACCESS', 'DEPARTMENT_TRANSFER', 'LEAVE', 'TIMESHEET', 'DOCUMENT', 'WORKFLOW', 'ONBOARDING', 'OFFBOARDING', 'EXPENSE'));
INSERT INTO public.request_categories (key, name, description, kind, stages, due_days) VALUES
  ('expense', 'Expense', 'Money that somebody spent for the work', 'EXPENSE', '[{"approver": "MANAGER"}]', 5)
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.expense_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 500),
  needs_receipt BOOLEAN NOT NULL DEFAULT false,
  max_amount NUMERIC(12, 2) CHECK (max_amount > 0),
  currency TEXT CHECK (currency ~ '^[A-Z]{3}$'),
  -- What happens above the limit: nobody can send it, or the Founder decides as well.
  above_limit TEXT NOT NULL DEFAULT 'FOUNDER' CHECK (above_limit IN ('REFUSE', 'FOUNDER')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((max_amount IS NULL) = (currency IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_expense_categories_name ON public.expense_categories (lower(name));
INSERT INTO public.expense_categories (name) VALUES ('Travel'), ('Software and services'), ('Equipment'), ('Events'), ('Other')
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS public.expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  number BIGINT GENERATED ALWAYS AS IDENTITY UNIQUE,
  -- The record of the money stays when an account goes.
  profile_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  category_id UUID NOT NULL REFERENCES public.expense_categories(id),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 160),
  purpose TEXT NOT NULL DEFAULT '' CHECK (length(purpose) <= 1000),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 4000),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  spent_on DATE NOT NULL,
  -- Only what somebody paid with their own money is paid back.
  paid_by TEXT NOT NULL DEFAULT 'PERSON' CHECK (paid_by IN ('PERSON', 'COMPANY')),
  project_id UUID REFERENCES public.projects(id) ON DELETE SET NULL,
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'SUBMITTED', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'REIMBURSEMENT_PENDING', 'REIMBURSED', 'CANCELLED')),
  request_id UUID REFERENCES public.requests(id) ON DELETE SET NULL,
  submitted_at TIMESTAMPTZ,
  decided_at TIMESTAMPTZ,
  reimbursed_on DATE,
  reimbursed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reimbursement_note TEXT NOT NULL DEFAULT '' CHECK (length(reimbursement_note) <= 200),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (status = 'DRAFT' OR submitted_at IS NOT NULL),
  CHECK ((status = 'REIMBURSED') = (reimbursed_on IS NOT NULL)),
  CHECK (paid_by = 'PERSON' OR status NOT IN ('REIMBURSEMENT_PENDING', 'REIMBURSED'))
);
CREATE INDEX IF NOT EXISTS idx_expenses_person ON public.expenses(profile_id, spent_on DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_day ON public.expenses(spent_on DESC) WHERE status <> 'DRAFT';
CREATE INDEX IF NOT EXISTS idx_expenses_waiting ON public.expenses(decided_at) WHERE status = 'REIMBURSEMENT_PENDING';
CREATE INDEX IF NOT EXISTS idx_expenses_category ON public.expenses(category_id);
CREATE INDEX IF NOT EXISTS idx_expenses_project ON public.expenses(project_id) WHERE project_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_expenses_department ON public.expenses(department_id) WHERE department_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_expenses_request ON public.expenses(request_id) WHERE request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_expenses_reimbursed_by ON public.expenses(reimbursed_by) WHERE reimbursed_by IS NOT NULL;

-- One budget for each currency, because amounts in different currencies cannot be added.
CREATE TABLE IF NOT EXISTS public.project_budgets (
  project_id UUID NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  currency TEXT NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, currency)
);
CREATE INDEX IF NOT EXISTS idx_project_budgets_updated_by ON public.project_budgets(updated_by) WHERE updated_by IS NOT NULL;

-- -----------------------------------------------------------------------------
-- Who may read what. A draft is only for the person who writes it.
-- -----------------------------------------------------------------------------
SELECT private.open_for_reading('expense_categories', 'true', false);
SELECT private.open_for_reading('expenses', 'profile_id = (SELECT public.current_profile_id()) OR (status <> ''DRAFT'' AND ((SELECT public.is_admin_or_founder())
  OR department_id IN (SELECT d.id FROM public.departments d WHERE d.manager_id = (SELECT public.current_profile_id()))
  OR project_id IN (SELECT x.id FROM public.projects x WHERE x.owner_id = (SELECT public.current_profile_id()))
  OR request_id IN (SELECT private.requests_i_decide())))');
SELECT private.open_for_reading('project_budgets', '(SELECT public.is_admin_or_founder()) OR project_id IN (SELECT x.id FROM public.projects x WHERE x.owner_id = (SELECT public.current_profile_id()))', false);

-- -----------------------------------------------------------------------------
-- Receipts
-- -----------------------------------------------------------------------------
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
  ELSIF p_type = 'certificate' THEN RETURN EXISTS (SELECT 1 FROM public.certificates WHERE id = p_id);
  ELSIF p_type = 'expense' THEN RETURN EXISTS (SELECT 1 FROM public.expenses WHERE id = p_id);
  ELSIF p_type = 'journey_item' THEN RETURN EXISTS (
    SELECT 1 FROM public.journey_items i JOIN public.journeys j ON j.id = i.journey_id
    WHERE i.id = p_id AND (public.is_admin_or_founder() OR j.profile_id = public.current_profile_id()));
  END IF;
  RETURN false;
END;
$$;
DROP TRIGGER IF EXISTS trg_delete_expense_files ON public.expenses;
CREATE TRIGGER trg_delete_expense_files AFTER DELETE ON public.expenses FOR EACH ROW EXECUTE FUNCTION public.delete_files_of_record('expense');

-- -----------------------------------------------------------------------------
-- Automations (045) hear about the steps of an expense
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tell_automations_about_expense()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status = 'SUBMITTED' THEN PERFORM private.tell_automations('EXPENSE_SUBMITTED', NEW.id);
  -- Approved is approved, whether or not money is still to be paid back. "Not paid yet after all" is no new approval.
  ELSIF NEW.status IN ('APPROVED', 'REIMBURSEMENT_PENDING') AND OLD.status IN ('SUBMITTED', 'IN_REVIEW') THEN PERFORM private.tell_automations('EXPENSE_APPROVED', NEW.id);
  ELSIF NEW.status = 'REJECTED' THEN PERFORM private.tell_automations('EXPENSE_REJECTED', NEW.id);
  ELSIF NEW.status = 'REIMBURSED' THEN PERFORM private.tell_automations('EXPENSE_REIMBURSED', NEW.id);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.tell_automations_about_expense() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_tell_automations ON public.expenses;
CREATE TRIGGER trg_tell_automations AFTER UPDATE OF status ON public.expenses FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status) EXECUTE FUNCTION public.tell_automations_about_expense();
