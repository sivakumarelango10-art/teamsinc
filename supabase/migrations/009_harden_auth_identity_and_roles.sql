-- Harden Supabase identity linkage and role helpers.
-- auth_user_id is an immutable binding between a Supabase Auth user and a TeamSync profile.

CREATE OR REPLACE FUNCTION public.current_profile_id()
RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT id FROM public.profiles WHERE auth_user_id = auth.uid() AND is_active = true LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE auth_user_id = auth.uid() AND is_active = true LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_founder()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE auth_user_id = auth.uid() AND is_active = true AND role = 'FOUNDER');
$$;

CREATE OR REPLACE FUNCTION public.is_admin_or_founder()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE auth_user_id = auth.uid() AND is_active = true AND role IN ('FOUNDER', 'ADMIN'));
$$;

CREATE OR REPLACE FUNCTION public.is_founding_advisor()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE auth_user_id = auth.uid() AND is_active = true AND role = 'FOUNDING_ADVISOR');
$$;

CREATE OR REPLACE FUNCTION public.is_leadership()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.profiles WHERE auth_user_id = auth.uid() AND is_active = true AND role IN ('FOUNDER', 'ADMIN', 'FOUNDING_ADVISOR'));
$$;

REVOKE ALL ON FUNCTION public.current_profile_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_founder() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_admin_or_founder() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_founding_advisor() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_leadership() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_profile_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_founder() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin_or_founder() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_founding_advisor() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_leadership() TO authenticated;

-- Prevent profile takeover by changing auth_user_id from a user-editable profile update.
CREATE OR REPLACE FUNCTION public.protect_profile_immutable_fields()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'Profile ID is immutable.';
  END IF;
  IF NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id
     AND current_setting('app.allow_auth_user_link', true) IS DISTINCT FROM 'true' THEN
    RAISE EXCEPTION 'The Supabase Auth identity linked to this profile is immutable.';
  END IF;
  IF NOT public.is_admin_or_founder() THEN
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Access denied: you cannot modify your assigned role.';
    END IF;
    IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION 'Access denied: you cannot modify your account status.';
    END IF;
    IF NEW.email IS DISTINCT FROM OLD.email THEN
      RAISE EXCEPTION 'Access denied: email addresses cannot be modified.';
    END IF;
  END IF;
  IF lower(OLD.email) = 'sivakumarelango10@gmail.com' THEN
    IF NEW.role IS DISTINCT FROM 'FOUNDER' THEN
      RAISE EXCEPTION 'The primary Founder role cannot be modified.';
    END IF;
    IF NEW.is_active = false THEN
      RAISE EXCEPTION 'The primary Founder account cannot be deactivated.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- Only the registration trigger may establish the profile-to-auth identity link.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  reg_profile public.profiles%ROWTYPE;
  google_avatar TEXT;
BEGIN
  google_avatar := COALESCE(NEW.raw_user_meta_data->>'avatar_url', NEW.raw_user_meta_data->>'picture');
  SELECT * INTO reg_profile FROM public.profiles WHERE lower(email) = lower(NEW.email) FOR UPDATE;
  IF reg_profile.id IS NULL THEN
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

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Keep profile edits scoped to the linked Auth user or active workspace leadership.
DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile" ON public.profiles FOR UPDATE TO authenticated
  USING (auth_user_id = auth.uid() OR public.is_admin_or_founder())
  WITH CHECK (auth_user_id = auth.uid() OR public.is_admin_or_founder());

COMMENT ON COLUMN public.profiles.auth_user_id IS 'Immutable link to the owning Supabase Auth identity; only the auth.users registration trigger may set it.';