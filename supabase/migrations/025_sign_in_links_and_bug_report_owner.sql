-- Sign-in links and ownership of bug reports. Requires 021.

-- Someone who was removed and is added again already has a sign-in account, so the registration
-- trigger on auth.users never runs for them and their new profile would stay unusable. Link it when
-- the profile is created. Only a confirmed email proves that the account belongs to that person, and
-- a signed-in user can never choose the account themselves.
CREATE OR REPLACE FUNCTION public.link_existing_sign_in()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  account RECORD;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    NEW.auth_user_id := NULL;
  END IF;
  IF NEW.auth_user_id IS NOT NULL THEN
    RETURN NEW;
  END IF;

  SELECT u.id, COALESCE(u.raw_user_meta_data->>'avatar_url', u.raw_user_meta_data->>'picture') AS picture
  INTO account
  FROM auth.users u
  WHERE lower(u.email) = lower(NEW.email)
    AND u.email_confirmed_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.auth_user_id = u.id)
  LIMIT 1;
  IF FOUND THEN
    NEW.auth_user_id := account.id;
    NEW.avatar_url := COALESCE(NEW.avatar_url, account.picture);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.link_existing_sign_in() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_link_existing_sign_in ON public.profiles;
CREATE TRIGGER trg_link_existing_sign_in BEFORE INSERT ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.link_existing_sign_in();

-- Nothing calls this any more, and it told strangers which email addresses have an account.
REVOKE ALL ON FUNCTION public.check_email_registered(TEXT) FROM PUBLIC, anon, authenticated;

-- People report bugs in their own name only.
DROP POLICY IF EXISTS "Bug reports insert policy" ON public.bug_reports;
CREATE POLICY "Bug reports insert policy" ON public.bug_reports FOR INSERT TO authenticated
  WITH CHECK (reported_by = (SELECT public.current_profile_id()));
