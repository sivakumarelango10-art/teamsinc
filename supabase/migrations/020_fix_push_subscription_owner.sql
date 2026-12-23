-- The app and the send-push function identify people by profiles.id, but this foreign key pointed at
-- auth.users, so every attempt to save a device for push notifications was rejected.
-- No existing data is affected: no row could be saved with a profile id before this change.
ALTER TABLE public.push_subscriptions
  DROP CONSTRAINT IF EXISTS push_subscriptions_user_id_fkey;
ALTER TABLE public.push_subscriptions
  ADD CONSTRAINT push_subscriptions_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
