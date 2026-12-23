begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(43);

select has_column('public', 'alerts', 'severity', 'alerts record a validated severity');
select has_column('public', 'alerts', 'client_request_id', 'alerts support client idempotency keys');
select has_column('public', 'guardians', 'last_location_updated_at', 'guardian locations have a freshness timestamp');
select ok(not has_any_column_privilege('authenticated', 'public.alerts', 'INSERT'),
  'browser clients cannot bypass the server-authoritative alert creation workflow');
select ok(not has_column_privilege('authenticated', 'public.alerts', 'deleted', 'UPDATE'),
  'browser clients cannot soft-delete alerts without a lifecycle transition');
select ok(not has_function_privilege('authenticated',
  'public.create_emergency_alert(uuid,uuid,uuid,text,text,double precision,double precision,text)', 'EXECUTE'),
  'authenticated clients cannot call the privileged alert creation RPC directly');
select ok(not has_function_privilege('authenticated',
  'public.assign_nearby_guardians(uuid,double precision,integer)', 'EXECUTE'),
  'authenticated clients cannot assign guardians directly');
select ok(not has_function_privilege('authenticated',
  'public.transition_emergency_alert(uuid,uuid,text,text)', 'EXECUTE'),
  'authenticated clients cannot call the privileged alert lifecycle RPC directly');
select ok(has_function_privilege('service_role',
  'public.create_emergency_alert(uuid,uuid,uuid,text,text,double precision,double precision,text)', 'EXECUTE'),
  'trusted backend can create alerts');
select ok(has_function_privilege('service_role',
  'public.assign_nearby_guardians(uuid,double precision,integer)', 'EXECUTE'),
  'trusted backend can match nearby guardians');
select ok(has_function_privilege('service_role',
  'public.transition_emergency_alert(uuid,uuid,text,text)', 'EXECUTE'),
  'trusted backend can transition alert lifecycle');
select ok(not has_function_privilege('authenticated',
  'public.set_guardian_availability(uuid,boolean,double precision,double precision)', 'EXECUTE'),
  'authenticated clients cannot change guardian availability directly');
select ok(not has_function_privilege('authenticated',
  'public.update_guardian_location(uuid,double precision,double precision)', 'EXECUTE'),
  'authenticated clients cannot write guardian location directly');

insert into auth.users (id, aud, role, email, encrypted_password)
values
  ('00000000-0000-4000-8000-000000000201', 'authenticated', 'authenticated', 'phase5-owner@example.invalid', ''),
  ('00000000-0000-4000-8000-000000000202', 'authenticated', 'authenticated', 'phase5-near-guardian@example.invalid', ''),
  ('00000000-0000-4000-8000-000000000203', 'authenticated', 'authenticated', 'phase5-far-guardian@example.invalid', ''),
  ('00000000-0000-4000-8000-000000000204', 'authenticated', 'authenticated', 'phase5-rate-user@example.invalid', '');

insert into public.citizen_devices (device_uuid, user_id, platform)
values
  ('00000000-0000-4000-8000-000000000211', '00000000-0000-4000-8000-000000000201', 'web'),
  ('00000000-0000-4000-8000-000000000212', '00000000-0000-4000-8000-000000000202', 'web'),
  ('00000000-0000-4000-8000-000000000213', '00000000-0000-4000-8000-000000000203', 'web'),
  ('00000000-0000-4000-8000-000000000214', '00000000-0000-4000-8000-000000000204', 'web');

insert into public.guardians (
  user_id, device_uuid, full_name, phone, is_verified, is_available, last_active, last_location
)
values
  ('00000000-0000-4000-8000-000000000202',
   '00000000-0000-4000-8000-000000000212', 'Nearby Guardian', '+2348000000202', true, false, now(),
   null),
  ('00000000-0000-4000-8000-000000000203',
   '00000000-0000-4000-8000-000000000213', 'Distant Guardian', '+2348000000203', true, true, now(),
   extensions.st_setsrid(extensions.st_makepoint(3.6000, 6.7000), 4326)::extensions.geography),
  ('00000000-0000-4000-8000-000000000204',
   '00000000-0000-4000-8000-000000000214', 'Unavailable Guardian', '+2348000000204', true, false, now(),
   extensions.st_setsrid(extensions.st_makepoint(3.3801, 6.5251), 4326)::extensions.geography);

update public.guardians
set last_location_updated_at = now() - interval '20 minutes'
where user_id = '00000000-0000-4000-8000-000000000203';
update public.guardians
set last_location_updated_at = now()
where user_id = '00000000-0000-4000-8000-000000000204';

reset role;
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);

