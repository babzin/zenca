-- Zenca Phase 2: secure database and backend foundation
-- Apply with Supabase CLI: supabase db push
-- This migration is intentionally deny-by-default. Application services must be
-- updated in later phases to bind records to auth.uid() and use server operations.

create extension if not exists pgcrypto with schema extensions;
create extension if not exists postgis with schema extensions;

-- ---------------------------------------------------------------------------
-- Core identity and device ownership
-- ---------------------------------------------------------------------------

create table if not exists public.citizen_devices (
  device_uuid uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  label text,
  platform text check (platform is null or platform in ('web', 'android', 'ios', 'other')),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz,
  constraint citizen_devices_label_length check (label is null or char_length(label) <= 80),
  constraint citizen_devices_device_user_unique unique (device_uuid, user_id)
);

create index if not exists citizen_devices_user_id_idx
  on public.citizen_devices(user_id);

create table if not exists public.device_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  device_uuid uuid not null,
  fcm_token text not null,
  platform text check (platform is null or platform in ('web', 'android', 'ios', 'other')),
  last_location extensions.geography(Point, 4326),
  is_active boolean not null default true,
  token_updated_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint device_tokens_token_length check (char_length(fcm_token) between 20 and 4096),
  constraint device_tokens_device_unique unique (device_uuid),
  constraint device_tokens_fcm_token_unique unique (fcm_token),
  constraint device_tokens_owner_fk foreign key (device_uuid, user_id)
    references public.citizen_devices(device_uuid, user_id) on delete cascade
);

create index if not exists device_tokens_user_id_idx
  on public.device_tokens(user_id);
create index if not exists device_tokens_location_gix
  on public.device_tokens using gist(last_location);

-- ---------------------------------------------------------------------------
-- Alerts and trusted contacts
-- ---------------------------------------------------------------------------

create table if not exists public.alerts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  device_uuid uuid not null,
  text text,
  category text not null default 'other'
    check (category in ('kidnapping', 'banditry', 'terrorism', 'accident', 'other')),
  location extensions.geography(Point, 4326) not null,
  photo_url text,
  audio_url text,
  is_guardian_alert boolean not null default true,
  alert_status text not null default 'pending'
    check (alert_status in ('pending', 'active', 'en_route', 'resolved', 'cancelled', 'expired')),
  deleted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint alerts_device_owner_fk foreign key (device_uuid, user_id)
    references public.citizen_devices(device_uuid, user_id) on delete restrict,
  constraint alerts_text_length check (text is null or char_length(text) <= 2000),
  constraint alerts_photo_url_length check (photo_url is null or char_length(photo_url) <= 2048),
  constraint alerts_audio_url_length check (audio_url is null or char_length(audio_url) <= 2048)
);

create index if not exists alerts_user_id_created_at_idx
  on public.alerts(user_id, created_at desc);
create index if not exists alerts_status_created_at_idx
  on public.alerts(alert_status, created_at desc)
  where deleted = false;
create index if not exists alerts_location_gix
  on public.alerts using gist(location);

create table if not exists public.trusted_contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  device_uuid uuid not null,
  name text not null,
  phone text not null,
  relationship text,
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint trusted_contacts_device_owner_fk foreign key (device_uuid, user_id)
    references public.citizen_devices(device_uuid, user_id) on delete restrict,
  constraint trusted_contacts_name_length check (char_length(name) between 1 and 120),
  constraint trusted_contacts_phone_length check (char_length(phone) between 5 and 32),
  constraint trusted_contacts_relationship_length check (relationship is null or char_length(relationship) <= 80)
);

create index if not exists trusted_contacts_user_id_idx
  on public.trusted_contacts(user_id);

-- ---------------------------------------------------------------------------
-- Guardian applications and verified guardian records
-- Sensitive national identifiers (NIN/BVN) are deliberately NOT stored in
-- this general application table. A future verified workflow must use a
-- dedicated protected store/provider and an explicit retention policy.
-- ---------------------------------------------------------------------------

create table if not exists public.guardian_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  device_uuid uuid not null,
  full_name text not null,
  phone text not null,
  email text,
  certification text not null default 'other',
  certification_id text,
  insurance_provider text,
  insurance_policy text,
  ref1_name text,
  ref1_phone text,
  ref2_name text,
  ref2_phone text,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'withdrawn')),
  reviewer_user_id uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  review_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint guardian_applications_device_owner_fk foreign key (device_uuid, user_id)
    references public.citizen_devices(device_uuid, user_id) on delete restrict,
  constraint guardian_applications_full_name_length check (char_length(full_name) between 1 and 160),
  constraint guardian_applications_phone_length check (char_length(phone) between 5 and 32),
  constraint guardian_applications_email_length check (email is null or char_length(email) <= 254),
  constraint guardian_applications_review_notes_length check (review_notes is null or char_length(review_notes) <= 2000)
);

