-- The push address of a browser belongs to the person who used it last. When a session ended without signing out, the
-- address stayed with that person, and the next one on the same computer was shown the previews of their messages.
-- Changes no existing row.
SET LOCAL lock_timeout = '10s';

-- Row level security keeps people away from the rows of others, so this runs with the rights of the owner.
CREATE OR REPLACE FUNCTION public.take_over_push_address()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  DELETE FROM public.push_subscriptions WHERE endpoint = NEW.endpoint AND id <> NEW.id;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.take_over_push_address() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_take_over_push_address ON public.push_subscriptions;
CREATE TRIGGER trg_take_over_push_address AFTER INSERT OR UPDATE OF endpoint ON public.push_subscriptions
FOR EACH ROW WHEN (NEW.endpoint <> '') EXECUTE FUNCTION public.take_over_push_address();
