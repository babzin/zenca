-- Phase 29: Twilio SMS/WhatsApp delivery and authenticated status callbacks.
-- Provider acceptance and final delivery are separate states. Only hashes of
-- Twilio message SIDs are stored; message bodies and precise coordinates are not.

alter table public.trusted_contact_alert_deliveries
  drop constraint if exists trusted_contact_alert_delivery_timestamps;
alter table public.trusted_contact_alert_deliveries
  drop constraint if exists trusted_contact_alert_deliveries_timestamps;
alter table public.trusted_contact_alert_deliveries
  add constraint trusted_contact_alert_deliveries_timestamps
  check ((accepted_at is null or status in ('accepted', 'delivered', 'failed'))
    and (delivered_at is null or status = 'delivered'));

create unique index if not exists trusted_contact_alert_deliveries_provider_hash_uidx
  on public.trusted_contact_alert_deliveries(provider_message_id_hash)
  where provider_message_id_hash is not null;

create table if not exists public.trusted_contact_provider_status_events (
  provider_message_id_hash text primary key
    check (provider_message_id_hash ~ '^[0-9a-f]{64}$'),
  provider_status text not null
    check (provider_status in ('queued', 'sending', 'sent', 'delivered', 'failed', 'undelivered')),
  error_code text
    check (error_code is null or error_code ~ '^[A-Z0-9_]{1,48}$'),
  received_at timestamptz not null default now()
);
alter table public.trusted_contact_provider_status_events enable row level security;
revoke all on public.trusted_contact_provider_status_events from public, anon, authenticated;
grant all on public.trusted_contact_provider_status_events to service_role;

drop function if exists public.claim_trusted_contact_alert_deliveries(uuid, integer);
create function public.claim_trusted_contact_alert_deliveries(
  p_worker_id uuid,
  p_limit integer default 20
)
returns table (
  delivery_id uuid,
  alert_id uuid,
  channel text,
  phone_e164 text,
  contact_name text,
  attempt_count integer,
  owner_display_name text,
  alert_category text,
  alert_created_at timestamptz,
  map_url text
)
language plpgsql
security definer
set search_path = public, extensions, pg_temp
set row_security = off
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_worker_id is null or p_limit is null or p_limit < 1 or p_limit > 50 then
    raise exception 'Invalid worker claim arguments' using errcode = '22023';
  end if;

  update public.trusted_contact_alert_deliveries as d
  set status = case when d.attempt_count >= 5 then 'failed' else 'pending' end,
      available_at = now(), locked_at = null, locked_by = null,
      last_error_code = 'WORKER_LEASE_EXPIRED', updated_at = now()
  where d.status = 'sending'
    and d.locked_at < now() - interval '5 minutes';

  update public.trusted_contact_alert_deliveries d
  set status = 'cancelled', locked_at = null, locked_by = null,
      last_error_code = 'NOT_ELIGIBLE', updated_at = now()
  where d.status in ('pending', 'sending')
    and (
      not exists (
        select 1 from public.alerts a
        where a.id = d.alert_id and a.deleted = false
          and a.alert_status in ('pending', 'active', 'en_route')
      )
      or not exists (
        select 1 from public.trusted_contacts tc
        where tc.id = d.trusted_contact_id
          and tc.user_id = d.owner_user_id
          and tc.phone = d.phone_e164_snapshot
          and public.is_trusted_contact_channel_eligible(tc.id, d.channel)
      )
    );

  return query
  with candidates as (
    select d.id
    from public.trusted_contact_alert_deliveries d
    join public.alerts a on a.id = d.alert_id
    join public.trusted_contacts tc
      on tc.id = d.trusted_contact_id and tc.user_id = d.owner_user_id
    where d.status = 'pending'
      and d.available_at <= now()
      and a.deleted = false
      and a.alert_status in ('pending', 'active', 'en_route')
      and tc.phone = d.phone_e164_snapshot
      and public.is_trusted_contact_channel_eligible(tc.id, d.channel)
    order by d.available_at, d.created_at
    limit p_limit
    for update of d skip locked
  ),
  claimed as (
    update public.trusted_contact_alert_deliveries d
    set status = 'sending', attempt_count = d.attempt_count + 1,
        locked_at = now(), locked_by = p_worker_id, updated_at = now()
    from candidates c
    where d.id = c.id
    returning d.id, d.alert_id, d.trusted_contact_id, d.owner_user_id,
      d.channel, d.phone_e164_snapshot, d.attempt_count
  )
  select c.id, c.alert_id, c.channel, c.phone_e164_snapshot, tc.name,
    c.attempt_count,
    coalesce(
      nullif(u.raw_user_meta_data->>'full_name', ''),
      nullif(u.raw_user_meta_data->>'name', ''),
      'A Zenca user'
    ),
    a.category,
    a.created_at,
    format(
      'https://maps.google.com/?q=%s,%s',
      extensions.st_y(a.location::extensions.geometry),
      extensions.st_x(a.location::extensions.geometry)
    )
  from claimed c
  join public.trusted_contacts tc
    on tc.id = c.trusted_contact_id and tc.user_id = c.owner_user_id
  join public.alerts a on a.id = c.alert_id
  join auth.users u on u.id = c.owner_user_id;
