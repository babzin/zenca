-- Phase 5: authoritative emergency alert lifecycle, geospatial guardian
-- matching, push delivery queue, location freshness and owner lifecycle actions.

alter table public.alerts
  add column if not exists severity text not null default 'high'
    check (severity in ('critical', 'high', 'medium')),
  add column if not exists expires_at timestamptz not null default (now() + interval '1 hour'),
  add column if not exists resolved_at timestamptz,
  add column if not exists cancelled_at timestamptz,
  add column if not exists closed_by uuid references auth.users(id) on delete set null,
  add column if not exists closed_reason text,
  add column if not exists location_accuracy_m double precision,
  add column if not exists location_captured_at timestamptz not null default now(),
  add column if not exists idempotency_key uuid,
  add column if not exists dispatch_status text not null default 'pending'
    check (dispatch_status in ('pending', 'matching', 'no_recipients', 'queued', 'submitted', 'partial', 'failed', 'cancelled', 'expired')),
  add column if not exists dispatch_updated_at timestamptz not null default now();

alter table public.alerts
  add constraint alerts_location_accuracy_range
    check (location_accuracy_m is null or (location_accuracy_m >= 0 and location_accuracy_m <= 5000)),
  add constraint alerts_closed_reason_length
    check (closed_reason is null or char_length(closed_reason) <= 500);

create unique index if not exists alerts_user_idempotency_unique_idx
  on public.alerts(user_id, idempotency_key)
  where idempotency_key is not null;
create index if not exists alerts_expiry_idx
  on public.alerts(expires_at)
  where deleted = false and alert_status in ('pending', 'active', 'en_route');
create index if not exists alerts_user_recent_idx
  on public.alerts(user_id, created_at desc);

alter table public.guardians
  add column if not exists last_location_updated_at timestamptz;

alter table public.notification_deliveries
  add column if not exists guardian_alert_id uuid references public.guardian_alerts(id) on delete cascade;

create unique index if not exists notification_deliveries_guardian_assignment_unique_idx
  on public.notification_deliveries(guardian_alert_id);

-- Emergency alert creation is server-authoritative. Remove browser write paths.
drop policy if exists alerts_insert_own_pending on public.alerts;
drop policy if exists alerts_update_own on public.alerts;
revoke insert, update on public.alerts from anon, authenticated;
revoke insert (device_uuid, text, category, location, photo_url, audio_url, is_guardian_alert)
  on public.alerts from authenticated;
revoke update (text, category, location, photo_url, audio_url, alert_status, deleted)
  on public.alerts from authenticated;
grant select on public.alerts to authenticated;

-- The old broadcast path selected every device in a radius. It is no longer
-- used; only verified, available guardians with fresh locations are eligible.
drop function if exists public.devices_within_radius(double precision, double precision, double precision, uuid);

