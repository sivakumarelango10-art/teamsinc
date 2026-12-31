-- Nobody can request an account with a password for somebody else. Requires 051.
SET LOCAL lock_timeout = '10s';

-- As in 051. New: the first check. The sign-in service accepts passwords for test accounts, so a stranger could ask for an
-- account with the address of a person who is registered but has never signed in. One click on the confirmation e-mail
-- would have let the stranger in. Such an account is saved with a password and an unconfirmed address, before the e-mail
-- is sent. Google accounts have no password, and the owner creates test accounts with a confirmed address.
-- The admin tools of Supabase save an account in the same way as a request. Only the demo uses them: it takes no requests.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  reg_profile public.profiles%ROWTYPE;
  google_avatar TEXT;
BEGIN
  IF COALESCE(NEW.encrypted_password, '') <> '' AND NEW.email_confirmed_at IS NULL AND to_regclass('private.demo') IS NULL THEN
    RAISE EXCEPTION 'Access denied: accounts with a password are created by the Founder.';
  END IF;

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
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
