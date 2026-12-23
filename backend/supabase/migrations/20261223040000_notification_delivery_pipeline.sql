-- Phase 6: durable, private and retryable notification delivery.

alter table public.device_tokens
  add column if not exists last_location_updated_at timestamptz;

alter table public.notification_deliveries
  add column if not exists event_type text not null default 'alert_created',
  add column if not exists title text not null default 'Zenca Notification',
  add column if not exists body text not null default '',
  add column if not exists data jsonb not null default '{}'::jsonb,
  add column if not exists idempotency_key text,
  add column if not exists next_attempt_at timestamptz not null default now(),
  add column if not exists locked_at timestamptz,
  add column if not exists locked_by uuid,
  add column if not exists last_error_code text,
  add column if not exists expires_at timestamptz;

update public.notification_deliveries
set idempotency_key = 'legacy:' || id::text
where idempotency_key is null;

update public.notification_deliveries
set last_error = left(last_error, 500)
where last_error is not null and char_length(last_error) > 500;

alter table public.notification_deliveries
  alter column idempotency_key set default ('legacy:' || gen_random_uuid()::text),
  alter column idempotency_key set not null;

alter table public.notification_deliveries
  drop constraint if exists notification_deliveries_status_check;
alter table public.notification_deliveries
  add constraint notification_deliveries_status_check
  check (status in ('queued', 'sending', 'accepted', 'failed', 'cancelled', 'dead'));

alter table public.notification_deliveries
  add constraint notification_deliveries_event_type_check
  check (event_type in (
    'alert_created', 'guardian_assigned', 'alert_updated',
    'alert_cancelled', 'alert_resolved', 'guardian_status_updated',
    'private_message'
  )),
  add constraint notification_deliveries_title_length
  check (char_length(title) between 1 and 120),
  add constraint notification_deliveries_body_length
  check (char_length(body) between 0 and 240),
  add constraint notification_deliveries_data_size
  check (pg_column_size(data) <= 4096),
  add constraint notification_deliveries_idempotency_key_length
  check (char_length(idempotency_key) between 8 and 255),
  add constraint notification_deliveries_error_length
  check (last_error is null or char_length(last_error) <= 500),
  add constraint notification_deliveries_error_code_length
  check (last_error_code is null or char_length(last_error_code) <= 120);

create unique index if not exists notification_deliveries_idempotency_unique
  on public.notification_deliveries(idempotency_key);
create index if not exists notification_deliveries_ready_idx
  on public.notification_deliveries(next_attempt_at, created_at)
  where status in ('queued', 'failed');
create index if not exists notification_deliveries_stale_lock_idx
  on public.notification_deliveries(locked_at)
  where status = 'sending';
create index if not exists device_tokens_location_fresh_gix
  on public.device_tokens using gist(last_location)
  where is_active = true;

