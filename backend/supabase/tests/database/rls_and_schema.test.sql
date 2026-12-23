begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(30);

select has_table('public', 'citizen_devices', 'citizen device ownership table exists');
select has_table('public', 'device_tokens', 'private push token table exists');
select has_table('public', 'alerts', 'alerts table exists');
select has_table('public', 'trusted_contacts', 'trusted contacts table exists');
select has_table('public', 'guardian_applications', 'guardian applications table exists');
select has_table('public', 'guardians', 'verified guardian table exists');
select has_table('public', 'guardian_alerts', 'guardian assignments table exists');
select has_table('public', 'staff_members', 'staff role table exists');
select has_table('public', 'chat_messages', 'chat table exists');
select has_table('public', 'notification_deliveries', 'notification delivery table exists');
select has_table('public', 'audit_logs', 'audit log table exists');

select ok((select relrowsecurity from pg_class where oid = 'public.alerts'::regclass),
  'alerts has row-level security enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.guardian_applications'::regclass),
  'guardian applications have row-level security enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.guardians'::regclass),
  'guardian profiles have row-level security enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.device_tokens'::regclass),
  'device tokens have row-level security enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.staff_members'::regclass),
  'staff roles have row-level security enabled');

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
  ('00000000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'phase2-user2@example.invalid', '');

insert into public.citizen_devices (device_uuid, user_id, platform)
values
  ('00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000001', 'web'),
  ('00000000-0000-4000-8000-000000000012', '00000000-0000-4000-8000-000000000002', 'web');

insert into public.guardians (user_id, device_uuid, full_name, phone, is_verified)
values ('00000000-0000-4000-8000-000000000001',
        '00000000-0000-4000-8000-000000000011', 'Phase Two Guardian', '+2348000000001', true);

insert into public.staff_members (user_id, role)
values ('00000000-0000-4000-8000-000000000001', 'agency_staff');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

insert into public.alerts (id, device_uuid, text, category, location)
values ('00000000-0000-4000-8000-000000000021',
        '00000000-0000-4000-8000-000000000011',
        'Owner-only test alert', 'other',
        extensions.st_setsrid(extensions.st_makepoint(3.3792, 6.5244), 4326)::extensions.geography);

insert into public.trusted_contacts (device_uuid, name, phone, relationship)
values ('00000000-0000-4000-8000-000000000011', 'Private Contact', '+2348000000002', 'family');

insert into public.guardian_applications (device_uuid, full_name, phone)
values ('00000000-0000-4000-8000-000000000011', 'Applicant One', '+2348000000003');

select is((select count(*)::integer from public.alerts
  where id = '00000000-0000-4000-8000-000000000021'), 1,
  'alert owner can read their own alert');
select is((select count(*)::integer from public.trusted_contacts), 1,
  'citizen can read their own trusted contacts');
select is((select count(*)::integer from public.guardian_applications), 1,
  'applicant can read their own application');
select is((select count(*)::integer from public.guardians), 1,
  'guardian can read their own verified profile');
select is((select count(*)::integer from public.staff_members), 1,
  'staff member can read their own role');

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000002', true);

select is((select count(*)::integer from public.alerts), 0,
  'another authenticated user cannot read the first user alert');
select is((select count(*)::integer from public.trusted_contacts), 0,
  'another authenticated user cannot read the first user contacts');
select is((select count(*)::integer from public.guardian_applications), 0,
  'another authenticated user cannot read the first user application');
select is((select count(*)::integer from public.guardians), 0,
  'another authenticated user cannot read the first user guardian profile');
select is((select count(*)::integer from public.staff_members), 0,
  'another authenticated user cannot read the first user staff role');

reset role;

select * from finish();
rollback;
