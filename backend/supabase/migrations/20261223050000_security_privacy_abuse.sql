-- Phase 10: privacy, retention, account erasure and abuse controls.
-- All privileged routines are service-role only. Retention defaults are documented
-- in docs/PHASE_10_SECURITY_PRIVACY_ABUSE.md and can be revised after legal review.

create table if not exists public.api_rate_limit_buckets (
  user_id uuid not null references auth.users(id) on delete cascade,
  action text not null check (action ~ '^[a-z][a-z0-9_]{1,63}$'),
  window_started_at timestamptz not null,
  request_count integer not null default 0 check (request_count >= 0),
  expires_at timestamptz not null,
  primary key (user_id, action, window_started_at)
);

create index if not exists api_rate_limit_buckets_expiry_idx
  on public.api_rate_limit_buckets(expires_at);

alter table public.api_rate_limit_buckets enable row level security;
revoke all on public.api_rate_limit_buckets from public, anon, authenticated, service_role;

create or replace function public.consume_rate_limit(
  p_user_id uuid,
  p_action text,
  p_limit integer,
  p_window_seconds integer
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_window_start timestamptz;
  v_count integer;
  v_retry_after integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_user_id is null
    or p_action is null or p_action !~ '^[a-z][a-z0-9_]{1,63}$'
    or p_limit is null or p_limit < 1 or p_limit > 1000
    or p_window_seconds is null or p_window_seconds < 1 or p_window_seconds > 86400 then
    raise exception 'Invalid rate limit arguments' using errcode = '22023';
  end if;

  v_window_start := to_timestamp(
    floor(extract(epoch from v_now) / p_window_seconds) * p_window_seconds
  );

  insert into public.api_rate_limit_buckets (
    user_id, action, window_started_at, request_count, expires_at
  ) values (
    p_user_id, p_action, v_window_start, 1,
    v_window_start + make_interval(secs => p_window_seconds * 2)
  )
  on conflict (user_id, action, window_started_at)
  do update set
    request_count = public.api_rate_limit_buckets.request_count + 1,
    expires_at = excluded.expires_at
  where public.api_rate_limit_buckets.request_count < p_limit
  returning request_count into v_count;

  if v_count is not null then
    return jsonb_build_object('allowed', true, 'remaining', greatest(p_limit - v_count, 0), 'retry_after', 0);
  end if;

  v_retry_after := greatest(1, ceil(extract(epoch from
    (v_window_start + make_interval(secs => p_window_seconds) - v_now)
  ))::integer);
  return jsonb_build_object('allowed', false, 'remaining', 0, 'retry_after', v_retry_after);
end;
$$;

revoke all on function public.consume_rate_limit(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.consume_rate_limit(uuid, text, integer, integer) to service_role;

create table if not exists public.account_erasure_markers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.account_erasure_markers enable row level security;
revoke all on public.account_erasure_markers from public, anon, authenticated, service_role;

-- User-requested account erasure. Active emergencies, assignments and active
-- staff roles must be safely resolved/revoked before erasure can proceed.
create or replace function public.erase_user_personal_data(p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_device_ids uuid[];
  v_user_email text;
  v_deleted_messages integer := 0;
  v_deleted_alerts integer := 0;
  v_deleted_devices integer := 0;
  v_new_marker integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;
  select email into v_user_email
  from auth.users
  where id = p_user_id
  for update;
  if not found then
    raise exception 'Account not found' using errcode = 'P0002';
  end if;

  if exists (
    select 1 from public.staff_members
    where user_id = p_user_id and is_active = true
  ) then
    raise exception 'Active staff must be deactivated before account erasure' using errcode = 'P0001', detail = 'ACTIVE_STAFF';
  end if;

  if exists (
    select 1 from public.alerts
    where user_id = p_user_id and deleted = false
      and alert_status in ('pending', 'active', 'en_route')
  ) then
    raise exception 'Resolve or cancel active alerts before account erasure' using errcode = 'P0001', detail = 'ACTIVE_ALERTS';
  end if;

  if exists (
    select 1 from public.guardian_alerts
    where guardian_user_id = p_user_id
      and status in ('pending', 'accepted', 'en_route', 'arrived')
  ) then
    raise exception 'Complete or revoke active guardian assignments before account erasure' using errcode = 'P0001', detail = 'ACTIVE_ASSIGNMENTS';
  end if;

  select coalesce(array_agg(device_uuid), array[]::uuid[])
    into v_device_ids
  from public.citizen_devices
  where user_id = p_user_id;

  -- Preserve the fact that a security event occurred, but remove actor/subject
  -- references and free-form metadata that could identify the erased account.
  update public.audit_logs
  set actor_user_id = null,
      entity_id = null,
      metadata = '{}'::jsonb
  where actor_user_id = p_user_id
     or entity_id = p_user_id
     or entity_id in (select id from public.alerts where user_id = p_user_id)
     or entity_id in (select id from public.chat_messages
                      where sender_user_id = p_user_id
                         or alert_id in (select id from public.alerts where user_id = p_user_id))
     or entity_id in (select id from public.guardian_applications where user_id = p_user_id)
     or entity_id in (select id from public.guardians where user_id = p_user_id)
     or entity_id in (select id from public.trusted_contacts where user_id = p_user_id)
     or entity_id in (select id from public.guardian_invites
                      where created_by = p_user_id
                         or eligibility_verified_by = p_user_id
                         or used_by = p_user_id
                         or (v_user_email is not null and lower(email) = lower(v_user_email)))
     or entity_id in (select device_uuid from public.citizen_devices where user_id = p_user_id);

  delete from public.chat_messages
  where sender_user_id = p_user_id
     or alert_id in (select id from public.alerts where user_id = p_user_id);
  get diagnostics v_deleted_messages = row_count;

  delete from public.guardian_alerts
  where guardian_user_id = p_user_id
     or alert_id in (select id from public.alerts where user_id = p_user_id);

  delete from public.guardian_invites
  where created_by = p_user_id
     or eligibility_verified_by = p_user_id
     or used_by = p_user_id
     or (v_user_email is not null and lower(email) = lower(v_user_email))
     or application_id in (select id from public.guardian_applications where user_id = p_user_id);

  delete from public.guardian_applications where user_id = p_user_id;
  delete from public.guardians where user_id = p_user_id;
  delete from public.trusted_contacts where user_id = p_user_id;

  delete from public.notification_deliveries
  where recipient_user_id = p_user_id
     or device_token_id in (select id from public.device_tokens where user_id = p_user_id)
     or alert_id in (select id from public.alerts where user_id = p_user_id);

  delete from public.error_logs
  where device_uuid = any(v_device_ids)
     or alert_id in (select id from public.alerts where user_id = p_user_id);

  delete from public.alerts where user_id = p_user_id;
  get diagnostics v_deleted_alerts = row_count;

  delete from public.device_tokens where user_id = p_user_id;
  delete from public.citizen_devices where user_id = p_user_id;
  get diagnostics v_deleted_devices = row_count;

  insert into public.account_erasure_markers (user_id)
  values (p_user_id)
  on conflict (user_id) do nothing;
  get diagnostics v_new_marker = row_count;

  if v_new_marker > 0 then
    insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
    values (null, 'account_personal_data_erased', 'privacy_request', null,
            jsonb_build_object('scope', 'user_personal_data'));
  end if;

  return jsonb_build_object(
    'success', true,
    'deleted_alerts', v_deleted_alerts,
    'deleted_messages', v_deleted_messages,
    'deleted_devices', v_deleted_devices
  );
end;
$$;

revoke all on function public.erase_user_personal_data(uuid) from public, anon, authenticated;
grant execute on function public.erase_user_personal_data(uuid) to service_role;

-- Routine retention cleanup. Incident records and audit history are not
-- automatically erased until a jurisdiction-specific incident retention policy
-- is approved. Stale precise location and short-lived operational data are.
create or replace function public.purge_expired_data()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_error_logs integer := 0;
  v_deliveries integer := 0;
  v_applications integer := 0;
  v_invites integer := 0;
  v_messages integer := 0;
  v_device_locations integer := 0;
  v_guardian_locations integer := 0;
  v_rate_limits integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' and session_user <> 'postgres' then
    raise exception 'Service role or trusted database scheduler required' using errcode = '42501';
  end if;

  delete from public.error_logs where created_at < now() - interval '30 days';
  get diagnostics v_error_logs = row_count;

  delete from public.notification_deliveries
  where status in ('accepted', 'cancelled', 'dead')
    and created_at < now() - interval '90 days';
  get diagnostics v_deliveries = row_count;

  delete from public.guardian_applications
  where status in ('rejected', 'withdrawn')
    and updated_at < now() - interval '365 days';
  get diagnostics v_applications = row_count;

  delete from public.guardian_invites
  where coalesce(used_at, revoked_at, expires_at) < now() - interval '90 days';
  get diagnostics v_invites = row_count;

  delete from public.chat_messages cm
  using public.alerts a
  where cm.alert_id = a.id
    and a.alert_status in ('resolved', 'cancelled', 'expired')
    and a.updated_at < now() - interval '180 days';
  get diagnostics v_messages = row_count;

  update public.device_tokens
  set last_location = null,
      last_location_updated_at = null
  where last_location is not null
    and last_location_updated_at < now() - interval '24 hours';
  get diagnostics v_device_locations = row_count;

  update public.guardians
  set last_location = null,
      last_location_updated_at = null,
      is_available = false
  where last_location is not null
    and last_location_updated_at < now() - interval '24 hours';
  get diagnostics v_guardian_locations = row_count;

  delete from public.api_rate_limit_buckets where expires_at < now();
  get diagnostics v_rate_limits = row_count;

  delete from public.audit_logs where created_at < now() - interval '365 days';

  return jsonb_build_object(
    'error_logs', v_error_logs,
    'notification_deliveries', v_deliveries,
    'guardian_applications', v_applications,
    'guardian_invites', v_invites,
    'chat_messages', v_messages,
    'device_locations_cleared', v_device_locations,
    'guardian_locations_cleared', v_guardian_locations,
    'rate_limit_buckets', v_rate_limits
  );
end;
$$;

revoke all on function public.purge_expired_data() from public, anon, authenticated;
grant execute on function public.purge_expired_data() to service_role;

comment on table public.api_rate_limit_buckets is
  'Private fixed-window abuse-control counters; service-role access only.';
comment on function public.erase_user_personal_data(uuid) is
  'Service-only erasure of a user data graph after active alerts, assignments and staff privileges are resolved. Edge Function must verify the caller owns p_user_id before invoking.';
comment on function public.purge_expired_data() is
  'Service-only scheduled cleanup: 30-day error logs, 90-day terminal notification records, 365-day rejected/withdrawn applications and audit records, 180-day terminal-alert chat, 24-hour stale precise locations.';
