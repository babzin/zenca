-- Phase 28: durable, consent-gated trusted-contact emergency dispatch outbox.
-- This migration queues only. It does not send SMS/WhatsApp or imply delivery.

create table if not exists public.trusted_contact_alert_deliveries (
  id uuid primary key default gen_random_uuid(),
  alert_id uuid not null references public.alerts(id) on delete cascade,
  owner_user_id uuid not null references auth.users(id) on delete cascade,
  trusted_contact_id uuid not null,
  channel text not null check (channel in ('sms', 'whatsapp')),
  phone_e164_snapshot text not null
    check (phone_e164_snapshot ~ '^[+][1-9][0-9]{7,14}$'),
  status text not null default 'pending'
    check (status in ('pending', 'sending', 'accepted', 'delivered', 'failed', 'cancelled')),
  attempt_count integer not null default 0 check (attempt_count between 0 and 5),
  available_at timestamptz not null default now(),
  locked_at timestamptz,
  locked_by uuid,
  provider_message_id_hash text
    check (provider_message_id_hash is null or provider_message_id_hash ~ '^[0-9a-f]{64}$'),
  provider_status text,
  last_error_code text
    check (last_error_code is null or last_error_code ~ '^[A-Z0-9_]{1,48}$'),
  accepted_at timestamptz,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint trusted_contact_alert_delivery_contact_fk
    foreign key (trusted_contact_id, owner_user_id)
    references public.trusted_contacts(id, user_id) on delete cascade,
  constraint trusted_contact_alert_delivery_unique
    unique (alert_id, trusted_contact_id, channel),
  constraint trusted_contact_alert_delivery_lock
    check ((status = 'sending' and locked_at is not null and locked_by is not null)
      or (status <> 'sending' and locked_at is null and locked_by is null)),
  constraint trusted_contact_alert_delivery_timestamps
    check ((accepted_at is null or status in ('accepted', 'delivered'))
      and (delivered_at is null or status = 'delivered'))
);

create index if not exists trusted_contact_alert_deliveries_pending_idx
  on public.trusted_contact_alert_deliveries(available_at, created_at)
  where status in ('pending', 'sending');
create index if not exists trusted_contact_alert_deliveries_alert_idx
  on public.trusted_contact_alert_deliveries(alert_id, status);

alter table public.trusted_contact_alert_deliveries enable row level security;
revoke all on public.trusted_contact_alert_deliveries from public, anon, authenticated;
grant all on public.trusted_contact_alert_deliveries to service_role;

create or replace function public.enqueue_trusted_contact_alert_deliveries(p_alert_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  v_alert public.alerts%rowtype;
  v_inserted integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_alert_id is null then
    raise exception 'Alert identifier is required' using errcode = '22023';
  end if;

  select * into v_alert
  from public.alerts
  where id = p_alert_id and deleted = false
  for update;
  if not found then
    raise exception 'Alert not found' using errcode = 'P0002';
  end if;
  if v_alert.alert_status not in ('pending', 'active', 'en_route') then
    return jsonb_build_object('queued', 0, 'status', 'alert_not_open');
  end if;

  insert into public.trusted_contact_alert_deliveries (
    alert_id, owner_user_id, trusted_contact_id, channel, phone_e164_snapshot
  )
  select
    v_alert.id, tc.user_id, tc.id, channels.channel, tc.phone
  from public.trusted_contacts tc
  cross join (values ('sms'::text), ('whatsapp'::text)) as channels(channel)
  where tc.user_id = v_alert.user_id
    and tc.phone ~ '^[+][1-9][0-9]{7,14}$'
    and public.is_trusted_contact_channel_eligible(tc.id, channels.channel)
  on conflict (alert_id, trusted_contact_id, channel) do nothing;

  get diagnostics v_inserted = row_count;
  return jsonb_build_object('queued', v_inserted, 'status', 'queued');
end;
$$;

create or replace function public.claim_trusted_contact_alert_deliveries(
  p_worker_id uuid,
  p_limit integer default 20
)
returns table (
  delivery_id uuid,
  alert_id uuid,
  channel text,
  phone_e164 text,
  contact_name text,
  attempt_count integer
)
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_worker_id is null or p_limit is null or p_limit < 1 or p_limit > 50 then
    raise exception 'Invalid worker claim arguments' using errcode = '22023';
  end if;

  -- Recover abandoned worker leases after a process crash. The bounded attempt
  -- counter prevents a permanently stuck row from cycling forever.
  update public.trusted_contact_alert_deliveries as d
  set status = case when d.attempt_count >= 5 then 'failed' else 'pending' end,
      available_at = now(),
      locked_at = null,
      locked_by = null,
      last_error_code = 'WORKER_LEASE_EXPIRED',
      updated_at = now()
  where d.status = 'sending'
    and d.locked_at < now() - interval '5 minutes';

  -- Expired alerts and revoked/changed/unverified contacts must never be sent.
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
    set status = 'sending',
        attempt_count = d.attempt_count + 1,
        locked_at = now(),
        locked_by = p_worker_id,
        updated_at = now()
    from candidates c
    where d.id = c.id
    returning d.id, d.alert_id, d.trusted_contact_id, d.owner_user_id,
      d.channel, d.phone_e164_snapshot, d.attempt_count
  )
  select c.id, c.alert_id, c.channel, c.phone_e164_snapshot, tc.name, c.attempt_count
  from claimed c
  join public.trusted_contacts tc
    on tc.id = c.trusted_contact_id and tc.user_id = c.owner_user_id;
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
      locked_at = null,
      locked_by = null,
      last_error_code = null,
      updated_at = now()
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
  if v_updated = 0 then
    update public.trusted_contact_alert_deliveries
    set status = 'cancelled', locked_at = null, locked_by = null,
        last_error_code = 'NOT_ELIGIBLE', updated_at = now()
    where id = p_delivery_id and status = 'sending' and locked_by = p_worker_id;
  end if;
  return v_updated = 1;
