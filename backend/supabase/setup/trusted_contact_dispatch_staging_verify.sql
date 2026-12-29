-- Phase 32: read-only staging verification for trusted-contact dispatch.
-- Run only after the Phase 28-30 migrations and Phase 30 cron setup have been applied.
-- This query intentionally returns no secret values, delivery rows, phone numbers or message content.

select extname, n.nspname as extension_schema
from pg_extension e
join pg_namespace n on n.oid = e.extnamespace
where extname in ('pg_cron', 'pg_net', 'pgcrypto')
order by extname;

select jobname, schedule, active
from cron.job
where jobname = 'zenca-trusted-contact-dispatch-worker';

select name
from vault.secrets
where name in (
  'zenca_trusted_contact_worker_url',
  'zenca_trusted_contact_worker_secret',
  'zenca_trusted_contact_worker_apikey'
)
order by name;

select status, count(*) as delivery_count
from public.trusted_contact_alert_deliveries
group by status
order by status;

select completed_at, claimed, accepted, retried, failed, cancelled,
       update_failures, error_code
from public.trusted_contact_dispatch_worker_runs
order by completed_at desc
limit 10;

select start_time, end_time, status
from cron.job_run_details
where jobid in (
  select jobid from cron.job
  where jobname = 'zenca-trusted-contact-dispatch-worker'
)
order by start_time desc
limit 10;