select ok((
  public.set_guardian_availability(
    '00000000-0000-4000-8000-000000000202',
    true,
    6.5250,
    3.3800
  )->>'is_available'
)::boolean, 'verified guardian can opt in with a current GPS fix');
select ok((select is_available and last_location_updated_at >= now() - interval '1 minute'
  from public.guardians where user_id = '00000000-0000-4000-8000-000000000202'),
  'availability opt-in records a fresh location timestamp');
select ok((
  public.update_guardian_location(
    '00000000-0000-4000-8000-000000000202',
    6.5251,
    3.3801
  )->>'success'
)::boolean, 'available guardian can refresh their location');
select throws_ok(
  $query$select public.update_guardian_location(
    '00000000-0000-4000-8000-000000000204', 6.5251, 3.3801
  )$query$,
  '42501', null, 'unavailable guardians cannot continue sharing location'
);
select ok((
  select abs(extensions.st_y(last_location::geometry) - 6.5251) < 0.00001
     and abs(extensions.st_x(last_location::geometry) - 3.3801) < 0.00001
  from public.guardians where user_id = '00000000-0000-4000-8000-000000000202'
), 'guardian location refresh stores the validated GPS point');

select is(
  public.create_emergency_alert(
    '00000000-0000-4000-8000-000000000201',
    '00000000-0000-4000-8000-000000000211',
    '00000000-0000-4000-8000-000000000221',
    'Phase five emergency test',
    'accident',
    6.5244,
    3.3792
  )->>'status',
  'pending',
  'new emergency alert is created in pending state'
);

