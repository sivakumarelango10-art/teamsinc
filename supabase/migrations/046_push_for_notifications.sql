-- Sends new notifications of the bell to the devices where a person turned push on. It uses the webhook that already
-- exists for chat messages, with its address and secret, so nothing secret stands in this file. A database without that
-- webhook gets no trigger. send-push versions before this one ignore the table.
SET LOCAL lock_timeout = '10s';

DO $$
DECLARE
  webhook TEXT;
BEGIN
  SELECT pg_get_triggerdef(t.oid) INTO webhook FROM pg_trigger t
  WHERE t.tgrelid = 'public.messages'::regclass AND NOT t.tgisinternal AND pg_get_triggerdef(t.oid) LIKE '%supabase_functions.http_request(%' LIMIT 1;
  IF webhook IS NULL THEN RETURN; END IF;
  DROP TRIGGER IF EXISTS notifications_push ON public.collaboration_notifications;
  EXECUTE regexp_replace(webhook, '^CREATE TRIGGER .*? FOR EACH ROW', 'CREATE TRIGGER notifications_push AFTER INSERT ON public.collaboration_notifications FOR EACH ROW');
END $$;