create unique index if not exists guardian_applications_one_pending_per_user_idx
  on public.guardian_applications(user_id)
  where status = 'pending';
create index if not exists guardian_applications_status_created_at_idx
  on public.guardian_applications(status, created_at desc);

create table if not exists public.guardians (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  device_uuid uuid not null unique,
  full_name text not null,
  phone text not null,
  email text,
  certification text,
  certification_id text,
  insurance_provider text,
  insurance_policy text,
  is_verified boolean not null default false,
  is_available boolean not null default false,
  reputation_score numeric(5,2) not null default 0
    check (reputation_score >= 0 and reputation_score <= 100),
  last_active timestamptz,
  last_location extensions.geography(Point, 4326),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint guardians_device_owner_fk foreign key (device_uuid, user_id)
    references public.citizen_devices(device_uuid, user_id) on delete restrict,
  constraint guardians_identity_device_unique unique (id, user_id, device_uuid),
  constraint guardians_full_name_length check (char_length(full_name) between 1 and 160),
  constraint guardians_phone_length check (char_length(phone) between 5 and 32)
);

create index if not exists guardians_available_verified_idx
  on public.guardians(is_available, last_active desc)
  where is_verified = true;
create index if not exists guardians_location_gix
  on public.guardians using gist(last_location);

-- ---------------------------------------------------------------------------
-- Guardian assignment, agencies, chat, operational records
-- ---------------------------------------------------------------------------

create table if not exists public.guardian_alerts (
  id uuid primary key default gen_random_uuid(),
  alert_id uuid not null references public.alerts(id) on delete cascade,
  guardian_id uuid not null,
  guardian_user_id uuid not null references auth.users(id) on delete cascade,
  guardian_device_uuid uuid not null,
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined', 'en_route', 'arrived', 'completed', 'cancelled', 'expired')),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  arrived_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint guardian_alerts_guardian_identity_fk
    foreign key (guardian_id, guardian_user_id, guardian_device_uuid)
    references public.guardians(id, user_id, device_uuid) on delete cascade,
  constraint guardian_alerts_one_assignment unique(alert_id, guardian_user_id)
);

create index if not exists guardian_alerts_guardian_created_idx
  on public.guardian_alerts(guardian_user_id, created_at desc);
create index if not exists guardian_alerts_alert_status_idx
  on public.guardian_alerts(alert_id, status);

create table if not exists public.agencies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  agency_type text not null default 'other',
  phone text,
  email text,
  address text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint agencies_name_length check (char_length(name) between 1 and 180)
);

