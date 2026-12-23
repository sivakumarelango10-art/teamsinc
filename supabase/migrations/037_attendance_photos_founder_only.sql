-- An attendance photo that counts is for the Founder only: not for Admins, and no longer for the
-- person in it. Also removes a photo that was replaced. No row is changed or deleted.
SET LOCAL lock_timeout = '10s';

-- A photo counts from the moment it is recorded until its file is gone.
CREATE OR REPLACE FUNCTION private.is_attendance_photo(p_name TEXT)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM public.meeting_attendance a WHERE a.photo_path = p_name)
    OR EXISTS (SELECT 1 FROM private.storage_cleanup_queue q WHERE q.bucket_id = 'weekly-attendance-photos' AND q.name = p_name);
$$;

-- People still reach a photo that was never used: taking it back through the Storage API needs SELECT.
DROP POLICY IF EXISTS "Weekly attendance owners and Founder read photos" ON storage.objects;
DROP POLICY IF EXISTS "The Founder sees attendance photos" ON storage.objects;
CREATE POLICY "The Founder sees attendance photos" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'weekly-attendance-photos' AND (SELECT public.is_founder()));
DROP POLICY IF EXISTS "People reach their unused attendance photo" ON storage.objects;
CREATE POLICY "People reach their unused attendance photo" ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id = 'weekly-attendance-photos' AND (SELECT public.current_profile_id()) IS NOT NULL
    AND (storage.foldername(name))[1] = (SELECT auth.uid())::text AND NOT private.is_attendance_photo(name));

-- Whoever deletes a record may read its files until they are removed. For attendance photos that is
-- the Founder, also when an Admin deleted the meeting. The Founder's app removes them.
CREATE OR REPLACE FUNCTION private.may_clean_up_file(p_bucket TEXT, p_name TEXT)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM private.storage_cleanup_queue q
    WHERE q.bucket_id = p_bucket AND q.name = p_name
      AND CASE WHEN q.requested_by IS NULL OR q.bucket_id = 'weekly-attendance-photos' THEN public.is_founder()
        ELSE q.requested_by = public.current_profile_id() END
  );
$$;

-- Somebody who was reset and answers again replaces their photo.
DROP TRIGGER IF EXISTS trg_queue_replaced_attendance_photo ON public.meeting_attendance;
CREATE TRIGGER trg_queue_replaced_attendance_photo AFTER UPDATE OF photo_path ON public.meeting_attendance
FOR EACH ROW WHEN (OLD.photo_path IS NOT NULL AND OLD.photo_path IS DISTINCT FROM NEW.photo_path)
EXECUTE FUNCTION public.queue_attendance_photo();
