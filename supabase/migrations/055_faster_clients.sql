-- Found while testing with 100 people.
SET LOCAL lock_timeout = '10s';

-- "Is this an Admin?" was asked again for every client. Once is enough, and the row rules ask this function for every table.
CREATE OR REPLACE FUNCTION private.my_clients()
RETURNS SETOF UUID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  v_me UUID := public.current_profile_id();
BEGIN
  IF v_me IS NULL THEN RETURN; END IF;
  IF public.is_admin_or_founder() THEN RETURN QUERY SELECT c.id FROM public.clients c; RETURN; END IF;
  RETURN QUERY SELECT c.id FROM public.clients c WHERE c.owner_id = v_me
    UNION SELECT m.client_id FROM public.client_team m WHERE m.profile_id = v_me;
END;
$$;
REVOKE ALL ON FUNCTION private.my_clients() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.my_clients() TO authenticated;