-- Register or rotate a push token only after the Edge Function verifies the JWT
-- and device ownership. A token can move to another installation only when the
-- previous installation has been explicitly revoked.
create or replace function public.register_device_token(
  p_user_id uuid,
  p_device_uuid uuid,
  p_fcm_token text,
  p_platform text default 'web',
  p_lat double precision default null,
  p_lng double precision default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_device public.citizen_devices%rowtype;
  v_existing public.device_tokens%rowtype;
  v_old_revoked_at timestamptz;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_device_uuid is null
     or p_fcm_token is null or char_length(p_fcm_token) < 20 or char_length(p_fcm_token) > 4096
     or p_platform is null or p_platform not in ('web', 'android', 'ios', 'other') then
    raise exception 'Invalid device token registration' using errcode = '22023';
  end if;
  if (p_lat is null) <> (p_lng is null)
     or (p_lat is not null and (p_lat < -90 or p_lat > 90 or p_lng < -180 or p_lng > 180)) then
    raise exception 'Invalid device coordinates' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_fcm_token, 0));

  select * into v_device
  from public.citizen_devices
  where device_uuid = p_device_uuid
    and user_id = p_user_id
    and revoked_at is null
  for update;

  if not found then
    raise exception 'Device is not active for this account' using errcode = '42501';
  end if;

  select * into v_existing
  from public.device_tokens
  where fcm_token = p_fcm_token
  for update;

  if found and v_existing.device_uuid <> p_device_uuid then
    select revoked_at into v_old_revoked_at
    from public.citizen_devices
    where device_uuid = v_existing.device_uuid;

    if v_old_revoked_at is null then
      raise exception 'Push token is already linked to another active device' using errcode = '23505';
    end if;

    delete from public.device_tokens where id = v_existing.id;
  end if;

  insert into public.device_tokens (
    user_id, device_uuid, fcm_token, platform, is_active,
    last_location, last_location_updated_at, token_updated_at, last_seen_at
  )
  values (
    p_user_id, p_device_uuid, p_fcm_token, p_platform, true,
    case when p_lat is not null
      then extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography
      else null end,
    case when p_lat is not null then now() else null end,
    now(), now()
  )
  on conflict (device_uuid) do update
    set user_id = excluded.user_id,
        fcm_token = excluded.fcm_token,
        platform = excluded.platform,
        is_active = true,
        last_location = case
          when p_lat is not null then excluded.last_location
          else device_tokens.last_location
        end,
        last_location_updated_at = case
          when p_lat is not null then excluded.last_location_updated_at
          else device_tokens.last_location_updated_at
        end,
        token_updated_at = now(),
        last_seen_at = now();

  update public.citizen_devices
  set last_seen_at = now()
  where device_uuid = p_device_uuid and user_id = p_user_id;

  return jsonb_build_object('success', true, 'token_registered', true);
end;
$$;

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
     or p_lat < -90 or p_lat > 90 or p_lng < -180 or p_lng > 180 then
    raise exception 'Invalid device location' using errcode = '22023';
  end if;

  update public.device_tokens dt
  set last_location = extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography,
      last_location_updated_at = now(),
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

