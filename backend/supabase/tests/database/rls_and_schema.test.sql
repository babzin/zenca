begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(47);

select has_table('public', 'citizen_devices', 'citizen device ownership table exists');
select has_table('public', 'device_tokens', 'private push token table exists');
select has_table('public', 'alerts', 'alerts table exists');
select has_table('public', 'trusted_contacts', 'trusted contacts table exists');
select has_table('public', 'guardian_applications', 'guardian applications table exists');
select has_table('public', 'guardian_invites', 'guardian invitation table exists');
select has_table('public', 'guardians', 'verified guardian table exists');
select has_table('public', 'guardian_alerts', 'guardian assignments table exists');
select has_table('public', 'agencies', 'agency directory table exists');
select has_table('public', 'agency_alerts', 'agency alert assignments table exists');
select has_table('public', 'staff_members', 'staff role table exists');
select has_table('public', 'chat_messages', 'chat table exists');
select has_table('public', 'notification_deliveries', 'notification delivery table exists');
select has_table('public', 'audit_logs', 'audit log table exists');

select ok(not has_any_column_privilege('authenticated', 'public.trusted_contacts', 'INSERT'),
  'clients cannot insert trusted contacts directly');
select ok(not has_any_column_privilege('authenticated', 'public.guardian_applications', 'INSERT'),
  'clients cannot submit guardian applications without an invitation workflow');
select ok(has_function_privilege('authenticated',
  'public.save_trusted_contact(uuid,uuid,text,text,text,boolean)', 'EXECUTE'),
  'authenticated users can save their own trusted contacts through the owner-bound RPC');

select ok((select relrowsecurity from pg_class where oid = 'public.alerts'::regclass),
  'alerts has row-level security enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.guardian_applications'::regclass),
  'guardian applications have row-level security enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.guardian_invites'::regclass),
  'guardian invitations have row-level security enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.guardians'::regclass),
  'guardian profiles have row-level security enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.device_tokens'::regclass),
  'device tokens have row-level security enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.staff_members'::regclass),
  'staff roles have row-level security enabled');

select ok((
  select count(*) = 15
  from pg_class c
  where c.relnamespace = 'public'::regnamespace
    and c.relkind = 'r'
    and c.relrowsecurity
    and c.relname = any(array[
      'citizen_devices', 'device_tokens', 'alerts', 'trusted_contacts',
      'guardian_applications', 'guardians', 'guardian_alerts', 'agencies', 'agency_alerts',
      'staff_members', 'chat_messages', 'notification_deliveries',
      'audit_logs', 'error_logs', 'guardian_invites'
    ])
), 'RLS is enabled on all 15 application and operational tables');

select ok(not exists (
  select 1
  from pg_class c
  where c.relnamespace = 'public'::regnamespace
    and c.relkind in ('r', 'p')
    and not c.relispartition
    and c.relrowsecurity = false
), 'every public application table, including future tables, has RLS enabled');

select ok(has_function_privilege('authenticated',
  'public.nearby_alerts(double precision,double precision,double precision,integer,integer)', 'EXECUTE'),
  'authenticated users can call the bounded nearby-alert RPC');
select ok(not has_function_privilege('authenticated',
  'public.devices_within_radius(double precision,double precision,double precision,uuid)', 'EXECUTE'),
  'authenticated users cannot call the private device-recipient RPC');

select ok(not has_table_privilege('anon', 'public.alerts', 'SELECT'),
  'anonymous database role cannot directly read alert records');
select ok(not has_table_privilege('authenticated', 'public.device_tokens', 'SELECT'),
  'authenticated clients cannot read FCM tokens');
select ok(not has_table_privilege('authenticated', 'public.guardians', 'UPDATE'),
  'authenticated clients cannot change guardian verification or availability fields');
select ok(has_table_privilege('service_role', 'public.device_tokens', 'SELECT'),
  'trusted backend service role can resolve private device tokens');

