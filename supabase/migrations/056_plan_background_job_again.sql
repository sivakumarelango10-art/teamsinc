-- Run this file in a transaction of its own, never together with other migrations.
--
-- pg_cron keeps its list of jobs in memory. After a very large transaction, Postgres sends the scheduler one general
-- "everything changed" signal instead of single ones, and pg_cron does not read its list again. A job planned in such a
-- transaction (038 to 047 were applied as one) is listed in cron.job and never runs. A small transaction is noticed.
SET LOCAL lock_timeout = '10s';

DO $$
BEGIN
  IF to_regnamespace('cron') IS NOT NULL THEN
    PERFORM cron.schedule('teamsinc-background-work', '*/5 * * * *', 'SELECT private.wake_background_runner()');
  END IF;
END $$;
