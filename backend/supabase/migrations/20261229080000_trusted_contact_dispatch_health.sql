-- Phase 30: auditable worker-run metrics and a service-only dispatch health summary.
-- Aggregate counts only; never store contact data or message content.
create table if not exists public.trusted_contact_dispatch_worker_runs (
  id bigint generated always as identity primary key,
  started_at timestamptz not null,
  completed_at timestamptz not null default now(),
  claimed integer not null default 0 check (claimed >= 0),
  accepted integer not null default 0 check (accepted >= 0),
  retried integer not null default 0 check (retried >= 0),
  failed integer not null default 0 check (failed >= 0),
  cancelled integer not null default 0 check (cancelled >= 0),
  update_failures integer not null default 0 check (update_failures >= 0),
  error_code text check (error_code is null or error_code ~ '^[A-Z0-9_]{1,48}$')
);
create index if not exists trusted_contact_dispatch_worker_runs_completed_idx
  on public.trusted_contact_dispatch_worker_runs(completed_at desc);
alter table public.trusted_contact_dispatch_worker_runs enable row level security;
revoke all on public.trusted_contact_dispatch_worker_runs from public, anon, authenticated;
grant all on public.trusted_contact_dispatch_worker_runs to service_role;

create or replace function public.record_trusted_contact_dispatch_worker_run(
  p_started_at timestamptz, p_claimed integer, p_accepted integer,
  p_retried integer, p_failed integer, p_cancelled integer,
  p_update_failures integer, p_error_code text default null
) returns bigint
language plpgsql security definer
set search_path = public, pg_temp set row_security = off
as $$
declare v_id bigint;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_started_at is null or p_claimed is null or p_claimed < 0
    or p_accepted is null or p_accepted < 0 or p_retried is null or p_retried < 0
    or p_failed is null or p_failed < 0 or p_cancelled is null or p_cancelled < 0
    or p_update_failures is null or p_update_failures < 0
    or (p_error_code is not null and p_error_code !~ '^[A-Z0-9_]{1,48}$') then
    raise exception 'Invalid worker run metrics' using errcode = '22023';
  end if;
  delete from public.trusted_contact_dispatch_worker_runs where completed_at < now() - interval '30 days';
  insert into public.trusted_contact_dispatch_worker_runs(
    started_at, claimed, accepted, retried, failed, cancelled, update_failures, error_code
  ) values (
    p_started_at, p_claimed, p_accepted, p_retried, p_failed, p_cancelled, p_update_failures, p_error_code
  ) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.get_trusted_contact_dispatch_health()
returns jsonb language plpgsql stable security definer
set search_path = public, pg_temp set row_security = off
as $$
declare
  v_pending_due integer;
  v_overdue_pending integer;
  v_failed_24h integer;
  v_accepted_without_receipt integer;
  v_stale_leases integer;
  v_last_run_at timestamptz;
  v_last_run_error text;
  v_attention boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  select count(*) filter (where status = 'pending' and available_at <= now()),
    count(*) filter (where status = 'pending' and available_at <= now() - interval '5 minutes'),
    count(*) filter (where status = 'failed' and updated_at >= now() - interval '24 hours'),
    count(*) filter (where status = 'accepted' and accepted_at <= now() - interval '30 minutes'),
    count(*) filter (where status = 'sending' and locked_at <= now() - interval '5 minutes')
  into v_pending_due, v_overdue_pending, v_failed_24h, v_accepted_without_receipt, v_stale_leases
  from public.trusted_contact_alert_deliveries;
  select completed_at, error_code into v_last_run_at, v_last_run_error
  from public.trusted_contact_dispatch_worker_runs order by completed_at desc limit 1;
  v_attention := v_overdue_pending > 0 or v_accepted_without_receipt > 0
    or v_stale_leases > 0 or v_last_run_error is not null
    or v_last_run_at is null or v_last_run_at < now() - interval '3 minutes';
  return jsonb_build_object(
    'pending_due', v_pending_due, 'pending_over_5m', v_overdue_pending,
    'failed_last_24h', v_failed_24h,
    'accepted_without_receipt_over_30m', v_accepted_without_receipt,
    'stale_leases_over_5m', v_stale_leases,
    'last_worker_run_at', v_last_run_at, 'last_worker_error_code', v_last_run_error,
    'needs_attention', v_attention, 'checked_at', now()
  );
end;
$$;

revoke all on function public.record_trusted_contact_dispatch_worker_run(timestamptz,integer,integer,integer,integer,integer,integer,text) from public, anon, authenticated;
revoke all on function public.get_trusted_contact_dispatch_health() from public, anon, authenticated;
grant execute on function public.record_trusted_contact_dispatch_worker_run(timestamptz,integer,integer,integer,integer,integer,integer,text) to service_role;
grant execute on function public.get_trusted_contact_dispatch_health() to service_role;
comment on table public.trusted_contact_dispatch_worker_runs is
  'Private aggregate execution metrics for trusted-contact dispatch; no contact identifiers or message content.';