create table if not exists public.agency_alerts (
  id uuid primary key default gen_random_uuid(),
  alert_id uuid not null references public.alerts(id) on delete cascade,
  agency_id uuid not null references public.agencies(id) on delete cascade,
  assigned_by uuid references auth.users(id) on delete set null,
  status text not null default 'assigned'
    check (status in ('assigned', 'acknowledged', 'responding', 'resolved', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint agency_alerts_one_assignment unique (alert_id, agency_id)
);

create index if not exists agency_alerts_agency_created_idx
  on public.agency_alerts(agency_id, created_at desc);
create index if not exists agency_alerts_alert_status_idx
  on public.agency_alerts(alert_id, status);

create table if not exists public.staff_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  agency_id uuid references public.agencies(id) on delete set null,
  role text not null check (role in ('agency_staff', 'agency_admin', 'platform_admin')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  alert_id uuid not null references public.alerts(id) on delete cascade,
  sender_user_id uuid not null references auth.users(id) on delete cascade,
  sender_type text not null check (sender_type in ('citizen', 'guardian', 'agency_staff', 'platform_admin')),
  message text not null,
  created_at timestamptz not null default now(),
  constraint chat_messages_length check (char_length(message) between 1 and 4000)
);

create index if not exists chat_messages_alert_created_idx
  on public.chat_messages(alert_id, created_at);

create table if not exists public.notification_deliveries (
  id uuid primary key default gen_random_uuid(),
  alert_id uuid references public.alerts(id) on delete set null,
  recipient_user_id uuid references auth.users(id) on delete set null,
  device_token_id uuid references public.device_tokens(id) on delete set null,
  provider_message_id text,
  status text not null default 'queued'
    check (status in ('queued', 'sending', 'accepted', 'failed', 'cancelled')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz
);

create index if not exists notification_deliveries_status_created_idx
  on public.notification_deliveries(status, created_at)
  where status in ('queued', 'failed');

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint audit_logs_metadata_size check (pg_column_size(metadata) <= 8192),
  constraint audit_logs_action_length check (char_length(action) between 1 and 120),
  constraint audit_logs_entity_type_length check (char_length(entity_type) between 1 and 120)
);

create index if not exists audit_logs_entity_idx
  on public.audit_logs(entity_type, entity_id, created_at desc);
create index if not exists audit_logs_actor_idx
  on public.audit_logs(actor_user_id, created_at desc);

create table if not exists public.error_logs (
  id uuid primary key default gen_random_uuid(),
  service text not null,
  error_message text not null,
  alert_id uuid references public.alerts(id) on delete set null,
  device_uuid uuid,
  stack_trace text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint error_logs_message_length check (char_length(error_message) <= 4000),
  constraint error_logs_stack_length check (stack_trace is null or char_length(stack_trace) <= 12000),
  constraint error_logs_metadata_size check (pg_column_size(metadata) <= 8192)
);

create index if not exists error_logs_created_at_idx
  on public.error_logs(created_at desc);

-- ---------------------------------------------------------------------------
-- Shared trigger and authorization helpers
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.has_staff_role(required_roles text[])
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.staff_members sm
    where sm.user_id = (select auth.uid())
      and sm.is_active = true
      and sm.role = any(required_roles)
  );
$$;

revoke all on function public.has_staff_role(text[]) from public, anon;
grant execute on function public.has_staff_role(text[]) to authenticated;

create trigger alerts_set_updated_at
before update on public.alerts
for each row execute function public.set_updated_at();

create trigger trusted_contacts_set_updated_at
before update on public.trusted_contacts
for each row execute function public.set_updated_at();

create trigger guardian_applications_set_updated_at
before update on public.guardian_applications
for each row execute function public.set_updated_at();

create trigger guardians_set_updated_at
before update on public.guardians
for each row execute function public.set_updated_at();

create trigger guardian_alerts_set_updated_at
before update on public.guardian_alerts
for each row execute function public.set_updated_at();

create trigger agencies_set_updated_at
before update on public.agencies
for each row execute function public.set_updated_at();

create trigger agency_alerts_set_updated_at
before update on public.agency_alerts
for each row execute function public.set_updated_at();

create trigger staff_members_set_updated_at
before update on public.staff_members
for each row execute function public.set_updated_at();

create trigger notification_deliveries_set_updated_at
before update on public.notification_deliveries
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Row-level security: private by default, explicit owner/participant access
-- ---------------------------------------------------------------------------

alter table public.citizen_devices enable row level security;
alter table public.device_tokens enable row level security;
alter table public.alerts enable row level security;
alter table public.trusted_contacts enable row level security;
alter table public.guardian_applications enable row level security;
alter table public.guardians enable row level security;
alter table public.guardian_alerts enable row level security;
alter table public.agencies enable row level security;
alter table public.agency_alerts enable row level security;
alter table public.staff_members enable row level security;
alter table public.chat_messages enable row level security;
alter table public.notification_deliveries enable row level security;
alter table public.audit_logs enable row level security;
alter table public.error_logs enable row level security;

create policy citizen_devices_select_own
  on public.citizen_devices for select to authenticated
  using (user_id = (select auth.uid()));

create policy alerts_select_own
  on public.alerts for select to authenticated
  using (user_id = (select auth.uid()));

create policy alerts_insert_own_pending
  on public.alerts for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and alert_status = 'pending'
    and deleted = false
  );

create policy alerts_update_own
  on public.alerts for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy trusted_contacts_select_own
  on public.trusted_contacts for select to authenticated
  using (user_id = (select auth.uid()));

create policy trusted_contacts_insert_own
  on public.trusted_contacts for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy trusted_contacts_update_own
  on public.trusted_contacts for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy trusted_contacts_delete_own
  on public.trusted_contacts for delete to authenticated
  using (user_id = (select auth.uid()));

create policy guardian_applications_select_own
  on public.guardian_applications for select to authenticated
  using (user_id = (select auth.uid()));

create policy guardian_applications_insert_own
  on public.guardian_applications for insert to authenticated
  with check (user_id = (select auth.uid()) and status = 'pending');

create policy guardians_select_own
  on public.guardians for select to authenticated
  using (user_id = (select auth.uid()));

create policy guardian_alerts_select_participant
  on public.guardian_alerts for select to authenticated
  using (
    guardian_user_id = (select auth.uid())
    or exists (
      select 1 from public.alerts a
      where a.id = guardian_alerts.alert_id
        and a.user_id = (select auth.uid())
    )
  );

create policy agencies_select_active
  on public.agencies for select to authenticated
  using (is_active = true);

create policy agency_alerts_select_assigned_staff
  on public.agency_alerts for select to authenticated
  using (
    (select public.has_staff_role(array['platform_admin']))
    or exists (
      select 1 from public.staff_members sm
      where sm.user_id = (select auth.uid())
        and sm.is_active = true
        and sm.agency_id = agency_alerts.agency_id
        and sm.role in ('agency_staff', 'agency_admin')
    )
  );

create policy staff_members_select_self
  on public.staff_members for select to authenticated
  using (user_id = (select auth.uid()));

