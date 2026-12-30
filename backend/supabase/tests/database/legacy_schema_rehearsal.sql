-- Phase 39: local-only synthetic legacy migration rehearsal.
-- Runs inside a transaction against the disposable Supabase CI database.
-- No production rows, credentials, real contacts, or provider integrations are used.
begin;

create temporary table legacy_alerts (
  id uuid primary key,
  device_uuid text not null,
  message text not null,
  created_at timestamptz not null
) on commit drop;

insert into legacy_alerts (id, device_uuid, message, created_at)
select
  md5('zenca-phase39-alert-' || n)::uuid,
  case when n = 1
    then '00000000-0000-4000-8000-000000000001'
    else 'legacy-device-' || lpad(n::text, 3, '0')
  end,
  'Synthetic fixture alert ' || n,
  timestamptz '2026-01-01 00:00:00+00' + (n * interval '1 minute')
from generate_series(1, 42) as n;

create temporary table legacy_contacts (
  id uuid primary key,
  device_uuid text not null,
  name text not null,
  phone text not null
) on commit drop;

insert into legacy_contacts values
  (md5('zenca-phase39-contact-1')::uuid, 'legacy-device-001', 'Synthetic Contact One', '+10000000001'),
  (md5('zenca-phase39-contact-2')::uuid, 'legacy-device-002', 'Synthetic Contact Two', '+10000000002');

create temporary table legacy_guardian_applications (
  id uuid primary key,
  device_uuid text not null,
  full_name text not null,
  phone text not null
) on commit drop;

insert into legacy_guardian_applications values
  (md5('zenca-phase39-guardian-application')::uuid, 'legacy-device-003', 'Synthetic Guardian', '+10000000003');

create temporary table alert_snapshot on commit drop as
select id, device_uuid, message, created_at from legacy_alerts;

-- Model the safe additive identity bridge: ownership remains nullable.
alter table legacy_alerts add column user_id uuid;
alter table legacy_contacts add column user_id uuid;
alter table legacy_guardian_applications add column user_id uuid;

do $$
begin
  if (select count(*) from legacy_alerts) <> 42 then
    raise exception 'Expected all 42 synthetic legacy alerts to survive';
  end if;
  if exists (select 1 from legacy_alerts where user_id is not null) then
    raise exception 'Legacy alerts must remain unclaimed';
  end if;
  if exists (select 1 from legacy_contacts where user_id is not null) then
    raise exception 'Legacy contacts must remain unclaimed';
  end if;
  if exists (select 1 from legacy_guardian_applications where user_id is not null) then
    raise exception 'Legacy guardian applications must remain unclaimed';
  end if;
  if exists (
    select 1
    from alert_snapshot s
    full join legacy_alerts a using (id)
    where s.id is null or a.id is null
       or s.device_uuid is distinct from a.device_uuid
       or s.message is distinct from a.message
       or s.created_at is distinct from a.created_at
  ) then
    raise exception 'Legacy alert identity/content changed during additive bridge';
  end if;
end;
$$;

-- A UUID-shaped legacy device identifier must not be claimable by a new account.
create temporary table legacy_device_identifiers (
  device_uuid text primary key
) on commit drop;

insert into legacy_device_identifiers
select device_uuid from legacy_alerts
union
select device_uuid from legacy_contacts
union
select device_uuid from legacy_guardian_applications;

create temporary table rehearsal_citizen_devices (
  device_uuid uuid primary key,
  user_id uuid not null
) on commit drop;

create function pg_temp.prevent_legacy_device_claim()
returns trigger
language plpgsql
as $function$
begin
  if exists (
    select 1 from legacy_device_identifiers l
    where l.device_uuid = new.device_uuid::text
  ) then
    raise exception 'Legacy device identity cannot be claimed automatically'
      using errcode = '23514';
  end if;
  return new;
end;
$function$;

create trigger prevent_legacy_device_claim
before insert on rehearsal_citizen_devices
for each row execute function pg_temp.prevent_legacy_device_claim();

do $$
begin
  begin
    insert into rehearsal_citizen_devices values (
      '00000000-0000-4000-8000-000000000001',
      '10000000-0000-4000-8000-000000000001'
    );
    raise exception 'Expected legacy device claim to be rejected';
  exception when check_violation then
    null;
  end;

  insert into rehearsal_citizen_devices values (
    '20000000-0000-4000-8000-000000000002',
    '10000000-0000-4000-8000-000000000002'
  );

  if (select count(*) from rehearsal_citizen_devices) <> 1 then
    raise exception 'New, unrelated device registration should be allowed';
  end if;
end;
$$;

rollback;
