-- Phase 25: source-backed, human-reviewed safety bulletins.
-- No automated model or unverified feed may publish emergency information.

alter table public.notification_deliveries
  drop constraint if exists notification_deliveries_event_type_check;
alter table public.notification_deliveries
  add constraint notification_deliveries_event_type_check
  check (event_type in (
    'alert_created', 'guardian_assigned', 'alert_updated',
    'alert_cancelled', 'alert_resolved', 'guardian_status_updated',
    'private_message', 'safety_bulletin'
  ));

create table public.safety_bulletins (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references auth.users(id) on delete restrict,
  reviewed_by uuid references auth.users(id) on delete set null,
  status text not null default 'draft' check (status in ('draft', 'published', 'withdrawn', 'expired')),
  category text not null check (category in ('verified_incident', 'road_closure', 'environmental_hazard', 'emergency_information')),
  severity text not null default 'medium' check (severity in ('low', 'medium', 'high', 'critical')),
  title text not null,
  summary text not null,
  source_name text not null,
  source_url text not null,
  source_published_at timestamptz not null,
  area_label text not null,
  location extensions.geography(Point, 4326) not null,
  radius_m integer not null default 5000 check (radius_m between 100 and 50000),
  published_at timestamptz,
  expires_at timestamptz not null,
  withdrawn_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint safety_bulletins_title_length check (char_length(btrim(title)) between 8 and 120),
  constraint safety_bulletins_summary_length check (char_length(btrim(summary)) between 20 and 1200),
  constraint safety_bulletins_source_name_length check (char_length(btrim(source_name)) between 2 and 160),
  constraint safety_bulletins_source_url_https check (source_url ~ '^https://[^[:space:]]+$' and char_length(source_url) <= 2048),
  constraint safety_bulletins_area_label_length check (char_length(btrim(area_label)) between 2 and 120),
  constraint safety_bulletins_expiry_after_source check (expires_at > source_published_at)
);

create index safety_bulletins_published_expiry_idx on public.safety_bulletins(status, expires_at, published_at desc);
create index safety_bulletins_location_gix on public.safety_bulletins using gist(location);
create index safety_bulletins_category_idx on public.safety_bulletins(category, severity, published_at desc);

alter table public.safety_bulletins enable row level security;
revoke all on public.safety_bulletins from public, anon, authenticated;
grant select on public.safety_bulletins to authenticated;

create policy safety_bulletins_read_published on public.safety_bulletins for select to authenticated
  using (status = 'published' and expires_at > now());

create trigger safety_bulletins_set_updated_at before update on public.safety_bulletins
for each row execute function public.set_updated_at();

create or replace function public.create_safety_bulletin(
  p_actor_user_id uuid, p_category text, p_severity text, p_title text, p_summary text,
  p_source_name text, p_source_url text, p_source_published_at timestamptz,
  p_area_label text, p_lat double precision, p_lng double precision,
  p_radius_m integer, p_expires_at timestamptz
)
returns jsonb language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare v_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_actor_user_id is null or not exists (
    select 1 from public.staff_members where user_id = p_actor_user_id and is_active = true and role = 'platform_admin'
  ) then raise exception 'Platform administrator required' using errcode = '42501'; end if;
  if p_category is null or p_category not in ('verified_incident', 'road_closure', 'environmental_hazard', 'emergency_information')
    or p_severity is null or p_severity not in ('low', 'medium', 'high', 'critical')
    or p_title is null or char_length(btrim(p_title)) not between 8 and 120
    or p_summary is null or char_length(btrim(p_summary)) not between 20 and 1200
    or p_source_name is null or char_length(btrim(p_source_name)) not between 2 and 160
    or p_source_url is null or p_source_url !~ '^https://[^[:space:]]+$' or char_length(p_source_url) > 2048
    or p_source_published_at is null or p_source_published_at > now() + interval '5 minutes'
    or p_source_published_at < now() - interval '30 days'
    or p_area_label is null or char_length(btrim(p_area_label)) not between 2 and 120
    or p_lat is null or p_lat < -90 or p_lat > 90
    or p_lng is null or p_lng < -180 or p_lng > 180
    or p_radius_m is null or p_radius_m not between 100 and 50000
    or p_expires_at is null or p_expires_at <= now()
    or p_expires_at > now() + interval '7 days'
    or p_expires_at <= p_source_published_at then
    raise exception 'Invalid safety bulletin fields' using errcode = '22023';
  end if;
  insert into public.safety_bulletins (
    created_by, category, severity, title, summary, source_name, source_url,
    source_published_at, area_label, location, radius_m, expires_at
  ) values (
    p_actor_user_id, p_category, p_severity, btrim(p_title), btrim(p_summary),
    btrim(p_source_name), p_source_url, p_source_published_at, btrim(p_area_label),
    extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography,
    p_radius_m, p_expires_at
  ) returning id into v_id;
  insert into public.audit_logs(actor_user_id, action, entity_type, entity_id, metadata)
  values (p_actor_user_id, 'safety_bulletin_drafted', 'safety_bulletin', v_id,
          jsonb_build_object('category', p_category, 'severity', p_severity));
  return jsonb_build_object('id', v_id, 'status', 'draft');