create or replace function public.set_device_token_state(
  p_user_id uuid,
  p_device_uuid uuid,
  p_action text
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
  if p_user_id is null or p_device_uuid is null or p_action is null
     or p_action not in ('disable_push', 'revoke_device') then
    raise exception 'Invalid device token action' using errcode = '22023';
  end if;

  if p_action = 'revoke_device' then
    update public.citizen_devices
    set revoked_at = coalesce(revoked_at, now()),
        last_seen_at = now()
    where device_uuid = p_device_uuid and user_id = p_user_id;
    if not found then
      raise exception 'Device was not found for this account' using errcode = '42501';
    end if;
  elsif not exists (
    select 1 from public.citizen_devices
    where device_uuid = p_device_uuid and user_id = p_user_id and revoked_at is null
  ) then
    raise exception 'Device was not found for this account' using errcode = '42501';
  end if;

  update public.device_tokens
  set is_active = false,
      last_location = null,
      last_location_updated_at = null,
      last_seen_at = now()
  where device_uuid = p_device_uuid and user_id = p_user_id;

  return jsonb_build_object('success', true, 'action', p_action);
end;
$$;

-- Canonical recipient lookup now excludes stale location records.
create or replace function public.devices_within_radius(
  alert_lat double precision,
  alert_lng double precision,
  radius_m double precision,
  exclude_device_uuid uuid
)
returns table (device_uuid uuid, fcm_token text)
language plpgsql
stable
security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if alert_lat is null or alert_lng is null
     or alert_lat < -90 or alert_lat > 90
     or alert_lng < -180 or alert_lng > 180
     or radius_m is null or radius_m < 1 or radius_m > 10000 then
    raise exception 'Invalid geospatial arguments' using errcode = '22023';
  end if;

  return query
  select dt.device_uuid, dt.fcm_token
  from public.device_tokens dt
  join public.citizen_devices cd on cd.device_uuid = dt.device_uuid
  where dt.is_active = true
    and cd.revoked_at is null
    and dt.device_uuid <> exclude_device_uuid
    and dt.last_location is not null
    and dt.last_location_updated_at >= now() - interval '10 minutes'
    and extensions.st_dwithin(
      dt.last_location,
      extensions.st_setsrid(extensions.st_makepoint(alert_lng, alert_lat), 4326)::extensions.geography,
      radius_m
    );
end;
$$;

-- Queue one idempotent delivery per eligible device. Nearby recipients receive
-- an alert notice; assigned guardians receive a distinct assignment notice.
create or replace function public.enqueue_alert_notifications(
  p_alert_id uuid,
  p_event_type text,
  p_actor_user_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_alert public.alerts%rowtype;
  v_title text;
  v_body text;
  v_queued integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_alert_id is null or p_event_type is null
     or p_event_type not in ('alert_created', 'alert_updated', 'alert_cancelled', 'alert_resolved', 'guardian_status_updated') then
    raise exception 'Invalid alert notification event' using errcode = '22023';
  end if;

  select * into v_alert from public.alerts where id = p_alert_id and deleted = false;
  if not found then raise exception 'Alert not found' using errcode = 'P0002'; end if;

  v_title := case p_event_type
    when 'alert_created' then 'Zenca Emergency Alert'
    when 'alert_updated' then 'Zenca Alert Updated'
    when 'alert_cancelled' then 'Zenca Alert Cancelled'
    when 'alert_resolved' then 'Zenca Alert Resolved'
    else 'Guardian Status Update'
  end;
  v_body := case p_event_type
    when 'alert_created' then 'A nearby emergency alert has been reported. Open Zenca for details.'
    when 'alert_updated' then 'An emergency alert near you has been updated. Open Zenca for details.'
    when 'alert_cancelled' then 'The sender cancelled this emergency alert.'
    when 'alert_resolved' then 'The sender marked this emergency alert as resolved.'
    else 'A guardian response changed for an alert you are following.'
  end;

  with recipients as (
    select dt.id as device_token_id, dt.user_id as recipient_user_id,
           'guardian_assigned'::text as delivery_event, 1 as priority
    from public.guardian_alerts ga
    join public.device_tokens dt
      on dt.device_uuid = ga.guardian_device_uuid
     and dt.user_id = ga.guardian_user_id
    join public.citizen_devices cd on cd.device_uuid = dt.device_uuid and cd.user_id = dt.user_id
    where ga.alert_id = p_alert_id
      and ga.status = 'pending'
      and dt.is_active = true
      and cd.revoked_at is null
      and p_event_type = 'alert_created'

    union all

    select dt.id, dt.user_id, 'alert_created'::text, 2
    from public.device_tokens dt
    join public.citizen_devices cd on cd.device_uuid = dt.device_uuid and cd.user_id = dt.user_id
    where p_event_type = 'alert_created'
      and dt.is_active = true
      and cd.revoked_at is null
      and dt.device_uuid <> v_alert.device_uuid
      and dt.user_id <> v_alert.user_id
      and dt.last_location is not null
      and dt.last_location_updated_at >= now() - interval '10 minutes'
      and extensions.st_dwithin(dt.last_location, v_alert.location, 5000)
      and not exists (
        select 1 from public.guardian_alerts ga
        where ga.alert_id = p_alert_id
          and ga.guardian_user_id = dt.user_id
          and ga.status = 'pending'
      )

    union all

    select distinct dt.id, dt.user_id, p_event_type, 1
    from public.notification_deliveries prior
    join public.device_tokens dt on dt.id = prior.device_token_id and dt.is_active = true
    join public.citizen_devices cd on cd.device_uuid = dt.device_uuid and cd.revoked_at is null
    where prior.alert_id = p_alert_id
      and prior.event_type in ('alert_created', 'guardian_assigned')
      and prior.status in ('queued', 'sending', 'accepted', 'failed', 'dead')
      and p_event_type in ('alert_updated', 'alert_cancelled', 'alert_resolved')

    union all

    select dt.id, dt.user_id, p_event_type, 1
    from public.device_tokens dt
    join public.citizen_devices cd on cd.device_uuid = dt.device_uuid and cd.revoked_at is null
    where p_event_type = 'guardian_status_updated'
      and dt.is_active = true
      and (
        dt.user_id = v_alert.user_id
        or exists (
          select 1 from public.guardian_alerts ga
          where ga.alert_id = p_alert_id
            and ga.guardian_user_id = dt.user_id
            and ga.status in ('accepted', 'en_route', 'arrived')
        )
      )
      and (p_actor_user_id is null or dt.user_id <> p_actor_user_id)
  ),
  selected as (
    select distinct on (device_token_id)
      device_token_id, recipient_user_id, delivery_event
    from recipients
    order by device_token_id, priority
  )
  insert into public.notification_deliveries (
    alert_id, recipient_user_id, device_token_id, event_type,
    title, body, data, idempotency_key, status, next_attempt_at, expires_at
  )
  select
    p_alert_id,
    s.recipient_user_id,
    s.device_token_id,
    s.delivery_event,
    case when s.delivery_event = 'guardian_assigned' then 'New Guardian Request' else v_title end,
    case when s.delivery_event = 'guardian_assigned'
      then 'You have been assigned to an emergency alert. Open Zenca to respond.'
      else v_body end,
    jsonb_build_object(
      'alert_id', p_alert_id::text,
      'event_type', s.delivery_event,
      'category', v_alert.category,
      'status', v_alert.alert_status,
      'title', case when s.delivery_event = 'guardian_assigned' then 'New Guardian Request' else v_title end,
      'body', case when s.delivery_event = 'guardian_assigned'
        then 'You have been assigned to an emergency alert. Open Zenca to respond.'
        else v_body end,
      'url', '/alert/' || p_alert_id::text
    ),
    'alert:' || p_alert_id::text || ':' || s.delivery_event || ':' || s.device_token_id::text,
    'queued',
    now(),
    now() + interval '24 hours'
  from selected s
  on conflict (idempotency_key) do nothing;

  get diagnostics v_queued = row_count;
  return jsonb_build_object('queued', v_queued, 'event_type', p_event_type);
end;
$$;

-- Chat messages are inserted only after the sender is verified as an active
-- participant. Sender type is derived server-side, never trusted from the UI.
create or replace function public.create_chat_message(
  p_alert_id uuid,
  p_sender_user_id uuid,
  p_message text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_alert public.alerts%rowtype;
  v_sender_type text;
  v_message public.chat_messages%rowtype;
  v_is_platform_admin boolean := false;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_alert_id is null or p_sender_user_id is null
     or p_message is null or char_length(btrim(p_message)) < 1
     or char_length(p_message) > 4000 then
    raise exception 'Invalid chat message' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_sender_user_id::text || ':' || p_alert_id::text, 0));

  select * into v_alert
  from public.alerts
  where id = p_alert_id and deleted = false
  for update;
  if not found then raise exception 'Alert not found' using errcode = 'P0002'; end if;
  if v_alert.alert_status not in ('pending', 'active', 'en_route') then
    raise exception 'Chat is closed for this alert' using errcode = '23514';
  end if;

  if v_alert.user_id = p_sender_user_id then
    v_sender_type := 'citizen';
  elsif exists (
    select 1 from public.guardian_alerts ga
    where ga.alert_id = p_alert_id
      and ga.guardian_user_id = p_sender_user_id
      and ga.status in ('pending', 'accepted', 'en_route', 'arrived')
  ) then
    v_sender_type := 'guardian';
  elsif exists (
    select 1 from public.staff_members sm
    where sm.user_id = p_sender_user_id and sm.is_active = true and sm.role = 'platform_admin'
  ) then
    v_sender_type := 'platform_admin';
  elsif exists (
    select 1
    from public.staff_members sm
    join public.agency_alerts aa on aa.agency_id = sm.agency_id
    where sm.user_id = p_sender_user_id
      and sm.is_active = true
      and sm.role in ('agency_staff', 'agency_admin')
      and aa.alert_id = p_alert_id
      and aa.status in ('assigned', 'acknowledged', 'responding')
  ) then
    v_sender_type := 'agency_staff';
  else
    raise exception 'Not an active participant in this alert' using errcode = '42501';
  end if;

  if (
    select count(*) from public.chat_messages cm
    where cm.alert_id = p_alert_id
      and cm.sender_user_id = p_sender_user_id
      and cm.created_at >= now() - interval '1 minute'
  ) >= 20 then
    raise exception 'Chat rate limit exceeded' using errcode = 'P0001', detail = 'CHAT_RATE_LIMITED';
  end if;

  insert into public.chat_messages(alert_id, sender_user_id, sender_type, message)
  values (p_alert_id, p_sender_user_id, v_sender_type, btrim(p_message))
  returning * into v_message;

  insert into public.audit_logs(actor_user_id, action, entity_type, entity_id, metadata)
  values (p_sender_user_id, 'chat_message_created', 'chat_message', v_message.id,
          jsonb_build_object('alert_id', p_alert_id, 'sender_type', v_sender_type));

  return jsonb_build_object(
    'id', v_message.id,
    'alert_id', v_message.alert_id,
    'sender_user_id', v_message.sender_user_id,
    'sender_type', v_message.sender_type,
    'message', v_message.message,
    'created_at', v_message.created_at
  );
end;
$$;

create or replace function public.enqueue_chat_message_notifications(p_message_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_message public.chat_messages%rowtype;
  v_alert public.alerts%rowtype;
  v_queued integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  select * into v_message from public.chat_messages where id = p_message_id;
  if not found then raise exception 'Chat message not found' using errcode = 'P0002'; end if;
  select * into v_alert from public.alerts where id = v_message.alert_id;
  if not found then raise exception 'Alert not found' using errcode = 'P0002'; end if;
  if v_alert.alert_status not in ('pending', 'active', 'en_route') then
    return jsonb_build_object('queued', 0, 'reason', 'alert_closed');
  end if;

  with recipients as (
    select dt.id as device_token_id, dt.user_id as recipient_user_id
    from public.device_tokens dt
    join public.citizen_devices cd on cd.device_uuid = dt.device_uuid and cd.user_id = dt.user_id
    where dt.is_active = true
      and cd.revoked_at is null
      and dt.user_id <> v_message.sender_user_id
      and dt.user_id = v_alert.user_id

    union

    select dt.id, dt.user_id
    from public.guardian_alerts ga
    join public.device_tokens dt
      on dt.user_id = ga.guardian_user_id
     and dt.device_uuid = ga.guardian_device_uuid
    join public.citizen_devices cd on cd.device_uuid = dt.device_uuid and cd.revoked_at is null
    where ga.alert_id = v_message.alert_id
      and ga.status in ('pending', 'accepted', 'en_route', 'arrived')
      and ga.guardian_user_id <> v_message.sender_user_id
      and dt.is_active = true

    union

    select dt.id, dt.user_id
    from public.agency_alerts aa
    join public.staff_members sm on sm.agency_id = aa.agency_id and sm.is_active = true
    join public.device_tokens dt on dt.user_id = sm.user_id and dt.is_active = true
    join public.citizen_devices cd on cd.device_uuid = dt.device_uuid and cd.revoked_at is null
    where aa.alert_id = v_message.alert_id
      and aa.status in ('assigned', 'acknowledged', 'responding')
      and sm.user_id <> v_message.sender_user_id
  )
  insert into public.notification_deliveries (
    alert_id, recipient_user_id, device_token_id, event_type,
    title, body, data, idempotency_key, status, next_attempt_at, expires_at
  )
  select
    v_message.alert_id,
    r.recipient_user_id,
    r.device_token_id,
    'private_message',
    'New Secure Message',
    'A participant sent a message about an active Zenca alert.',
    jsonb_build_object(
      'alert_id', v_message.alert_id::text,
      'message_id', v_message.id::text,
      'event_type', 'private_message',
      'title', 'New Secure Message',
      'body', 'A participant sent a message about an active Zenca alert.',
      'url', '/alert/' || v_message.alert_id::text
    ),
    'chat:' || v_message.id::text || ':' || r.device_token_id::text,
    'queued',
    now(),
    now() + interval '24 hours'
  from recipients r
  on conflict (idempotency_key) do nothing;

  get diagnostics v_queued = row_count;
  return jsonb_build_object('queued', v_queued);
end;
$$;

create or replace function public.claim_notification_deliveries(
  p_worker_id uuid,
  p_limit integer default 50
)
returns table (
  delivery_id uuid,
  alert_id uuid,
  recipient_user_id uuid,
  device_token_id uuid,
  fcm_token text,
  event_type text,
  title text,
  body text,
  data jsonb,
  attempt_count integer
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_worker_id is null or p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'Invalid notification claim arguments' using errcode = '22023';
  end if;

  update public.notification_deliveries nd
  set status = case when nd.attempt_count >= 5 then 'dead' else 'queued' end,
      next_attempt_at = now(),
      locked_at = null,
      locked_by = null,
      last_error_code = coalesce(last_error_code, 'STALE_WORKER_LOCK'),
      last_error = coalesce(last_error, 'Previous worker did not finish the delivery.')
  where status = 'sending'
    and locked_at < now() - interval '5 minutes';

  update public.notification_deliveries nd
  set status = 'cancelled',
      locked_at = null,
      locked_by = null,
      last_error_code = 'TOKEN_UNAVAILABLE',
      last_error = 'Recipient device token is no longer active.'
  where nd.status in ('queued', 'failed')
    and (
      nd.expires_at <= now()
      or not exists (
        select 1
        from public.device_tokens dt
        join public.citizen_devices cd on cd.device_uuid = dt.device_uuid
        where dt.id = nd.device_token_id
          and dt.is_active = true
          and cd.revoked_at is null
      )
    );

  return query
  with candidates as (
    select nd.id
    from public.notification_deliveries nd
    join public.device_tokens dt on dt.id = nd.device_token_id and dt.is_active = true
    join public.citizen_devices cd on cd.device_uuid = dt.device_uuid and cd.revoked_at is null
    where nd.status in ('queued', 'failed')
      and nd.next_attempt_at <= now()
      and nd.attempt_count < 5
      and (nd.expires_at is null or nd.expires_at > now())
    order by nd.next_attempt_at, nd.created_at
    limit p_limit
    for update of nd skip locked
  ),
  claimed as (
    update public.notification_deliveries nd
    set status = 'sending',
        attempt_count = nd.attempt_count + 1,
        locked_at = now(),
        locked_by = p_worker_id,
        updated_at = now()
    from candidates c
    where nd.id = c.id
    returning nd.*
  )
  select
    c.id, c.alert_id, c.recipient_user_id, c.device_token_id,
    dt.fcm_token, c.event_type, c.title, c.body, c.data, c.attempt_count
  from claimed c
  join public.device_tokens dt on dt.id = c.device_token_id
  where dt.is_active = true;
end;
$$;

create or replace function public.complete_notification_delivery(
  p_delivery_id uuid,
  p_worker_id uuid,
  p_provider_message_id text
)
returns boolean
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
  update public.notification_deliveries
  set status = 'accepted',
      provider_message_id = left(p_provider_message_id, 500),
      sent_at = now(),
      locked_at = null,
      locked_by = null,
      last_error = null,
      last_error_code = null,
      updated_at = now()
  where id = p_delivery_id and status = 'sending' and locked_by = p_worker_id;
  get diagnostics v_count = row_count;
  return v_count = 1;
end;
$$;

create or replace function public.fail_notification_delivery(
  p_delivery_id uuid,
  p_worker_id uuid,
  p_error_code text,
  p_error_message text,
  p_permanent boolean default false,
  p_invalid_token boolean default false
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_delivery public.notification_deliveries%rowtype;
  v_new_status text;
  v_retry_seconds integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  select * into v_delivery
  from public.notification_deliveries
  where id = p_delivery_id and status = 'sending' and locked_by = p_worker_id
  for update;
  if not found then return 'not_owned'; end if;

  if p_invalid_token and v_delivery.device_token_id is not null then
    update public.device_tokens
    set is_active = false,
        last_location = null,
        last_location_updated_at = null
    where id = v_delivery.device_token_id;
  end if;

  v_new_status := case
    when p_invalid_token then 'cancelled'
    when p_permanent or v_delivery.attempt_count >= 5 then 'dead'
    else 'failed'
  end;

  v_retry_seconds := case v_delivery.attempt_count
    when 1 then 30
    when 2 then 120
    when 3 then 600
    when 4 then 1800
    else 1800
  end;

  update public.notification_deliveries
  set status = v_new_status,
      next_attempt_at = now() + make_interval(secs => v_retry_seconds),
      last_error_code = left(coalesce(p_error_code, 'UNKNOWN'), 120),
      last_error = left(regexp_replace(coalesce(p_error_message, 'Notification delivery failed.'), '[\r\n\t]+', ' ', 'g'), 500),
      locked_at = null,
      locked_by = null,
      updated_at = now()
  where id = p_delivery_id;

  return v_new_status;
end;
$$;

-- All operational functions are private to the service role.
revoke all on function public.register_device_token(uuid,uuid,text,text,double precision,double precision)
  from public, anon, authenticated;
revoke all on function public.update_device_location(uuid,uuid,double precision,double precision)
  from public, anon, authenticated;
revoke all on function public.set_device_token_state(uuid,uuid,text)
  from public, anon, authenticated;
revoke all on function public.enqueue_alert_notifications(uuid,text,uuid)
  from public, anon, authenticated;
revoke all on function public.create_chat_message(uuid,uuid,text)
  from public, anon, authenticated;
revoke all on function public.enqueue_chat_message_notifications(uuid)
  from public, anon, authenticated;
revoke all on function public.claim_notification_deliveries(uuid,integer)
  from public, anon, authenticated;
revoke all on function public.complete_notification_delivery(uuid,uuid,text)
  from public, anon, authenticated;
revoke all on function public.fail_notification_delivery(uuid,uuid,text,text,boolean,boolean)
  from public, anon, authenticated;

grant execute on function public.register_device_token(uuid,uuid,text,text,double precision,double precision)
  to service_role;
grant execute on function public.update_device_location(uuid,uuid,double precision,double precision)
  to service_role;
grant execute on function public.set_device_token_state(uuid,uuid,text)
  to service_role;
grant execute on function public.enqueue_alert_notifications(uuid,text,uuid)
  to service_role;
grant execute on function public.create_chat_message(uuid,uuid,text)
  to service_role;
grant execute on function public.enqueue_chat_message_notifications(uuid)
  to service_role;
grant execute on function public.claim_notification_deliveries(uuid,integer)
  to service_role;
grant execute on function public.complete_notification_delivery(uuid,uuid,text)
  to service_role;
grant execute on function public.fail_notification_delivery(uuid,uuid,text,text,boolean,boolean)
  to service_role;

comment on table public.notification_deliveries is
  'Private, idempotent notification outbox. Only service-role workers can claim or mutate deliveries.';
comment on column public.device_tokens.last_location_updated_at is
  'Timestamp of the most recent device location refresh used for nearby notification targeting.';