end;
$$;

create or replace function public.fail_trusted_contact_alert_delivery(
  p_delivery_id uuid,
  p_worker_id uuid,
  p_error_code text,
  p_permanent boolean default false
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  v_delivery public.trusted_contact_alert_deliveries%rowtype;
  v_status text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_delivery_id is null or p_worker_id is null
     or p_error_code is null or p_error_code !~ '^[A-Z0-9_]{1,48}$' then
    raise exception 'Invalid delivery failure' using errcode = '22023';
  end if;

  select * into v_delivery
  from public.trusted_contact_alert_deliveries
  where id = p_delivery_id and status = 'sending' and locked_by = p_worker_id
  for update;
  if not found then return 'lock_not_owned'; end if;

  if not exists (
    select 1 from public.alerts a
    where a.id = v_delivery.alert_id and a.deleted = false
      and a.alert_status in ('pending', 'active', 'en_route')
  ) or not exists (
    select 1 from public.trusted_contacts tc
    where tc.id = v_delivery.trusted_contact_id
      and tc.user_id = v_delivery.owner_user_id
      and tc.phone = v_delivery.phone_e164_snapshot
      and public.is_trusted_contact_channel_eligible(tc.id, v_delivery.channel)
  ) then
    v_status := 'cancelled';
  elsif p_permanent or v_delivery.attempt_count >= 5 then
    v_status := 'failed';
  else
    v_status := 'pending';
  end if;

  update public.trusted_contact_alert_deliveries
  set status = v_status,
      available_at = case when v_status = 'pending'
        then now() + make_interval(secs => least(3600, 30 * power(2, greatest(attempt_count - 1, 0))::integer))
        else available_at end,
      locked_at = null,
      locked_by = null,
      last_error_code = p_error_code,
      updated_at = now()
  where id = p_delivery_id;
  return v_status;
end;
$$;

create or replace function public.cancel_trusted_contact_alert_deliveries_on_alert_close()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
begin
  if new.alert_status in ('resolved', 'cancelled', 'expired') then
    update public.trusted_contact_alert_deliveries
    set status = 'cancelled', locked_at = null, locked_by = null,
        last_error_code = 'ALERT_CLOSED', updated_at = now()
    where alert_id = new.id and status in ('pending', 'sending');
  end if;
  return new;
end;
$$;

drop trigger if exists cancel_trusted_contact_alert_deliveries_on_alert_close on public.alerts;
create trigger cancel_trusted_contact_alert_deliveries_on_alert_close
after update of alert_status on public.alerts
for each row
when (new.alert_status is distinct from old.alert_status)
execute function public.cancel_trusted_contact_alert_deliveries_on_alert_close();

revoke all on function public.enqueue_trusted_contact_alert_deliveries(uuid)
  from public, anon, authenticated;
revoke all on function public.claim_trusted_contact_alert_deliveries(uuid, integer)
  from public, anon, authenticated;
revoke all on function public.complete_trusted_contact_alert_delivery(uuid, uuid, text)
  from public, anon, authenticated;
revoke all on function public.fail_trusted_contact_alert_delivery(uuid, uuid, text, boolean)
  from public, anon, authenticated;
revoke all on function public.cancel_trusted_contact_alert_deliveries_on_alert_close()
  from public, anon, authenticated;

grant execute on function public.enqueue_trusted_contact_alert_deliveries(uuid) to service_role;
grant execute on function public.claim_trusted_contact_alert_deliveries(uuid, integer) to service_role;
grant execute on function public.complete_trusted_contact_alert_delivery(uuid, uuid, text) to service_role;
grant execute on function public.fail_trusted_contact_alert_delivery(uuid, uuid, text, boolean) to service_role;

comment on table public.trusted_contact_alert_deliveries is
  'Private SMS/WhatsApp emergency dispatch outbox. Queue rows contain no message body or raw provider identifiers; every claim rechecks active consent, current number and unexpired channel verification.';