end;
$$;

create or replace function public.complete_trusted_contact_alert_delivery(
  p_delivery_id uuid,
  p_worker_id uuid,
  p_provider_message_id_hash text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  v_updated integer;
  v_provider_status text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_delivery_id is null or p_worker_id is null
     or p_provider_message_id_hash is null
     or p_provider_message_id_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid provider acceptance evidence' using errcode = '22023';
  end if;

  update public.trusted_contact_alert_deliveries d
  set status = 'accepted',
      provider_message_id_hash = p_provider_message_id_hash,
      provider_status = 'accepted',
      accepted_at = now(),
      delivered_at = null,
      locked_at = null, locked_by = null, last_error_code = null, updated_at = now()
  where d.id = p_delivery_id
    and d.status = 'sending'
    and d.locked_by = p_worker_id
    and exists (
      select 1 from public.alerts a
      where a.id = d.alert_id and a.deleted = false
        and a.alert_status in ('pending', 'active', 'en_route')
    )
    and exists (
      select 1 from public.trusted_contacts tc
      where tc.id = d.trusted_contact_id
        and tc.user_id = d.owner_user_id
        and tc.phone = d.phone_e164_snapshot
        and public.is_trusted_contact_channel_eligible(tc.id, d.channel)
    );
  get diagnostics v_updated = row_count;
  if v_updated = 1 then
    -- The callback may have arrived before the REST response was persisted.
    -- Reconcile it after publishing the provider SID hash so concurrent callbacks
    -- either appear here or update this row immediately after this transaction.
    select e.provider_status into v_provider_status
    from public.trusted_contact_provider_status_events e
    where e.provider_message_id_hash = p_provider_message_id_hash;
    if v_provider_status = 'delivered' then
      update public.trusted_contact_alert_deliveries
      set status = 'delivered', provider_status = 'delivered',
          delivered_at = coalesce(delivered_at, now()), updated_at = now()
      where id = p_delivery_id and provider_message_id_hash = p_provider_message_id_hash;
    elsif v_provider_status in ('failed', 'undelivered') then
      update public.trusted_contact_alert_deliveries
      set status = 'failed', provider_status = v_provider_status,
          updated_at = now()
      where id = p_delivery_id and provider_message_id_hash = p_provider_message_id_hash;
    end if;
  end if;
  if v_updated = 0 then
    update public.trusted_contact_alert_deliveries
    set status = 'cancelled', locked_at = null, locked_by = null,
        last_error_code = 'NOT_ELIGIBLE', updated_at = now()
    where id = p_delivery_id and status = 'sending' and locked_by = p_worker_id;
  end if;
  return v_updated = 1;
end;
$$;

create or replace function public.record_trusted_contact_alert_delivery_status(
  p_provider_message_id_hash text,
  p_provider_status text,
  p_error_code text default null
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  v_updated integer;
  v_effective_status text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_provider_message_id_hash is null
     or p_provider_message_id_hash !~ '^[0-9a-f]{64}$'
     or p_provider_status is null
     or p_provider_status not in ('queued', 'sending', 'sent', 'delivered', 'failed', 'undelivered')
     or (p_error_code is not null and p_error_code !~ '^[A-Z0-9_]{1,48}$') then
    raise exception 'Invalid provider status event' using errcode = '22023';
  end if;

  insert into public.trusted_contact_provider_status_events (
    provider_message_id_hash, provider_status, error_code
  ) values (p_provider_message_id_hash, p_provider_status, p_error_code)
  on conflict (provider_message_id_hash) do update
    set provider_status = case
      when public.trusted_contact_provider_status_events.provider_status in ('delivered', 'failed', 'undelivered')
        then public.trusted_contact_provider_status_events.provider_status
      else excluded.provider_status
    end,
    error_code = coalesce(excluded.error_code, public.trusted_contact_provider_status_events.error_code),
    received_at = now();

  select e.provider_status into v_effective_status
  from public.trusted_contact_provider_status_events e
  where e.provider_message_id_hash = p_provider_message_id_hash;

  update public.trusted_contact_alert_deliveries d
  set provider_status = v_effective_status,
      status = case
        when v_effective_status = 'delivered' then 'delivered'
        when v_effective_status in ('failed', 'undelivered') then 'failed'
        else d.status
      end,
      delivered_at = case when v_effective_status = 'delivered' then coalesce(d.delivered_at, now()) else d.delivered_at end,
      last_error_code = case when p_error_code is not null then p_error_code else d.last_error_code end,
      updated_at = now()
  where d.provider_message_id_hash = p_provider_message_id_hash
    and d.status in ('accepted', 'delivered', 'failed');
  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$$;

revoke all on function public.claim_trusted_contact_alert_deliveries(uuid, integer) from public, anon, authenticated;
revoke all on function public.record_trusted_contact_alert_delivery_status(text, text, text) from public, anon, authenticated;
grant execute on function public.claim_trusted_contact_alert_deliveries(uuid, integer) to service_role;
grant execute on function public.record_trusted_contact_alert_delivery_status(text, text, text) to service_role;

comment on table public.trusted_contact_provider_status_events is
  'Private, deduplicated Twilio status callback events keyed by a hash of the provider message SID.';
