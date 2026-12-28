-- Phase 18: explicit foreground location sharing with freshness and accuracy metadata.

alter table public.device_tokens
  add column if not exists last_location_accuracy_m double precision;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'device_tokens_location_accuracy_range'
      and conrelid = 'public.device_tokens'::regclass
  ) then
    alter table public.device_tokens
      add constraint device_tokens_location_accuracy_range
      check (
        last_location_accuracy_m is null
        or (last_location_accuracy_m >= 0 and last_location_accuracy_m <= 10000)
      );
  end if;
end;
$$;

create or replace function public.clear_device_location_accuracy_on_null()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.last_location is null or new.last_location_updated_at is null then
    new.last_location_accuracy_m := null;
  end if;
  return new;
end;
$$;

revoke all on function public.clear_device_location_accuracy_on_null()
  from public, anon, authenticated;
grant execute on function public.clear_device_location_accuracy_on_null()
  to service_role;

drop trigger if exists device_tokens_location_accuracy_guard on public.device_tokens;
create trigger device_tokens_location_accuracy_guard
before insert or update of last_location, last_location_updated_at, last_location_accuracy_m
on public.device_tokens
for each row
execute function public.clear_device_location_accuracy_on_null();

create or replace function public.update_device_location_with_metadata(
  p_user_id uuid,
  p_device_uuid uuid,
  p_lat double precision,
  p_lng double precision,
  p_accuracy_m double precision,
  p_captured_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;

  if p_user_id is null or p_device_uuid is null
     or p_lat is null or p_lng is null
     or p_lat < -90 or p_lat > 90
     or p_lng < -180 or p_lng > 180
     or (p_accuracy_m is not null and (p_accuracy_m < 0 or p_accuracy_m > 10000))
     or p_captured_at is null
     or p_captured_at < now() - interval '15 minutes'
     or p_captured_at > now() + interval '5 minutes' then
    raise exception 'Invalid or stale device location' using errcode = '22023';
  end if;

  update public.device_tokens dt
  set last_location = extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography,
      last_location_updated_at = p_captured_at,
      last_location_accuracy_m = p_accuracy_m,
      last_seen_at = now()
  from public.citizen_devices cd
  where dt.device_uuid = p_device_uuid
    and dt.user_id = p_user_id
    and dt.is_active = true
    and cd.device_uuid = dt.device_uuid
    and cd.user_id = p_user_id
    and cd.revoked_at is null;

  if not found then
    raise exception 'Active push registration was not found for this device' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'success', true,
    'updated_at', p_captured_at,
    'accuracy_m', p_accuracy_m
  );
end;
$$;

revoke all on function public.update_device_location_with_metadata(
  uuid, uuid, double precision, double precision, double precision, timestamptz
) from public, anon, authenticated;
grant execute on function public.update_device_location_with_metadata(
  uuid, uuid, double precision, double precision, double precision, timestamptz
) to service_role;

-- Legacy server callers remain safe: they update freshness but never retain a
-- previously captured accuracy value for a different fix.
create or replace function public.update_device_location(
  p_user_id uuid,
  p_device_uuid uuid,
  p_lat double precision,
  p_lng double precision
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_device_uuid is null
     or p_lat is null or p_lng is null
     or p_lat < -90 or p_lat > 90
     or p_lng < -180 or p_lng > 180 then
    raise exception 'Invalid device location' using errcode = '22023';
  end if;

  update public.device_tokens dt
  set last_location = extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography,
      last_location_updated_at = now(),
      last_location_accuracy_m = null,
      last_seen_at = now()
  from public.citizen_devices cd
  where dt.device_uuid = p_device_uuid
    and dt.user_id = p_user_id
    and dt.is_active = true
    and cd.device_uuid = dt.device_uuid
    and cd.user_id = p_user_id
    and cd.revoked_at is null;

  if not found then
    raise exception 'Active push registration was not found for this device' using errcode = '42501';
  end if;

  return jsonb_build_object('success', true, 'updated_at', now());
end;
$$;

revoke all on function public.update_device_location(uuid, uuid, double precision, double precision)
  from public, anon, authenticated;
grant execute on function public.update_device_location(uuid, uuid, double precision, double precision)
  to service_role;

create or replace function public.clear_device_location(
  p_user_id uuid,
  p_device_uuid uuid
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
  if p_user_id is null or p_device_uuid is null then
    raise exception 'Invalid device location clear request' using errcode = '22023';
  end if;

  if not exists (
    select 1
    from public.citizen_devices
    where device_uuid = p_device_uuid
      and user_id = p_user_id
      and revoked_at is null
  ) then
    raise exception 'Device was not found for this account' using errcode = '42501';
  end if;

  update public.device_tokens
  set last_location = null,
      last_location_updated_at = null,
      last_location_accuracy_m = null,
      last_seen_at = now()
  where device_uuid = p_device_uuid
    and user_id = p_user_id;

  return jsonb_build_object('success', true, 'cleared', true, 'cleared_at', now());
end;
$$;

revoke all on function public.clear_device_location(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.clear_device_location(uuid, uuid)
  to service_role;

comment on column public.device_tokens.last_location_accuracy_m is
  'Accuracy radius in metres for the latest explicitly shared location; cleared whenever the precise location is cleared.';
comment on function public.update_device_location_with_metadata(uuid, uuid, double precision, double precision, double precision, timestamptz) is
  'Service-only foreground location update with bounded accuracy and capture-time freshness validation.';
comment on function public.clear_device_location(uuid, uuid) is
  'Service-only, idempotent clearing of a user-owned active device location and its accuracy metadata.';
