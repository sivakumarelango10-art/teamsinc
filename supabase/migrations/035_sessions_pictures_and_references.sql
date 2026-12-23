-- Ends the sessions of people who lose access, keeps visitors from listing pictures, and adds the
-- reference a person sees with an error to the recorded problem. No row is changed or deleted.
SET LOCAL lock_timeout = '10s';

-- 1. Deactivating or removing somebody already stops every read and write. Their session itself went on until
--    they signed out, and would have worked again after a later reactivation.
CREATE OR REPLACE FUNCTION private.end_sessions_without_access()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  DELETE FROM auth.sessions WHERE user_id = OLD.auth_user_id;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION private.end_sessions_without_access() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS end_sessions_on_deactivation ON public.profiles;
CREATE TRIGGER end_sessions_on_deactivation
  AFTER UPDATE OF is_active, auth_user_id ON public.profiles
  FOR EACH ROW WHEN (OLD.auth_user_id IS NOT NULL
    AND ((OLD.is_active AND NOT NEW.is_active) OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id))
  EXECUTE FUNCTION private.end_sessions_without_access();
DROP TRIGGER IF EXISTS end_sessions_on_removal ON public.profiles;
CREATE TRIGGER end_sessions_on_removal
  AFTER DELETE ON public.profiles
  FOR EACH ROW WHEN (OLD.auth_user_id IS NOT NULL)
  EXECUTE FUNCTION private.end_sessions_without_access();

-- 2. Pictures open by their address, which needs no policy in a public bucket. The old policy also let
--    visitors list every file, and the folder names are account ids.
DROP POLICY IF EXISTS "Public can view avatars" ON storage.objects;
DROP POLICY IF EXISTS "Signed-in people can view avatars" ON storage.objects;
CREATE POLICY "Signed-in people can view avatars" ON storage.objects
  FOR SELECT TO authenticated USING (bucket_id = 'avatars' AND (SELECT public.current_profile_id()) IS NOT NULL);

-- 3. Trigger functions are never called directly.
REVOKE ALL ON FUNCTION public.protect_meeting_notification_update() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_meeting_participant_update() FROM PUBLIC, anon, authenticated;

-- 4. The reference shown with an error, so that it can be found in the list of problems and in the log.
ALTER TABLE public.system_issues ADD COLUMN IF NOT EXISTS last_request_id TEXT CHECK (length(last_request_id) <= 80);
