begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(22);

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

select * from finish();
rollback;
