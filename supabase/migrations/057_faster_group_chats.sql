-- Found while testing with 100 people who also read their groups: two seconds for the messages of one group.
SET LOCAL lock_timeout = '10s';

-- 1. Who may read a group stays exactly as it was. The rules asked is_chat_group_member() twice for every message. Now the
--    groups of the person are looked up once for the whole question.
CREATE OR REPLACE FUNCTION private.my_chat_group_ids()
RETURNS SETOF UUID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN QUERY SELECT m.group_id FROM public.chat_group_members m WHERE m.user_id = public.current_profile_id();
END;
$$;
REVOKE ALL ON FUNCTION private.my_chat_group_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.my_chat_group_ids() TO authenticated;

ALTER POLICY chat_groups_select_member ON public.chat_groups USING (id IN (SELECT private.my_chat_group_ids()));
ALTER POLICY chat_group_members_select_member ON public.chat_group_members USING (group_id IN (SELECT private.my_chat_group_ids()));
ALTER POLICY messages_group_select ON public.messages USING (group_id IS NOT NULL AND group_id IN (SELECT private.my_chat_group_ids()));
ALTER POLICY messages_group_members_only ON public.messages
  USING (group_id IS NULL OR group_id IN (SELECT private.my_chat_group_ids()))
  WITH CHECK (group_id IS NULL OR group_id IN (SELECT private.my_chat_group_ids()));

-- 2. Only the live database has this one, an exact copy of idx_profiles_email_lower that no question ever used.
DROP INDEX IF EXISTS public.idx_profiles_lower_email;