create or replace function public.nearby_alerts(
  lat double precision,
  lng double precision,
  radius_m double precision default 5000,
  limit_count integer default 20,
  offset_count integer default 0
)
returns table (
  id uuid,
  text text,
  category text,
  location extensions.geography,
  alert_status text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if lat is null or lng is null or lat < -90 or lat > 90 or lng < -180 or lng > 180 then
    raise exception 'Invalid coordinates' using errcode = '22023';
  end if;
  if radius_m is null or radius_m < 1 or radius_m > 10000 then
    raise exception 'Invalid radius' using errcode = '22023';
  end if;
  if limit_count is null or limit_count < 1 or limit_count > 50
     or offset_count is null or offset_count < 0 then
    raise exception 'Invalid pagination' using errcode = '22023';
  end if;

  return query
  select
    a.id,
    left(coalesce(a.text, ''), 160),
    a.category,
    extensions.st_snaptogrid(a.location::geometry, 0.003)::extensions.geography,
    a.alert_status,
    a.created_at
  from public.alerts a
  where a.deleted = false
    and a.expires_at > now()
    and a.alert_status in ('pending', 'active', 'en_route')
    and extensions.st_dwithin(
      a.location,
      extensions.st_setsrid(extensions.st_makepoint(lng, lat), 4326)::extensions.geography,
      radius_m
    )
  order by a.created_at desc
  limit limit_count
  offset offset_count;
end;
$$;

revoke all on function public.nearby_alerts(double precision, double precision, double precision, integer, integer)
  from public, anon;
grant execute on function public.nearby_alerts(double precision, double precision, double precision, integer, integer)
  to authenticated;

-- ---------------------------------------------------------------------------
-- Alert creation, idempotency and abuse controls.
-- ---------------------------------------------------------------------------

create or replace function public.create_alert_with_dedupe(
  p_user_id uuid,
  p_device_uuid uuid,
  p_idempotency_key uuid,
  p_text text,
  p_category text,
  p_lat double precision,
  p_lng double precision,
  p_accuracy double precision,
  p_location_captured_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_existing public.alerts%rowtype;
  v_point extensions.geography;
  v_alert_id uuid;
  v_recent_count integer;
  v_severity text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_device_uuid is null or p_idempotency_key is null then
    raise exception 'Invalid alert identity' using errcode = '22023';
  end if;
  if p_category is null or p_category not in ('kidnapping', 'banditry', 'terrorism', 'accident', 'other') then
    raise exception 'Invalid alert category' using errcode = '22023';
  end if;
  if p_text is not null and char_length(btrim(p_text)) > 140 then
    raise exception 'Alert description must be 140 characters or fewer' using errcode = '22023';
  end if;
  if p_lat is null or p_lng is null or p_lat < -90 or p_lat > 90 or p_lng < -180 or p_lng > 180 then
    raise exception 'Invalid alert coordinates' using errcode = '22023';
  end if;
  if p_accuracy is null or p_accuracy < 0 or p_accuracy > 5000 then
    raise exception 'Invalid location accuracy' using errcode = '22023';
  end if;
  if p_location_captured_at is null
     or p_location_captured_at < now() - interval '5 minutes'
     or p_location_captured_at > now() + interval '30 seconds' then
    raise exception 'Location is stale or timestamp is invalid' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.citizen_devices cd
    where cd.device_uuid = p_device_uuid
      and cd.user_id = p_user_id
      and cd.revoked_at is null
  ) then
    raise exception 'Active device does not belong to this account' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  select * into v_existing
  from public.alerts a
  where a.user_id = p_user_id
    and a.idempotency_key = p_idempotency_key
  limit 1;

  if found then
    return jsonb_build_object(
      'alert_id', v_existing.id,
      'duplicate', true,
      'status', v_existing.alert_status,
      'dispatch_status', v_existing.dispatch_status
    );
  end if;

  v_point := extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography;

  select * into v_existing
  from public.alerts a
  where a.user_id = p_user_id
    and a.device_uuid = p_device_uuid
    and a.category = p_category
    and a.deleted = false
    and a.alert_status in ('pending', 'active', 'en_route')
    and a.created_at >= now() - interval '45 seconds'
    and extensions.st_dwithin(a.location, v_point, 100)
  order by a.created_at desc
  limit 1;

  if found then
    return jsonb_build_object(
      'alert_id', v_existing.id,
      'duplicate', true,
      'status', v_existing.alert_status,
      'dispatch_status', v_existing.dispatch_status
    );
  end if;

  select count(*)::integer into v_recent_count
  from public.alerts a
  where a.user_id = p_user_id
    and a.created_at >= now() - interval '10 minutes'
    and a.deleted = false;

  if v_recent_count >= 5 then
    raise exception 'ALERT_RATE_LIMITED' using errcode = 'P0001';
  end if;

  v_severity := case
    when p_category in ('kidnapping', 'banditry', 'terrorism') then 'critical'
    when p_category = 'accident' then 'high'
    else 'medium'
  end;

  insert into public.alerts (
    user_id, device_uuid, text, category, location, is_guardian_alert,
    alert_status, severity, expires_at, location_accuracy_m,
    location_captured_at, idempotency_key, dispatch_status
  ) values (
    p_user_id, p_device_uuid, nullif(btrim(p_text), ''), p_category, v_point, true,
    'pending', v_severity, now() + interval '1 hour', p_accuracy,
    p_location_captured_at, p_idempotency_key, 'pending'
  )
  returning id into v_alert_id;

  insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  values (
    p_user_id,
    'emergency_alert_created',
    'alert',
    v_alert_id,
    jsonb_build_object('category', p_category, 'severity', v_severity)
  );

  return jsonb_build_object(
    'alert_id', v_alert_id,
    'duplicate', false,
    'status', 'pending',
    'dispatch_status', 'pending',
    'severity', v_severity
  );
end;
$$;

revoke all on function public.create_alert_with_dedupe(uuid, uuid, uuid, text, text, double precision, double precision, double precision, timestamptz)
  from public, anon, authenticated;
grant execute on function public.create_alert_with_dedupe(uuid, uuid, uuid, text, text, double precision, double precision, double precision, timestamptz)
  to service_role;

-- ---------------------------------------------------------------------------
-- Guardian location freshness and geospatial recipient selection.
-- ---------------------------------------------------------------------------

create or replace function public.set_guardian_availability(
  p_user_id uuid,
  p_is_available boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_guardian_id uuid;
  v_has_active_assignment boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_is_available is null then
    raise exception 'Invalid availability request' using errcode = '22023';
  end if;

  select g.id into v_guardian_id
  from public.guardians g
  where g.user_id = p_user_id
    and g.is_verified = true
    and g.revoked_at is null
  for update;

  if not found then
    raise exception 'Verified guardian profile required' using errcode = '42501';
  end if;

  select exists (
    select 1 from public.guardian_alerts ga
    where ga.guardian_user_id = p_user_id
      and ga.status in ('accepted', 'en_route', 'arrived')
  ) into v_has_active_assignment;

  if not p_is_available then
    update public.guardian_alerts
    set status = 'cancelled', updated_at = now()
    where guardian_user_id = p_user_id and status = 'pending';
  end if;

  update public.guardians
  set is_available = p_is_available,
      last_active = now(),
      last_location = case when p_is_available or v_has_active_assignment then last_location else null end,
      last_location_updated_at = case when p_is_available or v_has_active_assignment then last_location_updated_at else null end
  where id = v_guardian_id;

  insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  values (p_user_id, 'guardian_availability_changed', 'guardian', v_guardian_id,
          jsonb_build_object('is_available', p_is_available));

  return jsonb_build_object('success', true, 'is_available', p_is_available);
end;
$$;

revoke all on function public.set_guardian_availability(uuid, boolean) from public, anon, authenticated;
grant execute on function public.set_guardian_availability(uuid, boolean) to service_role;

create or replace function public.update_guardian_location(
  p_user_id uuid,
  p_lat double precision,
  p_lng double precision,
  p_accuracy double precision,
  p_captured_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_guardian_id uuid;
  v_available boolean;
  v_has_active_assignment boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_lat is null or p_lng is null
     or p_lat < -90 or p_lat > 90 or p_lng < -180 or p_lng > 180
     or p_accuracy is null or p_accuracy < 0 or p_accuracy > 5000
     or p_captured_at is null
     or p_captured_at < now() - interval '2 minutes'
     or p_captured_at > now() + interval '30 seconds' then
    raise exception 'Invalid or stale guardian location' using errcode = '22023';
  end if;

  select g.id, g.is_available into v_guardian_id, v_available
  from public.guardians g
  where g.user_id = p_user_id
    and g.is_verified = true
    and g.revoked_at is null
  for update;

  if not found then
    raise exception 'Verified guardian profile required' using errcode = '42501';
  end if;

  select exists (
    select 1 from public.guardian_alerts ga
    where ga.guardian_user_id = p_user_id
      and ga.status in ('accepted', 'en_route', 'arrived')
  ) into v_has_active_assignment;

  if not v_available and not v_has_active_assignment then
    raise exception 'Guardian must be available or actively responding to share location' using errcode = '42501';
  end if;

  update public.guardians
  set last_location = extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography,
      last_location_updated_at = p_captured_at,
      last_active = now()
  where id = v_guardian_id;

  return jsonb_build_object('success', true, 'location_updated_at', now());
end;
$$;

revoke all on function public.update_guardian_location(uuid, double precision, double precision, double precision, timestamptz)
  from public, anon, authenticated;
grant execute on function public.update_guardian_location(uuid, double precision, double precision, double precision, timestamptz)
  to service_role;

create or replace function public.assign_guardians_to_alert(
  p_alert_id uuid,
  p_radius_m double precision default 5000
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_alert public.alerts%rowtype;
  v_new_count integer;
  v_total_count integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_alert_id is null or p_radius_m is null or p_radius_m < 500 or p_radius_m > 10000 then
    raise exception 'Invalid guardian matching request' using errcode = '22023';
  end if;

  select * into v_alert
  from public.alerts a
  where a.id = p_alert_id and a.deleted = false
  for update;

  if not found then
    raise exception 'Alert not found' using errcode = 'P0002';
  end if;
  if v_alert.alert_status not in ('pending', 'active', 'en_route')
     or v_alert.expires_at <= now() then
    raise exception 'Alert is not accepting guardian assignments' using errcode = '23514';
  end if;

  insert into public.guardian_alerts (
    alert_id, guardian_id, guardian_user_id, guardian_device_uuid
  )
  select
    v_alert.id, g.id, g.user_id, g.device_uuid
  from public.guardians g
  where g.user_id <> v_alert.user_id
    and g.is_verified = true
    and g.is_available = true
    and g.revoked_at is null
    and g.last_location is not null
    and g.last_location_updated_at >= now() - interval '10 minutes'
    and g.last_active >= now() - interval '15 minutes'
    and not exists (
      select 1 from public.guardian_alerts active_assignment
      where active_assignment.guardian_user_id = g.user_id
        and active_assignment.status in ('pending', 'accepted', 'en_route', 'arrived')
    )
    and extensions.st_dwithin(g.last_location, v_alert.location, p_radius_m)
  on conflict (alert_id, guardian_user_id) do nothing;

  get diagnostics v_new_count = row_count;

  select count(*)::integer into v_total_count
  from public.guardian_alerts ga
  where ga.alert_id = v_alert.id
    and ga.status = 'pending';

  update public.alerts
  set dispatch_status = case when v_total_count = 0 then 'no_recipients' else 'queued' end,
      dispatch_updated_at = now()
  where id = v_alert.id;

  return jsonb_build_object('new_assignments', v_new_count, 'total_pending', v_total_count);
end;
$$;

revoke all on function public.assign_guardians_to_alert(uuid, double precision)
  from public, anon, authenticated;
grant execute on function public.assign_guardians_to_alert(uuid, double precision)
  to service_role;

-- ---------------------------------------------------------------------------
-- Durable, idempotent push-delivery queue for assigned guardians.
-- ---------------------------------------------------------------------------

create or replace function public.queue_guardian_notification_deliveries(p_alert_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_queued integer;
  v_missing integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;

  insert into public.notification_deliveries as nd (
    guardian_alert_id, alert_id, recipient_user_id, device_token_id, status, last_error
  )
  select
    ga.id,
    ga.alert_id,
    ga.guardian_user_id,
    dt.id,
    case when dt.id is null then 'failed' else 'queued' end,
    case when dt.id is null then 'NO_ACTIVE_PUSH_TOKEN' else null end
  from public.guardian_alerts ga
  join public.guardians g
    on g.id = ga.guardian_id
   and g.user_id = ga.guardian_user_id
   and g.device_uuid = ga.guardian_device_uuid
  left join public.device_tokens dt
    on dt.device_uuid = g.device_uuid
   and dt.user_id = g.user_id
   and dt.is_active = true
  join public.citizen_devices cd
    on cd.device_uuid = g.device_uuid
   and cd.user_id = g.user_id
   and cd.revoked_at is null
  join public.alerts a on a.id = ga.alert_id
  where ga.alert_id = p_alert_id
    and ga.status = 'pending'
    and g.is_verified = true
    and g.is_available = true
    and g.revoked_at is null
    and a.deleted = false
    and a.alert_status in ('pending', 'active', 'en_route')
    and a.expires_at > now()
  on conflict (guardian_alert_id) do update
    set device_token_id = excluded.device_token_id,
        status = case when excluded.device_token_id is null then 'failed' else 'queued' end,
        last_error = excluded.last_error,
        updated_at = now()
    where nd.status in ('queued', 'failed')
      and nd.attempt_count < 3;

  select count(*)::integer into v_queued
  from public.notification_deliveries
  where alert_id = p_alert_id and status = 'queued';

  select count(*)::integer into v_missing
  from public.notification_deliveries
  where alert_id = p_alert_id and status = 'failed'
    and device_token_id is null and last_error = 'NO_ACTIVE_PUSH_TOKEN';

  return jsonb_build_object('queued', v_queued, 'missing_tokens', v_missing);
end;
$$;

revoke all on function public.queue_guardian_notification_deliveries(uuid) from public, anon, authenticated;
grant execute on function public.queue_guardian_notification_deliveries(uuid) to service_role;

create or replace function public.claim_guardian_notification_deliveries(
  p_alert_id uuid,
  p_limit integer default 100
)
returns table (
  delivery_id uuid,
  device_token_id uuid,
  recipient_user_id uuid,
  fcm_token text
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_alert_id is null or p_limit is null or p_limit < 1 or p_limit > 200 then
    raise exception 'Invalid delivery claim request' using errcode = '22023';
  end if;

  update public.notification_deliveries
  set status = 'failed',
      last_error = 'DELIVERY_CLAIM_TIMEOUT',
      updated_at = now()
  where alert_id = p_alert_id
    and status = 'sending'
    and updated_at < now() - interval '5 minutes';

  update public.notification_deliveries nd
  set status = 'cancelled',
      last_error = 'ASSIGNMENT_OR_ALERT_NO_LONGER_ACTIVE',
      updated_at = now()
  from public.guardian_alerts ga
  join public.alerts a on a.id = ga.alert_id
  join public.guardians g on g.id = ga.guardian_id
  where nd.guardian_alert_id = ga.id
    and nd.alert_id = p_alert_id
    and nd.status in ('queued', 'failed')
    and (ga.status <> 'pending' or not g.is_available or not g.is_verified or g.revoked_at is not null
         or a.alert_status in ('resolved', 'cancelled', 'expired') or a.expires_at <= now());

  return query
  with picked as (
    select nd.id
    from public.notification_deliveries nd
    join public.guardian_alerts ga on ga.id = nd.guardian_alert_id
    join public.alerts a on a.id = nd.alert_id
    join public.guardians g on g.id = ga.guardian_id
    where nd.alert_id = p_alert_id
      and nd.status in ('queued', 'failed')
      and nd.attempt_count < 3
      and nd.device_token_id is not null
      and ga.status = 'pending'
      and g.is_verified = true
      and g.is_available = true
      and g.revoked_at is null
      and a.alert_status in ('pending', 'active', 'en_route')
      and a.expires_at > now()
    order by nd.created_at
    for update of nd skip locked
    limit p_limit
  ),
  claimed as (
    update public.notification_deliveries nd
    set status = 'sending',
        attempt_count = nd.attempt_count + 1,
        updated_at = now()
    from picked p
    where nd.id = p.id
    returning nd.id, nd.device_token_id, nd.recipient_user_id
  )
  select c.id, c.device_token_id, c.recipient_user_id, dt.fcm_token
  from claimed c
  left join public.device_tokens dt on dt.id = c.device_token_id and dt.is_active = true;
end;
$$;

revoke all on function public.claim_guardian_notification_deliveries(uuid, integer) from public, anon, authenticated;
grant execute on function public.claim_guardian_notification_deliveries(uuid, integer) to service_role;

create or replace function public.complete_guardian_notification_delivery(
  p_delivery_id uuid,
  p_success boolean,
  p_provider_message_id text default null,
  p_error_code text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_delivery_id is null or p_success is null
     or p_provider_message_id is not null and char_length(p_provider_message_id) > 512
     or p_error_code is not null and char_length(p_error_code) > 120 then
    raise exception 'Invalid delivery result' using errcode = '22023';
  end if;

  update public.notification_deliveries
  set status = case when p_success then 'accepted' else 'failed' end,
      provider_message_id = p_provider_message_id,
      last_error = p_error_code,
      sent_at = case when p_success then now() else sent_at end,
      updated_at = now()
  where id = p_delivery_id and status = 'sending';

  if not found then
    raise exception 'Delivery is not currently claimed' using errcode = '23514';
  end if;

  return jsonb_build_object('success', true, 'status', case when p_success then 'accepted' else 'failed' end);
end;
$$;

revoke all on function public.complete_guardian_notification_delivery(uuid, boolean, text, text)
  from public, anon, authenticated;
grant execute on function public.complete_guardian_notification_delivery(uuid, boolean, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- Owner-controlled alert lifecycle, expiry and description updates.
-- ---------------------------------------------------------------------------

create or replace function public.manage_alert(
  p_alert_id uuid,
  p_actor_user_id uuid,
  p_action text,
  p_text text default null,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_alert public.alerts%rowtype;
  v_is_platform_admin boolean := false;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_alert_id is null or p_actor_user_id is null or p_action is null
     or p_action not in ('cancel', 'resolve', 'update_text')
     or p_reason is not null and char_length(btrim(p_reason)) > 500
     or p_text is not null and char_length(btrim(p_text)) > 140 then
    raise exception 'Invalid alert management request' using errcode = '22023';
  end if;

  select * into v_alert from public.alerts where id = p_alert_id for update;
  if not found then
    raise exception 'Alert not found' using errcode = 'P0002';
  end if;

  select exists (
    select 1 from public.staff_members sm
    where sm.user_id = p_actor_user_id and sm.role = 'platform_admin' and sm.is_active = true
  ) into v_is_platform_admin;

  if v_alert.user_id <> p_actor_user_id and not v_is_platform_admin then
    raise exception 'Alert owner permission required' using errcode = '42501';
  end if;

  if p_action = 'update_text' then
    if p_text is null or char_length(btrim(p_text)) = 0 then
      raise exception 'Alert description cannot be empty' using errcode = '22023';
    end if;
    if v_alert.alert_status not in ('pending', 'active', 'en_route') or v_alert.expires_at <= now() then
      raise exception 'This alert can no longer be edited' using errcode = '23514';
    end if;
    update public.alerts
    set text = nullif(btrim(p_text), ''), updated_at = now()
    where id = p_alert_id;
    insert into public.audit_logs (actor_user_id, action, entity_type, entity_id)
    values (p_actor_user_id, 'emergency_alert_description_updated', 'alert', p_alert_id);
    return jsonb_build_object('success', true, 'alert_id', p_alert_id, 'status', v_alert.alert_status);
  end if;

  if v_alert.alert_status in ('resolved', 'cancelled', 'expired') then
    return jsonb_build_object('success', true, 'alert_id', p_alert_id, 'status', v_alert.alert_status, 'unchanged', true);
  end if;

  if p_action = 'cancel' then
    update public.alerts
    set alert_status = 'cancelled',
        cancelled_at = now(),
        closed_by = p_actor_user_id,
        closed_reason = nullif(btrim(p_reason), ''),
        dispatch_status = 'cancelled',
        dispatch_updated_at = now(),
        updated_at = now()
    where id = p_alert_id;
  else
    update public.alerts
    set alert_status = 'resolved',
        resolved_at = now(),
        closed_by = p_actor_user_id,
        closed_reason = nullif(btrim(p_reason), ''),
        dispatch_status = 'cancelled',
        dispatch_updated_at = now(),
        updated_at = now()
    where id = p_alert_id;
  end if;

  update public.guardian_alerts
  set status = 'cancelled', updated_at = now()
  where alert_id = p_alert_id
    and status in ('pending', 'accepted', 'en_route', 'arrived');

  update public.agency_alerts
  set status = 'cancelled', updated_at = now()
  where alert_id = p_alert_id
    and status in ('assigned', 'acknowledged', 'responding');

  update public.notification_deliveries
  set status = 'cancelled', last_error = 'ALERT_CLOSED', updated_at = now()
  where alert_id = p_alert_id and status in ('queued', 'sending', 'failed');

  insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  values (
    p_actor_user_id,
    case when p_action = 'cancel' then 'emergency_alert_cancelled' else 'emergency_alert_resolved' end,
    'alert',
    p_alert_id,
    jsonb_build_object('reason_present', p_reason is not null)
  );

  return jsonb_build_object(
    'success', true,
    'alert_id', p_alert_id,
    'status', case when p_action = 'cancel' then 'cancelled' else 'resolved' end
  );
end;
$$;

revoke all on function public.manage_alert(uuid, uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.manage_alert(uuid, uuid, text, text, text)
  to service_role;

create or replace function public.expire_stale_alerts()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;

  with expired as (
    update public.alerts a
    set alert_status = 'expired',
        dispatch_status = 'expired',
        dispatch_updated_at = now(),
        updated_at = now()
    where a.deleted = false
      and a.expires_at <= now()
      and a.alert_status in ('pending', 'active', 'en_route')
    returning a.id
  ),
  guardian_updates as (
    update public.guardian_alerts ga
    set status = 'expired', updated_at = now()
    from expired e
    where ga.alert_id = e.id
      and ga.status in ('pending', 'accepted', 'en_route', 'arrived')
    returning ga.id
  ),
  agency_updates as (
    update public.agency_alerts aa
    set status = 'cancelled', updated_at = now()
    from expired e
    where aa.alert_id = e.id
      and aa.status in ('assigned', 'acknowledged', 'responding')
    returning aa.id
  ),
  delivery_updates as (
    update public.notification_deliveries nd
    set status = 'cancelled', last_error = 'ALERT_EXPIRED', updated_at = now()
    from expired e
    where nd.alert_id = e.id
      and nd.status in ('queued', 'sending', 'failed')
    returning nd.id
  ),
  audit_events as (
    insert into public.audit_logs (action, entity_type, entity_id, metadata)
    select 'emergency_alert_expired', 'alert', e.id, '{}'::jsonb
    from expired e
    returning id
  )
  select count(*)::integer into v_count from expired;

  return jsonb_build_object('expired_count', coalesce(v_count, 0));
end;
$$;

revoke all on function public.expire_stale_alerts() from public, anon, authenticated;
grant execute on function public.expire_stale_alerts() to service_role;