end;
$$;

create or replace function public.publish_safety_bulletin(p_bulletin_id uuid, p_actor_user_id uuid)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_bulletin public.safety_bulletins%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if p_actor_user_id is null or not exists (
    select 1 from public.staff_members where user_id = p_actor_user_id and is_active = true and role = 'platform_admin'
  ) then raise exception 'Platform administrator required' using errcode = '42501'; end if;
  select * into v_bulletin from public.safety_bulletins where id = p_bulletin_id for update;
  if not found then raise exception 'Safety bulletin not found' using errcode = 'P0002'; end if;
  if v_bulletin.status <> 'draft' then raise exception 'Only draft bulletins can be published' using errcode = '23514'; end if;
  if v_bulletin.expires_at <= now() or v_bulletin.source_published_at < now() - interval '30 days' then
    raise exception 'Bulletin source or expiry is no longer current' using errcode = '22023';
  end if;
  update public.safety_bulletins set status = 'published', reviewed_by = p_actor_user_id, published_at = now()
  where id = p_bulletin_id;
  insert into public.audit_logs(actor_user_id, action, entity_type, entity_id, metadata)
  values (p_actor_user_id, 'safety_bulletin_published', 'safety_bulletin', p_bulletin_id,
          jsonb_build_object('category', v_bulletin.category, 'severity', v_bulletin.severity, 'source_name', v_bulletin.source_name));
  return jsonb_build_object('id', p_bulletin_id, 'status', 'published');
end;
$$;

create or replace function public.withdraw_safety_bulletin(p_bulletin_id uuid, p_actor_user_id uuid, p_reason text default null)
returns jsonb language plpgsql security definer
set search_path = public, pg_temp
as $$
declare v_status text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  if p_actor_user_id is null or not exists (
    select 1 from public.staff_members where user_id = p_actor_user_id and is_active = true and role = 'platform_admin'
  ) then raise exception 'Platform administrator required' using errcode = '42501'; end if;
  if p_reason is not null and char_length(p_reason) > 500 then raise exception 'Invalid withdrawal reason' using errcode = '22023'; end if;
  update public.safety_bulletins set status = 'withdrawn', withdrawn_at = now(), reviewed_by = p_actor_user_id
  where id = p_bulletin_id and status = 'published' returning status into v_status;
  if not found then raise exception 'Published safety bulletin not found' using errcode = 'P0002'; end if;
  insert into public.audit_logs(actor_user_id, action, entity_type, entity_id, metadata)
  values (p_actor_user_id, 'safety_bulletin_withdrawn', 'safety_bulletin', p_bulletin_id,
          jsonb_build_object('reason', left(coalesce(p_reason, ''), 500)));
  return jsonb_build_object('id', p_bulletin_id, 'status', v_status);
end;
$$;

