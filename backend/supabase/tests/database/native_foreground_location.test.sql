begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(15);

select has_column('public', 'device_tokens', 'last_location_accuracy_m',
  'device token records store the accuracy radius for a shared location');
select ok(has_function_privilege('service_role',
  'public.update_device_location_with_metadata(uuid,uuid,double precision,double precision,double precision,timestamp with time zone)',
  'EXECUTE'), 'service role can write validated location metadata');
select ok(not has_function_privilege('authenticated',
  'public.update_device_location_with_metadata(uuid,uuid,double precision,double precision,double precision,timestamp with time zone)',
  'EXECUTE'), 'authenticated clients cannot call the location metadata RPC directly');
select ok(has_function_privilege('service_role',
  'public.clear_device_location(uuid,uuid)', 'EXECUTE'),
  'service role can clear a device location');
select ok(not has_function_privilege('authenticated',
  'public.clear_device_location(uuid,uuid)', 'EXECUTE'),
  'authenticated clients cannot call the location clear RPC directly');

insert into auth.users (id, aud, role, email, encrypted_password)
values ('00000000-0000-4000-8000-000000000781', 'authenticated', 'authenticated',
        'native-location-owner@example.invalid', '');

insert into public.citizen_devices (device_uuid, user_id, platform)
values ('00000000-0000-4000-8000-000000000782',
        '00000000-0000-4000-8000-000000000781', 'android');

set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);

select ok((public.register_device_token(
  '00000000-0000-4000-8000-000000000781',
  '00000000-0000-4000-8000-000000000782',
  'native-location-fcm-token-0000000000000000000000000000000001',
  'android', null, null
)->>'token_registered')::boolean, 'native Android push token is registered before location sharing');

select is((public.update_device_location_with_metadata(
  '00000000-0000-4000-8000-000000000781',
  '00000000-0000-4000-8000-000000000782',
  6.5244, 3.3792, 37.5, now()
)->>'success')::boolean, true, 'fresh foreground location with accuracy is accepted');

select is((select round(last_location_accuracy_m)::integer
  from public.device_tokens
  where device_uuid = '00000000-0000-4000-8000-000000000782'),
  38, 'location accuracy radius is persisted in metres');

select throws_ok(
  $query$select public.update_device_location_with_metadata(
    '00000000-0000-4000-8000-000000000781',
    '00000000-0000-4000-8000-000000000782',
    6.5244, 3.3792, 12000, now()
  )$query$,
  '22023', null, 'accuracy outside the accepted range is rejected'
);

select throws_ok(
  $query$select public.update_device_location_with_metadata(
    '00000000-0000-4000-8000-000000000781',
    '00000000-0000-4000-8000-000000000782',
    6.5244, 3.3792, 25, now() - interval '20 minutes'
  )$query$,
  '22023', null, 'stale foreground location fixes are rejected'
);

select is((public.clear_device_location(
  '00000000-0000-4000-8000-000000000781',
  '00000000-0000-4000-8000-000000000782'
)->>'cleared')::boolean, true, 'owner can clear the stored location');

select ok((select last_location is null
                and last_location_updated_at is null
                and last_location_accuracy_m is null
  from public.device_tokens
  where device_uuid = '00000000-0000-4000-8000-000000000782'),
  'clearing a location removes coordinates, timestamp and accuracy together');

select is((public.clear_device_location(
  '00000000-0000-4000-8000-000000000781',
  '00000000-0000-4000-8000-000000000782'
)->>'cleared')::boolean, true, 'clearing an already empty location is idempotent');

select throws_ok(
  $query$select public.clear_device_location(
    '00000000-0000-4000-8000-000000000799',
    '00000000-0000-4000-8000-000000000782'
  )$query$,
  '42501', null, 'another account cannot clear this device location'
);

reset role;
select * from finish();
rollback;
