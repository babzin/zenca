-- Phase 30: scheduled draining for the trusted-contact SMS/WhatsApp outbox.
-- Run once in Supabase SQL Editor after enabling pg_cron, pg_net and Vault.
-- Set the same TRUSTED_CONTACT_WORKER_SECRET in Edge Function secrets.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
select vault.create_secret('https://<PROJECT_REF>.supabase.co/functions/v1/process-trusted-contact-dispatch','zenca_trusted_contact_worker_url');
select vault.create_secret('<TRUSTED_CONTACT_WORKER_SECRET>','zenca_trusted_contact_worker_secret');
select vault.create_secret('<SUPABASE_ANON_OR_PUBLISHABLE_KEY>','zenca_trusted_contact_worker_apikey');
select cron.unschedule(jobid) from cron.job where jobname = 'zenca-trusted-contact-dispatch-worker';
select cron.schedule(
  'zenca-trusted-contact-dispatch-worker','* * * * *',
  $$
  with worker_request as (
    select
      (select decrypted_secret from vault.decrypted_secrets where name='zenca_trusted_contact_worker_url' limit 1) as worker_url,
      (select decrypted_secret from vault.decrypted_secrets where name='zenca_trusted_contact_worker_secret' limit 1) as worker_secret,
      (select decrypted_secret from vault.decrypted_secrets where name='zenca_trusted_contact_worker_apikey' limit 1) as anon_key,
      '{"limit":50}'::jsonb as request_body,
      floor(extract(epoch from clock_timestamp()))::bigint::text as request_timestamp
  )
  select net.http_post(
    url := worker_url,
    headers := jsonb_build_object(
      'Content-Type','application/json','apikey',anon_key,
      'x-notification-worker-timestamp',request_timestamp,
      'x-notification-worker-signature',encode(extensions.hmac(
        convert_to(request_timestamp || '.' || request_body::text,'UTF8'),
        convert_to(worker_secret,'UTF8'),'sha256'),'hex')
    ),
    body := request_body, timeout_milliseconds := 20000
  )
  from worker_request
  where worker_url is not null and worker_secret is not null and anon_key is not null;
  $$
);
-- Verify: select jobname,schedule,active from cron.job
-- where jobname='zenca-trusted-contact-dispatch-worker';