create or replace function public.list_safety_bulletins(p_lat double precision, p_lng double precision, p_limit integer default 30)
returns table (
  id uuid, category text, severity text, title text, summary text, source_name text,
  source_url text, source_published_at timestamptz, area_label text, radius_m integer,
  published_at timestamptz, expires_at timestamptz, distance_m double precision
)
language plpgsql stable security definer
set search_path = public, extensions, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'authenticated' then raise exception 'Authenticated session required' using errcode = '42501'; end if;
  if p_lat is null or p_lat < -90 or p_lat > 90 or p_lng is null or p_lng < -180 or p_lng > 180
    or p_limit is null or p_limit not between 1 and 50 then raise exception 'Invalid bulletin query' using errcode = '22023'; end if;
  return query
  select b.id, b.category, b.severity, b.title, b.summary, b.source_name, b.source_url,
    b.source_published_at, b.area_label, b.radius_m, b.published_at, b.expires_at,
    extensions.st_distance(b.location, extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography)
  from public.safety_bulletins b
  where b.status = 'published' and b.expires_at > now()
    and extensions.st_dwithin(b.location, extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography, b.radius_m)
  order by case b.severity when 'critical' then 1 when 'high' then 2 when 'medium' then 3 else 4 end,
    b.published_at desc
  limit p_limit;
end;
$$;

create or replace function public.enqueue_safety_bulletin_notifications(p_bulletin_id uuid)
returns jsonb language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare v_bulletin public.safety_bulletins%rowtype; v_queued integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into v_bulletin from public.safety_bulletins
  where id = p_bulletin_id and status = 'published' and expires_at > now();
  if not found then raise exception 'Published safety bulletin not found' using errcode = 'P0002'; end if;
  insert into public.notification_deliveries (
    alert_id, recipient_user_id, device_token_id, event_type, title, body, data,
    idempotency_key, status, next_attempt_at, expires_at
  )
  select null, dt.user_id, dt.id, 'safety_bulletin',
    case v_bulletin.severity when 'critical' then 'Critical local safety update' when 'high' then 'Important local safety update' else 'Local safety update' end,
    'A source-attributed safety update affects your selected area. Open Zenca for details.',
    jsonb_build_object(
      'bulletin_id', v_bulletin.id::text, 'event_type', 'safety_bulletin',
      'title', case when v_bulletin.severity = 'critical' then 'Critical local safety update' when v_bulletin.severity = 'high' then 'Important local safety update' else 'Local safety update' end,
      'body', 'A source-attributed safety update affects your selected area. Open Zenca for details.',
      'url', '/safety'
    ),
    'safety-bulletin:' || v_bulletin.id::text || ':' || dt.id::text,
    'queued', now(), least(v_bulletin.expires_at, now() + interval '24 hours')
  from public.device_tokens dt
  join public.citizen_devices cd on cd.device_uuid = dt.device_uuid and cd.user_id = dt.user_id
  where dt.is_active = true and cd.revoked_at is null and dt.last_location is not null
    and dt.last_location_updated_at >= now() - interval '10 minutes'
    and extensions.st_dwithin(dt.last_location, v_bulletin.location, v_bulletin.radius_m)
  on conflict (idempotency_key) do nothing;
  get diagnostics v_queued = row_count;
  return jsonb_build_object('queued', v_queued, 'bulletin_id', p_bulletin_id);
end;
$$;

revoke all on function public.create_safety_bulletin(uuid,text,text,text,text,text,text,timestamptz,text,double precision,double precision,integer,timestamptz) from public, anon, authenticated;
revoke all on function public.publish_safety_bulletin(uuid,uuid) from public, anon, authenticated;
revoke all on function public.withdraw_safety_bulletin(uuid,uuid,text) from public, anon, authenticated;
revoke all on function public.enqueue_safety_bulletin_notifications(uuid) from public, anon, authenticated;
revoke all on function public.list_safety_bulletins(double precision,double precision,integer) from public, anon;
grant execute on function public.create_safety_bulletin(uuid,text,text,text,text,text,text,timestamptz,text,double precision,double precision,integer,timestamptz) to service_role;
grant execute on function public.publish_safety_bulletin(uuid,uuid) to service_role;
grant execute on function public.withdraw_safety_bulletin(uuid,uuid,text) to service_role;
grant execute on function public.enqueue_safety_bulletin_notifications(uuid) to service_role;
grant execute on function public.list_safety_bulletins(double precision,double precision,integer) to authenticated;

comment on table public.safety_bulletins is
  'Human-reviewed, source-attributed local safety notices. Only active platform administrators can draft, publish or withdraw; users can read current notices within the published radius.';
