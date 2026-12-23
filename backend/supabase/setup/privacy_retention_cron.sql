-- Optional production setup: enable pg_cron in Supabase Extensions first,
-- then run this script once in the target project. The job executes daily at 03:17 UTC.
create extension if not exists pg_cron;

select cron.unschedule(jobid)
from cron.job
where jobname = 'zenca-privacy-retention';

select cron.schedule(
  'zenca-privacy-retention',
  '17 3 * * *',
  $$select public.purge_expired_data();$$
);
