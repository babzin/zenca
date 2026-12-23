begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(16);

insert into auth.users (id, aud, role, email, encrypted_password, is_anonymous)
values
  ('00000000-0000-4000-8000-000000000901', 'authenticated', 'authenticated', 'phase10-privacy@example.invalid', '', false),
  ('00000000-0000-4000-8000-000000000902', 'authenticated', 'authenticated', 'phase10-active@example.invalid', '', false);

insert into public.citizen_devices (device_uuid, user_id, platform)
values
  ('00000000-0000-4000-8000-000000000911', '00000000-0000-4000-8000-000000000901', 'web'),
  ('00000000-0000-4000-8000-000000000912', '00000000-0000-4000-8000-000000000902', 'web');

insert into public.alerts (user_id, device_uuid, client_request_id, text, category, location, alert_status)
values (
  '00000000-0000-4000-8000-000000000902',
  '00000000-0000-4000-8000-000000000912',
  '00000000-0000-4000-8000-000000000922',
  'Phase 10 active alert',
  'other',
  extensions.st_setsrid(extensions.st_makepoint(3.4, 6.5), 4326)::extensions.geography,
  'active'
);

select ok((select relrowsecurity from pg_class where oid = 'public.api_rate_limit_buckets'::regclass),
  'rate-limit counters have row-level security enabled');
select ok(not has_table_privilege('anon', 'public.api_rate_limit_buckets', 'SELECT'),
  'anonymous users cannot read rate-limit counters');
select ok(not has_table_privilege('authenticated', 'public.api_rate_limit_buckets', 'SELECT'),
  'authenticated users cannot read rate-limit counters');
select ok(not has_function_privilege('authenticated',
  'public.consume_rate_limit(uuid,text,integer,integer)', 'EXECUTE'),
  'authenticated users cannot execute the rate-limit function');
select ok(has_function_privilege('service_role',
  'public.consume_rate_limit(uuid,text,integer,integer)', 'EXECUTE'),
  'service role can consume rate-limit buckets');

set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);

select is((public.consume_rate_limit(
  '00000000-0000-4000-8000-000000000901', 'phase10_test', 2, 60
)->>'allowed'), 'true', 'first request is admitted');
select is((public.consume_rate_limit(
  '00000000-0000-4000-8000-000000000901', 'phase10_test', 2, 60
)->>'allowed'), 'true', 'second request is admitted');
select is((public.consume_rate_limit(
  '00000000-0000-4000-8000-000000000901', 'phase10_test', 2, 60
)->>'allowed'), 'false', 'request above the limit is rejected');
select is((public.consume_rate_limit(
  '00000000-0000-4000-8000-000000000902', 'phase10_test', 2, 60
)->>'allowed'), 'true', 'rate limits are isolated by user');

select throws_ok(
  $query$select public.consume_rate_limit(null, 'phase10_test', 2, 60)$query$,
  '22023', 'Invalid rate limit arguments', 'invalid rate-limit inputs are rejected'
);

select throws_ok(
  $query$select public.erase_user_personal_data('00000000-0000-4000-8000-000000000902')$query$,
  'P0001', 'Resolve or cancel active alerts before account erasure',
  'active alerts block account erasure'
);

update public.alerts set alert_status = 'resolved', updated_at = now() - interval '200 days'
where user_id = '00000000-0000-4000-8000-000000000902';

select ok((public.erase_user_personal_data('00000000-0000-4000-8000-000000000902')->>'success')::boolean,
  'resolved account data can be erased');
select is((select count(*)::integer from public.alerts where user_id = '00000000-0000-4000-8000-000000000902'),
  0, 'account erasure removes owned alerts');
select is((select count(*)::integer from public.citizen_devices where user_id = '00000000-0000-4000-8000-000000000902'),
  0, 'account erasure removes registered devices');
select is((select count(*)::integer from public.chat_messages where sender_user_id = '00000000-0000-4000-8000-000000000902'),
  0, 'account erasure removes the account chat messages');
select is((select count(*)::integer from public.audit_logs where action = 'account_personal_data_erased'),
  1, 'account erasure leaves a minimal non-identifying audit event');

reset role;
select * from finish();
rollback;
