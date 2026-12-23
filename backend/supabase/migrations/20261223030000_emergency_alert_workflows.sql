-- Phase 5: server-authoritative emergency alert creation and lifecycle.
-- Alert creation, matching and state transitions are service-only operations.
-- Browser clients cannot insert alerts or mutate their lifecycle directly.

alter table public.alerts
  add column if not exists severity text not null default 'high'
    check (severity in ('critical', 'high', 'medium', 'low'));

alter table public.alerts
  add column if not exists client_request_id uuid;

create unique index if not exists alerts_user_client_request_unique
  on public.alerts(user_id, client_request_id)
  where client_request_id is not null;

create index if not exists alerts_open_owner_recent_idx
  on public.alerts(user_id, created_at desc)
  where deleted = false and alert_status in ('pending', 'active', 'en_route');

-- Guardian matching uses a recent opt-in location, never a stale last-known point.
alter table public.guardians
  add column if not exists last_location_updated_at timestamptz;

-- All new alerts must pass through the authenticated alert-workflow Edge Function.
revoke insert on public.alerts from anon, authenticated;
revoke insert (device_uuid, text, category, location, photo_url, audio_url, is_guardian_alert)
  on public.alerts from authenticated;
revoke update (deleted) on public.alerts from anon, authenticated;

drop policy if exists alerts_insert_own_pending on public.alerts;
drop policy if exists alerts_update_own on public.alerts;

create policy alerts_update_own_open
  on public.alerts for update to authenticated
  using (
    user_id = (select auth.uid())
    and deleted = false
    and alert_status in ('pending', 'active', 'en_route')
  )
  with check (
    user_id = (select auth.uid())
    and deleted = false
    and alert_status in ('pending', 'active', 'en_route')
  );