select is(
  (select severity from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000221'),
  'high',
  'emergency alert defaults to high severity'
);
select is(
  (select user_id::text from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000221'),
  '00000000-0000-4000-8000-000000000201',
  'alert owner is set from the verified server identity'
);
select is(
  (select device_uuid::text from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000221'),
  '00000000-0000-4000-8000-000000000211',
  'alert is bound to the verified owner device'
);

select is(
  public.create_emergency_alert(
    '00000000-0000-4000-8000-000000000201',
    '00000000-0000-4000-8000-000000000211',
    '00000000-0000-4000-8000-000000000221',
    'Phase five emergency test',
    'accident',
    6.5244,
    3.3792
  )->>'alert_id',
  (select id::text from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000221'),
  'retrying the same request returns the original alert'
);
select ok((
  public.create_emergency_alert(
    '00000000-0000-4000-8000-000000000201',
    '00000000-0000-4000-8000-000000000211',
    '00000000-0000-4000-8000-000000000221',
    'Phase five emergency test',
    'accident',
    6.5244,
    3.3792
  )->>'idempotent_replay'
)::boolean, 'same request key is identified as an idempotent replay');

select is(
  public.create_emergency_alert(
    '00000000-0000-4000-8000-000000000201',
    '00000000-0000-4000-8000-000000000211',
    '00000000-0000-4000-8000-000000000222',
    'Repeated incident',
    'accident',
    6.52441,
    3.37921
  )->>'alert_id',
  (select id::text from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000221'),
  'rapid same-location duplicate returns the existing open alert'
);
select ok((
  public.create_emergency_alert(
    '00000000-0000-4000-8000-000000000201',
    '00000000-0000-4000-8000-000000000211',
    '00000000-0000-4000-8000-000000000223',
    'Repeated incident',
    'accident',
    6.52441,
    3.37921
  )->>'duplicate'
)::boolean, 'duplicate detection is reported to the client');

select throws_ok(
  $query$select public.create_emergency_alert(
    '00000000-0000-4000-8000-000000000201',
    '00000000-0000-4000-8000-000000000212',
    '00000000-0000-4000-8000-000000000224',
    'Cross-account device',
    'other', 6.5, 3.4, 'high'
  )$query$,
  '42501', null, 'an account cannot create an alert using another account device'
);
select throws_ok(
  $query$select public.create_emergency_alert(
    '00000000-0000-4000-8000-000000000201',
    '00000000-0000-4000-8000-000000000211',
    '00000000-0000-4000-8000-000000000225',
    'Invalid coordinates',
    'other', 91, 3.4, 'high'
  )$query$,
  '22023', null, 'invalid coordinates are rejected'
);
select throws_ok(
  $query$select public.create_emergency_alert(
    '00000000-0000-4000-8000-000000000201',
    '00000000-0000-4000-8000-000000000211',
    '00000000-0000-4000-8000-000000000226',
    'Invalid category',
    'made_up', 6.5, 3.4, 'high'
  )$query$,
  '22023', null, 'invalid categories are rejected'
);

select is(
  (public.assign_nearby_guardians(
    (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000221'),
    5000, 10
  )->>'new_assignments')::integer,
  1,
  'only the available verified guardian inside the radius is assigned'
);
select is(
  (select count(*)::integer from public.guardian_alerts
   where alert_id = (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000221')),
  1,
  'guardian assignment is persisted'
);
select is(
  (select guardian_user_id::text from public.guardian_alerts
   where alert_id = (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000221')),
  '00000000-0000-4000-8000-000000000202',
  'matching excludes distant and unavailable guardians'
);
select is(
  (public.assign_nearby_guardians(
    (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000221'),
    5000, 10
  )->>'new_assignments')::integer,
  0,
  'repeated guardian matching does not create duplicate assignments'
);

select throws_ok(
  $query$select public.transition_emergency_alert(
    (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000221'),
    '00000000-0000-4000-8000-000000000203',
    'cancel',
    'not the owner'
  )$query$,
  '42501', null, 'unrelated users cannot cancel another account alert'
);

select is(
  (public.transition_emergency_alert(
    (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000221'),
    '00000000-0000-4000-8000-000000000201',
    'cancel',
    'False alarm'
  )->>'status'),
  'cancelled',
  'alert owner can cancel an open alert'
);
select is(
  (select alert_status from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000221'),
  'cancelled',
  'cancellation updates the canonical alert state'
);
select is(
  (select status from public.guardian_alerts
   where alert_id = (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000221')),
  'cancelled',
  'cancellation closes active guardian assignments'
);
select ok((
  public.transition_emergency_alert(
    (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000221'),
    '00000000-0000-4000-8000-000000000201',
    'cancel',
    null
  )->>'unchanged'
)::boolean, 'repeating a terminal transition is idempotent');

select ok((
  public.set_guardian_availability(
    '00000000-0000-4000-8000-000000000202',
    false,
    null,
    null
  )->>'is_available'
)::boolean = false, 'guardian can opt out of location sharing');
select ok((select is_available = false and last_location is null and last_location_updated_at is null
  from public.guardians where user_id = '00000000-0000-4000-8000-000000000202'),
  'going offline clears the guardian last-known location and freshness timestamp');

select public.create_emergency_alert(
  '00000000-0000-4000-8000-000000000201',
  '00000000-0000-4000-8000-000000000211',
  '00000000-0000-4000-8000-000000000227',
  'Second incident for resolution test',
  'other',
  6.7000,
  3.5000,
  'critical'
);

select is(
  (public.transition_emergency_alert(
    (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000227'),
    '00000000-0000-4000-8000-000000000201',
    'resolve',
    'Situation is safe'
  )->>'status'),
  'resolved',
  'alert owner can resolve an open alert'
);
select is(
  (select alert_status from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000227'),
  'resolved',
  'resolution updates the canonical alert state'
);

-- A separate account demonstrates the per-user creation cap without
-- contaminating the owner account's cancellation/resolution assertions.
select public.create_emergency_alert('00000000-0000-4000-8000-000000000204',
  '00000000-0000-4000-8000-000000000214', '00000000-0000-4000-8000-000000000231',
  'Rate one', 'other', 6.10, 3.10, 'high');
select public.create_emergency_alert('00000000-0000-4000-8000-000000000204',
  '00000000-0000-4000-8000-000000000214', '00000000-0000-4000-8000-000000000232',
  'Rate two', 'other', 6.20, 3.20, 'high');
select public.create_emergency_alert('00000000-0000-4000-8000-000000000204',
  '00000000-0000-4000-8000-000000000214', '00000000-0000-4000-8000-000000000233',
  'Rate three', 'other', 6.30, 3.30, 'high');
select public.create_emergency_alert('00000000-0000-4000-8000-000000000204',
  '00000000-0000-4000-8000-000000000214', '00000000-0000-4000-8000-000000000234',
  'Rate four', 'other', 6.40, 3.40, 'high');
select public.create_emergency_alert('00000000-0000-4000-8000-000000000204',
  '00000000-0000-4000-8000-000000000214', '00000000-0000-4000-8000-000000000235',
  'Rate five', 'other', 6.50, 3.50, 'high');
select throws_ok(
  $query$select public.create_emergency_alert(
    '00000000-0000-4000-8000-000000000204',
    '00000000-0000-4000-8000-000000000214',
    '00000000-0000-4000-8000-000000000236',
    'Rate six', 'other', 6.60, 3.60, 'high'
  )$query$,
  'P0001', null, 'per-account rate limit blocks excessive new alerts'
);

reset role;
select * from finish();
rollback;
