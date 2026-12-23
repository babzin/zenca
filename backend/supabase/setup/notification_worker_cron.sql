-- One-time Supabase hosted setup for the durable notification worker.
-- Enable pg_cron, pg_net and Supabase Vault first. pgcrypto must also be enabled.
-- Run this script in the Supabase SQL Editor. Never commit actual secret values.
--
-- Configure the same NOTIFICATION_WORKER_SECRET as a Supabase Edge Function
-- secret (minimum 32 random characters). The HMAC signature, not the secret,
-- is placed in pg_net's queued request headers.

select vault.create_secret(
  'https://<PROJECT_REF>.supabase.co/functions/v1/process-notification-queue',
  'zenca_notification_worker_url'
);

select vault.create_secret(
  '<NOTIFICATION_WORKER_SECRET>',
  'zenca_notification_worker_secret'
);

select vault.create_secret(
  '<SUPABASE_ANON_OR_PUBLISHABLE_KEY>',
  'zenca_notification_worker_apikey'
);

-- Remove a previous schedule if this setup is being repeated.
select cron.unschedule(jobid)
from cron.job
where jobname = 'zenca-notification-worker';

-- Process queued/retryable notifications every minute. pg_net stores only the
-- timestamped HMAC signature in request headers, not the worker secret itself.
select cron.schedule(
  'zenca-notification-worker',
  '* * * * *',
  $$
  with worker_request as (
    select
      (select decrypted_secret from vault.decrypted_secrets
       where name = 'zenca_notification_worker_url' limit 1) as worker_url,
      (select decrypted_secret from vault.decrypted_secrets
       where name = 'zenca_notification_worker_secret' limit 1) as worker_secret,
      (select decrypted_secret from vault.decrypted_secrets
       where name = 'zenca_notification_worker_apikey' limit 1) as anon_key,
      '{"limit":50}'::jsonb as request_body,
      floor(extract(epoch from clock_timestamp()))::bigint::text as request_timestamp
  )
  select net.http_post(
    url := worker_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'apikey', anon_key,
      'x-notification-worker-timestamp', request_timestamp,
      'x-notification-worker-signature', encode(
        extensions.hmac(
          convert_to(request_timestamp || '.' || request_body::text, 'UTF8'),
          convert_to(worker_secret, 'UTF8'),
          'sha256'
        ),
        'hex'
      )
    ),
    body := request_body,
    timeout_milliseconds := 10000
  )
  from worker_request;
  $$
);
