-- One-time Supabase hosted setup for the durable notification worker.
-- Enable the pg_cron, pg_net and Supabase Vault extensions first.
-- Run this script in the Supabase SQL Editor. Never commit actual secret values.

-- Store the Edge Function URL, service-role JWT and anon key in Vault.
-- Replace the placeholders in the SQL Editor only; do not save real values in Git.
select vault.create_secret(
  'https://<PROJECT_REF>.supabase.co/functions/v1/process-notification-queue',
  'zenca_notification_worker_url'
);

select vault.create_secret(
  '<SUPABASE_SERVICE_ROLE_JWT>',
  'zenca_notification_worker_service_role_jwt'
);

select vault.create_secret(
  '<SUPABASE_ANON_KEY>',
  'zenca_notification_worker_anon_key'
);

-- Remove a previous schedule if this setup is being repeated.
select cron.unschedule(jobid)
from cron.job
where jobname = 'zenca-notification-worker';

-- Process queued/retryable notifications every minute.
select cron.schedule(
  'zenca-notification-worker',
  '* * * * *',
  $$
  select net.http_post(
    url := (
      select decrypted_secret
      from vault.decrypted_secrets
      where name = 'zenca_notification_worker_url'
      limit 1
    ),
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (
        select decrypted_secret
        from vault.decrypted_secrets
        where name = 'zenca_notification_worker_service_role_jwt'
        limit 1
      ),
      'apikey', (
        select decrypted_secret
        from vault.decrypted_secrets
        where name = 'zenca_notification_worker_anon_key'
        limit 1
      ),
      'Content-Type', 'application/json'
    ),
    body := '{"limit":50}'::jsonb,
    timeout_milliseconds := 10000
  );
  $$
);
