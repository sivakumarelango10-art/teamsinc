-- Lets the messages webhook fire for group messages again (014 had excluded them).
-- REQUIRES the send-push version that resolves recipients per room. Older versions would push
-- private group messages to the whole workspace.
-- Each webhook is rebuilt from its own definition, so its URL and headers never leave the database.
DO $$
DECLARE
  hook RECORD;
  definition TEXT;
BEGIN
  FOR hook IN
    SELECT t.tgname, pg_get_triggerdef(t.oid) AS def
    FROM pg_trigger t
    JOIN pg_proc p ON p.oid = t.tgfoid
    WHERE t.tgrelid = 'public.messages'::regclass AND NOT t.tgisinternal
      AND p.proname = 'http_request' AND t.tgqual IS NOT NULL
  LOOP
    definition := replace(hook.def, ' WHEN ((new.group_id IS NULL)) EXECUTE ', ' EXECUTE ');
    IF definition = hook.def THEN
      RAISE EXCEPTION 'Webhook trigger % on public.messages has an unexpected condition.', hook.tgname;
    END IF;
    EXECUTE format('DROP TRIGGER %I ON public.messages', hook.tgname);
    EXECUTE definition;
  END LOOP;
END;
$$;