-- Creates an alert after the Edge Function has verified the caller's JWT.
-- The function additionally verifies that the installation belongs to the caller.
create or replace function public.create_emergency_alert(
  p_user_id uuid,
  p_device_uuid uuid,
  p_request_id uuid,
  p_text text,
  p_category text,
  p_lat double precision,
  p_lng double precision,
  p_severity text default 'high'
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_alert public.alerts%rowtype;
  v_device public.citizen_devices%rowtype;
  v_text text := nullif(btrim(p_text), '');
  v_severity text := coalesce(nullif(p_severity, ''), 'high');
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;

  if p_user_id is null or p_device_uuid is null or p_request_id is null then
    raise exception 'Missing alert identity or idempotency key' using errcode = '22023';
  end if;
  if p_category is null or p_category not in ('kidnapping', 'banditry', 'terrorism', 'accident', 'other') then
    raise exception 'Invalid alert category' using errcode = '22023';
  end if;
  if v_severity not in ('critical', 'high', 'medium', 'low') then
    raise exception 'Invalid alert severity' using errcode = '22023';
  end if;
  if v_text is not null and char_length(v_text) > 2000 then
    raise exception 'Alert description is too long' using errcode = '22023';
  end if;
  if p_lat is null or p_lng is null
     or p_lat < -90 or p_lat > 90
     or p_lng < -180 or p_lng > 180 then
    raise exception 'Invalid alert coordinates' using errcode = '22023';
  end if;

  -- Serialize per-user creation to make rate limiting and duplicate detection race-safe.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  select * into v_alert
  from public.alerts
  where user_id = p_user_id and client_request_id = p_request_id;

  if found then
    return jsonb_build_object(
      'alert_id', v_alert.id,
      'status', v_alert.alert_status,
      'duplicate', true,
      'idempotent_replay', true
    );
  end if;

  select * into v_device
  from public.citizen_devices
  where device_uuid = p_device_uuid
    and user_id = p_user_id
    and revoked_at is null
  for update;

  if not found then
    raise exception 'Device is not registered to this account' using errcode = '42501';
  end if;

  -- A repeated tap/network retry at the same incident location should not create
  -- a second open alert. A different incident remains possible.
  select * into v_alert
  from public.alerts a
  where a.user_id = p_user_id
    and a.device_uuid = p_device_uuid
    and a.category = p_category
    and a.deleted = false
    and a.alert_status in ('pending', 'active', 'en_route')
    and a.created_at >= now() - interval '90 seconds'
    and extensions.st_dwithin(
      a.location,
      extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography,
      100
    )
  order by a.created_at desc
  limit 1;

  if found then
    return jsonb_build_object(
      'alert_id', v_alert.id,
      'status', v_alert.alert_status,
      'duplicate', true,
      'idempotent_replay', false
    );
  end if;

  if (
    select count(*)
    from public.alerts a
    where a.user_id = p_user_id
      and a.created_at >= now() - interval '10 minutes'
      and a.deleted = false
  ) >= 5 then
    raise exception 'Alert rate limit exceeded' using errcode = 'P0001', detail = 'ALERT_RATE_LIMITED';
  end if;

  insert into public.alerts (
    user_id, device_uuid, client_request_id, text, category, severity, location,
    is_guardian_alert, alert_status, deleted
  )
  values (
    p_user_id, p_device_uuid, p_request_id, v_text, p_category, v_severity,
    extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography,
    true, 'pending', false
  )
  returning * into v_alert;

  insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  values (
    p_user_id,
    'emergency_alert_created',
    'alert',
    v_alert.id,
    jsonb_build_object('category', v_alert.category, 'severity', v_alert.severity)
  );

  return jsonb_build_object(
    'alert_id', v_alert.id,
    'status', v_alert.alert_status,
    'duplicate', false,
    'idempotent_replay', false
  );
end;
$$;

-- Assigns a bounded number of currently available, verified and recently active
-- guardians. It returns counts only; contact details and locations remain private.
create or replace function public.assign_nearby_guardians(
  p_alert_id uuid,
  p_radius_m double precision default 5000,
  p_limit integer default 10
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_alert public.alerts%rowtype;
  v_inserted integer := 0;
  v_total integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_alert_id is null or p_radius_m is null or p_radius_m < 250 or p_radius_m > 10000
     or p_limit is null or p_limit < 1 or p_limit > 20 then
    raise exception 'Invalid guardian matching arguments' using errcode = '22023';
  end if;

  select * into v_alert
  from public.alerts
  where id = p_alert_id and deleted = false
  for update;

  if not found then
    raise exception 'Alert not found' using errcode = 'P0002';
  end if;
  if v_alert.alert_status not in ('pending', 'active', 'en_route') then
    raise exception 'Alert is no longer open for matching' using errcode = '23514';
  end if;

  with candidates as (
    select g.id, g.user_id, g.device_uuid
    from public.guardians g
    where g.is_verified = true
      and g.is_available = true
      and g.revoked_at is null
      and g.last_location is not null
      and g.last_location_updated_at >= now() - interval '5 minutes'
      and g.last_active >= now() - interval '15 minutes'
      and g.user_id <> v_alert.user_id
      and extensions.st_dwithin(g.last_location, v_alert.location, p_radius_m)
      and not exists (
        select 1 from public.guardian_alerts existing
        where existing.alert_id = v_alert.id
          and existing.guardian_user_id = g.user_id
      )
      and (
        select count(*)
        from public.guardian_alerts active_assignments
        where active_assignments.guardian_user_id = g.user_id
          and active_assignments.status in ('pending', 'accepted', 'en_route', 'arrived')
      ) < 3
    order by extensions.st_distance(g.last_location, v_alert.location), g.last_active desc
    limit p_limit
    for update of g skip locked
  ),
  inserted as (
    insert into public.guardian_alerts (
      alert_id, guardian_id, guardian_user_id, guardian_device_uuid, status
    )
    select v_alert.id, c.id, c.user_id, c.device_uuid, 'pending'
    from candidates c
    on conflict (alert_id, guardian_user_id) do nothing
    returning id
  )
  select count(*)::integer into v_inserted from inserted;

  select count(*)::integer into v_total
  from public.guardian_alerts
  where alert_id = v_alert.id
    and status in ('pending', 'accepted', 'en_route', 'arrived');

  if v_inserted > 0 then
    insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
    values (
      null,
      'nearby_guardians_assigned',
      'alert',
      v_alert.id,
      jsonb_build_object('new_assignments', v_inserted, 'total_active_assignments', v_total, 'radius_m', p_radius_m)
    );
  end if;

  return jsonb_build_object(
    'alert_id', v_alert.id,
    'new_assignments', v_inserted,
    'total_active_assignments', v_total
  );
end;
$$;

-- Owner, assigned agency staff, or platform admin can close an alert. All
-- related responder assignments are closed atomically with the alert.
create or replace function public.transition_emergency_alert(
  p_alert_id uuid,
  p_actor_user_id uuid,
  p_action text,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_alert public.alerts%rowtype;
  v_new_status text;
  v_authorized boolean := false;
  v_reason text := nullif(btrim(p_reason), '');
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_alert_id is null or p_actor_user_id is null or p_action is null
     or p_action not in ('cancel', 'resolve') then
    raise exception 'Invalid alert transition' using errcode = '22023';
  end if;
  if v_reason is not null and char_length(v_reason) > 1000 then
    raise exception 'Reason is too long' using errcode = '22023';
  end if;

  select * into v_alert
  from public.alerts
  where id = p_alert_id and deleted = false
  for update;

  if not found then
    raise exception 'Alert not found' using errcode = 'P0002';
  end if;

  select (
    v_alert.user_id = p_actor_user_id
    or exists (
      select 1 from public.staff_members sm
      where sm.user_id = p_actor_user_id
        and sm.is_active = true
        and sm.role = 'platform_admin'
    )
    or exists (
      select 1
      from public.staff_members sm
      join public.agency_alerts aa on aa.agency_id = sm.agency_id
      where sm.user_id = p_actor_user_id
        and sm.is_active = true
        and sm.role in ('agency_staff', 'agency_admin')
        and aa.alert_id = v_alert.id
        and aa.status in ('assigned', 'acknowledged', 'responding')
    )
  ) into v_authorized;

  if not v_authorized then
    raise exception 'Not authorized to change this alert' using errcode = '42501';
  end if;

  if v_alert.alert_status in ('resolved', 'cancelled', 'expired') then
    return jsonb_build_object(
      'alert_id', v_alert.id,
      'status', v_alert.alert_status,
      'unchanged', true
    );
  end if;
  if v_alert.alert_status not in ('pending', 'active', 'en_route') then
    raise exception 'Invalid alert state transition' using errcode = '23514';
  end if;

  v_new_status := case when p_action = 'cancel' then 'cancelled' else 'resolved' end;

  update public.alerts
  set alert_status = v_new_status,
      updated_at = now()
  where id = v_alert.id;

  update public.guardian_alerts
  set status = case when p_action = 'cancel' or status = 'pending' then 'cancelled' else 'completed' end,
      updated_at = now()
  where alert_id = v_alert.id
    and status in ('pending', 'accepted', 'en_route', 'arrived');

  update public.agency_alerts
  set status = case when p_action = 'cancel' then 'cancelled' else 'resolved' end,
      updated_at = now()
  where alert_id = v_alert.id
    and status in ('assigned', 'acknowledged', 'responding');

  insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  values (
    p_actor_user_id,
    case when p_action = 'cancel' then 'emergency_alert_cancelled' else 'emergency_alert_resolved' end,
    'alert',
    v_alert.id,
    jsonb_build_object('previous_status', v_alert.alert_status, 'new_status', v_new_status, 'reason', v_reason)
  );

  return jsonb_build_object(
    'alert_id', v_alert.id,
    'status', v_new_status,
    'unchanged', false
  );
end;
$$;

revoke all on function public.create_emergency_alert(uuid, uuid, uuid, text, text, double precision, double precision, text)
  from public, anon, authenticated;
revoke all on function public.assign_nearby_guardians(uuid, double precision, integer)
  from public, anon, authenticated;
revoke all on function public.transition_emergency_alert(uuid, uuid, text, text)
  from public, anon, authenticated;

grant execute on function public.create_emergency_alert(uuid, uuid, uuid, text, text, double precision, double precision, text)
  to service_role;
grant execute on function public.assign_nearby_guardians(uuid, double precision, integer)
  to service_role;
grant execute on function public.transition_emergency_alert(uuid, uuid, text, text)
  to service_role;

comment on column public.alerts.severity is
  'Server-validated incident severity. Emergency submissions default to high.';
comment on column public.alerts.client_request_id is
  'Per-user idempotency key used to prevent duplicate alerts on retries.';


-- Guardian availability is opt-in and requires a fresh GPS fix. Going offline
-- clears the last-known location immediately.
create or replace function public.set_guardian_availability(
  p_user_id uuid,
  p_is_available boolean,
  p_lat double precision default null,
  p_lng double precision default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_guardian public.guardians%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_is_available is null then
    raise exception 'Invalid availability request' using errcode = '22023';
  end if;

  select * into v_guardian
  from public.guardians
  where user_id = p_user_id
  for update;

  if not found or v_guardian.is_verified is not true or v_guardian.revoked_at is not null then
    raise exception 'A verified guardian profile is required' using errcode = '42501';
  end if;

  if p_is_available then
    if p_lat is null or p_lng is null
       or p_lat < -90 or p_lat > 90
       or p_lng < -180 or p_lng > 180 then
      raise exception 'A valid current location is required to go available' using errcode = '22023';
    end if;

    update public.guardians
    set is_available = true,
        last_active = now(),
        last_location = extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography,
        last_location_updated_at = now(),
        updated_at = now()
    where id = v_guardian.id;
  else
    update public.guardians
    set is_available = false,
        last_active = now(),
        last_location = null,
        last_location_updated_at = null,
        updated_at = now()
    where id = v_guardian.id;
  end if;

  return jsonb_build_object('success', true, 'is_available', p_is_available);
end;
$$;

create or replace function public.update_guardian_location(
  p_user_id uuid,
  p_lat double precision,
  p_lng double precision
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_guardian public.guardians%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_lat is null or p_lng is null
     or p_lat < -90 or p_lat > 90
     or p_lng < -180 or p_lng > 180 then
    raise exception 'Invalid guardian location' using errcode = '22023';
  end if;

  select * into v_guardian
  from public.guardians
  where user_id = p_user_id
    and is_verified = true
    and is_available = true
    and revoked_at is null
  for update;

  if not found then
    raise exception 'Only an available verified guardian can update location' using errcode = '42501';
  end if;

  update public.guardians
  set last_location = extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography,
      last_location_updated_at = now(),
      last_active = now(),
      updated_at = now()
  where id = v_guardian.id;

  return jsonb_build_object('success', true, 'updated_at', now());
end;
$$;

revoke all on function public.set_guardian_availability(uuid, boolean, double precision, double precision)
  from public, anon, authenticated;
revoke all on function public.update_guardian_location(uuid, double precision, double precision)
  from public, anon, authenticated;
grant execute on function public.set_guardian_availability(uuid, boolean, double precision, double precision)
  to service_role;
grant execute on function public.update_guardian_location(uuid, double precision, double precision)
  to service_role;

comment on column public.guardians.last_location_updated_at is
  'Timestamp of the most recent explicit location update while the guardian is available; matching ignores stale locations.';
