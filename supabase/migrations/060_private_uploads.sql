-- Files in uploads/ (screenshots of bug reports, and chat files from before chats had their own folder) are visible to
-- the person who uploaded them and to those who may read the record they belong to. Until now everybody in the workspace
-- could open a screenshot, although only the reporter, the assignee and the leadership may read the report.
-- Requires 024. Changes no file and no record.
SET LOCAL lock_timeout = '10s';

-- Runs with the rights of the person who asks, so the policies of each table decide who may read the record. A record can
-- name any address: it counts only when it belongs to the person who uploaded the file.
CREATE OR REPLACE FUNCTION private.can_open_upload(p_name TEXT, p_owner TEXT)
RETURNS BOOLEAN
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp
AS $$
  SELECT public.current_profile_id() IS NOT NULL AND (
    p_owner = (SELECT auth.uid())::text
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.auth_user_id::text = p_owner AND (
        EXISTS (SELECT 1 FROM public.bug_reports b WHERE b.reported_by = p.id AND private.storage_path(b.screenshot_url, 'chat-attachments') = p_name)
        OR EXISTS (SELECT 1 FROM public.messages m WHERE m.sender_id = p.id AND private.storage_path(m.file_url, 'chat-attachments') = p_name)
        OR EXISTS (SELECT 1 FROM public.direct_messages d WHERE d.sender_id = p.id AND private.storage_path(d.file_url, 'chat-attachments') = p_name))));
$$;
REVOKE ALL ON FUNCTION private.can_open_upload(TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.can_open_upload(TEXT, TEXT) TO authenticated;
-- Only cuts the path out of an address.
GRANT EXECUTE ON FUNCTION private.storage_path(TEXT, TEXT) TO authenticated;

ALTER POLICY "Private chat files follow chat membership" ON storage.objects
  USING (bucket_id <> 'chat-attachments' OR private.may_clean_up_file(bucket_id, name)
    OR CASE split_part(name, '/', 1) WHEN 'uploads' THEN private.can_open_upload(name, owner_id) ELSE private.can_access_chat_file(name) END);