-- Two independent authenticated identities and owned device installations.
insert into auth.users (id, aud, role, email, encrypted_password)
values
  ('00000000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'phase2-user1@example.invalid', ''),
  ('00000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'phase2-user2@example.invalid', ''),
  ('00000000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'phase2-user3@example.invalid', '');

insert into public.citizen_devices (device_uuid, user_id, platform)
values
  ('00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000001', 'web'),
  ('00000000-0000-4000-8000-000000000012', '00000000-0000-4000-8000-000000000002', 'web'),
  ('00000000-0000-4000-8000-000000000013', '00000000-0000-4000-8000-000000000003', 'web');

insert into public.guardians (user_id, device_uuid, full_name, phone, is_verified)
values ('00000000-0000-4000-8000-000000000001',
        '00000000-0000-4000-8000-000000000011', 'Phase Two Guardian', '+2348000000001', true);

insert into public.staff_members (user_id, role)
values ('00000000-0000-4000-8000-000000000001', 'agency_staff');

-- Seed an application as the trusted database owner so RLS can be tested
-- without granting browser clients direct INSERT permission.
insert into public.guardian_applications (user_id, device_uuid, full_name, phone)
values ('00000000-0000-4000-8000-000000000001',
        '00000000-0000-4000-8000-000000000011', 'Applicant One', '+2348000000003');

insert into public.alerts (user_id, device_uuid, text, category, location)
values ('00000000-0000-4000-8000-000000000002',
        '00000000-0000-4000-8000-000000000012',
        'Assigned guardian test alert', 'other',
        extensions.st_setsrid(extensions.st_makepoint(3.5000, 6.6000), 4326)::extensions.geography);

insert into public.guardian_alerts (alert_id, guardian_id, guardian_user_id, guardian_device_uuid)
select a.id, g.id, g.user_id, g.device_uuid
from public.alerts a
cross join public.guardians g
where a.text = 'Assigned guardian test alert'
  and g.user_id = '00000000-0000-4000-8000-000000000001';

reset role;
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);

select public.create_emergency_alert(
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-4000-8000-000000000011',
  '00000000-0000-4000-8000-000000000021',
  'Owner-only test alert',
  'other',
  6.5244,
  3.3792,
  'high'
);

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

select throws_ok(
  $query$insert into public.alerts (device_uuid, text, category, location)
    values ('00000000-0000-4000-8000-000000000011', 'Direct insert attempt', 'other',
      extensions.st_setsrid(extensions.st_makepoint(3.3792, 6.5244), 4326)::extensions.geography)$query$,
  '42501',
  null,
  'browser clients must use the server-authoritative alert creation workflow'
);

select (public.save_trusted_contact(
  null,
  '00000000-0000-4000-8000-000000000011',
  'Private Contact',
  '+2348000000002',
  'family',
  false
)).id;

select is((select count(*)::integer from public.alerts
  where text = 'Owner-only test alert'), 1,
  'alert owner can read their own alert');
select is((select count(*)::integer from public.alerts
  where text = 'Assigned guardian test alert'), 1,
  'an assigned guardian can read the alert they are responsible for');
select is((select count(*)::integer from public.trusted_contacts), 1,
  'citizen can read their own trusted contacts');
select is((select count(*)::integer from public.guardian_applications), 1,
  'applicant can read their own application');
select is((select count(*)::integer from public.guardians), 1,
  'guardian can read their own verified profile');
select is((select count(*)::integer from public.staff_members), 1,
  'staff member can read their own role');

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000002', true);

select is((select count(*)::integer from public.alerts
  where text = 'Owner-only test alert'), 0,
  'another authenticated user cannot read the first user alert');
select is((select count(*)::integer from public.trusted_contacts), 0,
  'another authenticated user cannot read the first user contacts');
select is((select count(*)::integer from public.guardian_applications), 0,
  'another authenticated user cannot read the first user application');
select is((select count(*)::integer from public.guardians), 0,
  'another authenticated user cannot read the first user guardian profile');
select is((select count(*)::integer from public.staff_members), 0,
  'another authenticated user cannot read the first user staff role');

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000003', true);
select is((select count(*)::integer from public.alerts
  where text = 'Assigned guardian test alert'), 0,
  'an unrelated authenticated user cannot read an alert assigned to someone else');

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000002', true);
select is((select count(*)::integer from public.nearby_alerts(6.5244, 3.3792, 1000, 20, 0)), 1,
  'nearby-alert RPC exposes only the bounded matching result');
select ok((
  select extensions.st_x(location::geometry) <> 3.3792
      or extensions.st_y(location::geometry) <> 6.5244
  from public.nearby_alerts(6.5244, 3.3792, 1000, 20, 0)
  limit 1
), 'nearby-alert RPC returns a snapped location rather than exact coordinates');
select throws_ok(
  $query$select public.save_trusted_contact(null, '00000000-0000-4000-8000-000000000011', 'Cross-user attempt', '+2348000000099', null, false)$query$,
  '42501',
  null,
  'a user cannot attach a record to another user device'
);

reset role;

select * from finish();
rollback;