create policy chat_messages_select_participant
  on public.chat_messages for select to authenticated
  using (
    exists (
      select 1 from public.alerts a
      where a.id = chat_messages.alert_id
        and a.user_id = (select auth.uid())
    )
    or exists (
      select 1 from public.guardian_alerts ga
      where ga.alert_id = chat_messages.alert_id
        and ga.guardian_user_id = (select auth.uid())
        and ga.status in ('accepted', 'en_route', 'arrived', 'completed')
    )
    or (select public.has_staff_role(array['platform_admin']))
    or exists (
      select 1
      from public.agency_alerts aa
      join public.staff_members sm on sm.agency_id = aa.agency_id
      where aa.alert_id = chat_messages.alert_id
        and sm.user_id = (select auth.uid())
        and sm.is_active = true
        and sm.role in ('agency_staff', 'agency_admin')
    )
  );

-- No client-facing policies are intentionally created for device tokens,
-- guardian writes, assignments, staff provisioning, notifications, audit logs
-- or operational error logs. Trusted Edge Functions/service-role operations
-- will own those transitions in subsequent phases.

-- Remove any permissive default grants for the roles used by browser clients.
-- Only the explicit column/table grants below are reintroduced.
revoke all on public.citizen_devices, public.device_tokens, public.alerts,
  public.trusted_contacts, public.guardian_applications, public.guardians,
  public.guardian_alerts, public.agencies, public.agency_alerts, public.staff_members,
  public.chat_messages, public.notification_deliveries, public.audit_logs,
  public.error_logs from anon, authenticated;

-- The service role is used only by trusted Edge Functions and deployment tooling.
grant all on public.citizen_devices, public.device_tokens, public.alerts,
  public.trusted_contacts, public.guardian_applications, public.guardians,
  public.guardian_alerts, public.agencies, public.agency_alerts, public.staff_members,
  public.chat_messages, public.notification_deliveries, public.audit_logs,
  public.error_logs to service_role;

-- Table grants are intentionally narrower than the underlying table schema.
grant select on public.citizen_devices to authenticated;
grant select on public.alerts to authenticated;
grant insert (device_uuid, text, category, location, photo_url, audio_url, is_guardian_alert)
  on public.alerts to authenticated;
grant update (text, deleted) on public.alerts to authenticated;

grant select on public.trusted_contacts to authenticated;
grant insert (device_uuid, name, phone, relationship, is_primary)
  on public.trusted_contacts to authenticated;
grant update (name, phone, relationship, is_primary)
  on public.trusted_contacts to authenticated;
grant delete on public.trusted_contacts to authenticated;

grant select on public.guardian_applications to authenticated;
grant insert (
  device_uuid, full_name, phone, email, certification, certification_id,
  insurance_provider, insurance_policy, ref1_name, ref1_phone, ref2_name, ref2_phone
) on public.guardian_applications to authenticated;

grant select on public.guardians to authenticated;
grant select on public.guardian_alerts to authenticated;
grant select on public.agencies to authenticated;
grant select on public.agency_alerts to authenticated;
grant select on public.staff_members to authenticated;
grant select on public.chat_messages to authenticated;

-- Do not expose privileged operational tables or mutation functions to clients.
revoke all on public.device_tokens, public.notification_deliveries, public.audit_logs, public.error_logs
  from anon, authenticated;
revoke insert, update, delete on public.citizen_devices, public.guardians,
  public.guardian_alerts, public.agencies, public.agency_alerts, public.staff_members, public.chat_messages
  from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Geospatial functions
-- ---------------------------------------------------------------------------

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

create or replace function public.devices_within_radius(
  alert_lat double precision,
  alert_lng double precision,
  radius_m double precision,
  exclude_device_uuid uuid
)
returns table (
  device_uuid uuid,
  fcm_token text
)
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
    and extensions.st_dwithin(
      dt.last_location,
      extensions.st_setsrid(extensions.st_makepoint(alert_lng, alert_lat), 4326)::extensions.geography,
      radius_m
    );
end;
$$;

revoke all on function public.devices_within_radius(double precision, double precision, double precision, uuid)
  from public, anon, authenticated;
grant execute on function public.devices_within_radius(double precision, double precision, double precision, uuid)
  to service_role;

comment on table public.alerts is
  'Citizen-submitted emergency alerts. Exact coordinates are private; nearby_alerts returns a snapped location.';
comment on table public.guardian_applications is
  'Guardian application metadata. Do not add NIN/BVN plaintext columns; use a separately protected verification flow if justified.';
comment on table public.device_tokens is
  'Private FCM destinations. Never expose tokens to browser clients or accept arbitrary recipient tokens.';
comment on table public.staff_members is
  'Staff roles are provisioned only by trusted administrators; clients have no insert/update/delete grants.';
