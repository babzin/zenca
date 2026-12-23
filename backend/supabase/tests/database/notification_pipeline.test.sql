begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(43);

select ok(not has_table_privilege('authenticated', 'public.notification_deliveries', 'SELECT'),
  'notification delivery records are private to trusted backend code');
select ok(not has_table_privilege('authenticated', 'public.device_tokens', 'SELECT'),
  'FCM registration tokens are not readable by browser clients');
select ok(not has_function_privilege('authenticated',
  'public.register_device_token(uuid,uuid,text,text,double precision,double precision)', 'EXECUTE'),
  'browser clients cannot register tokens directly');
select ok(not has_function_privilege('authenticated',
  'public.claim_notification_deliveries(uuid,integer)', 'EXECUTE'),
  'browser clients cannot claim notification jobs');
select ok(not has_function_privilege('authenticated',
  'public.enqueue_alert_notifications(uuid,text,uuid)', 'EXECUTE'),
  'browser clients cannot enqueue alert notifications directly');
select ok(has_function_privilege('service_role',
  'public.register_device_token(uuid,uuid,text,text,double precision,double precision)', 'EXECUTE'),
  'trusted backend can register device tokens');
select ok(has_function_privilege('service_role',
  'public.claim_notification_deliveries(uuid,integer)', 'EXECUTE'),
  'trusted backend can claim queued deliveries');
select ok(has_function_privilege('service_role',
  'public.enqueue_chat_message_notifications(uuid)', 'EXECUTE'),
  'trusted backend can queue private chat notifications');

insert into auth.users (id, aud, role, email, encrypted_password)
values
  ('00000000-0000-4000-8000-000000000301', 'authenticated', 'authenticated', 'notify-owner@example.invalid', ''),
  ('00000000-0000-4000-8000-000000000302', 'authenticated', 'authenticated', 'notify-nearby@example.invalid', ''),
  ('00000000-0000-4000-8000-000000000303', 'authenticated', 'authenticated', 'notify-guardian@example.invalid', ''),
  ('00000000-0000-4000-8000-000000000304', 'authenticated', 'authenticated', 'notify-outsider@example.invalid', ''),
  ('00000000-0000-4000-8000-000000000305', 'authenticated', 'authenticated', 'notify-old-device@example.invalid', ''),
  ('00000000-0000-4000-8000-000000000306', 'authenticated', 'authenticated', 'notify-new-device@example.invalid', '');

insert into public.citizen_devices (device_uuid, user_id, platform)
values
  ('00000000-0000-4000-8000-000000000311', '00000000-0000-4000-8000-000000000301', 'web'),
  ('00000000-0000-4000-8000-000000000312', '00000000-0000-4000-8000-000000000302', 'web'),
  ('00000000-0000-4000-8000-000000000313', '00000000-0000-4000-8000-000000000303', 'web'),
  ('00000000-0000-4000-8000-000000000315', '00000000-0000-4000-8000-000000000305', 'web'),
  ('00000000-0000-4000-8000-000000000316', '00000000-0000-4000-8000-000000000306', 'web');

insert into public.guardians (
  user_id, device_uuid, full_name, phone, is_verified, is_available,
  last_active, last_location, last_location_updated_at
)
values (
  '00000000-0000-4000-8000-000000000303',
  '00000000-0000-4000-8000-000000000313',
  'Notification Guardian', '+2348000000303', true, true, now(),
  extensions.st_setsrid(extensions.st_makepoint(3.3800, 6.5250), 4326)::extensions.geography,
  now()
);

reset role;
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);

select ok((
  public.register_device_token(
    '00000000-0000-4000-8000-000000000301',
    '00000000-0000-4000-8000-000000000311',
    'fcm-registration-token-owner-0000000000000000000000000000000001',
    'web', 6.5244, 3.3792
  )->>'token_registered'
)::boolean, 'owner device token registers with an initial location');

select ok((
  public.register_device_token(
    '00000000-0000-4000-8000-000000000302',
    '00000000-0000-4000-8000-000000000312',
    'fcm-registration-token-nearby-0000000000000000000000000000000002',
    'web', 6.5250, 3.3800
  )->>'token_registered'
)::boolean, 'nearby device token registers with a current location');

select ok((
  public.register_device_token(
    '00000000-0000-4000-8000-000000000303',
    '00000000-0000-4000-8000-000000000313',
    'fcm-registration-token-guardian-0000000000000000000000000000000003',
    'web', null, null
  )->>'token_registered'
)::boolean, 'guardian device token registers without exposing a location');

select ok((
  public.update_device_location(
    '00000000-0000-4000-8000-000000000302',
    '00000000-0000-4000-8000-000000000312',
    6.5251,
    3.3801
  )->>'success'
)::boolean, 'active registered device can refresh its location');

select is(
  (select count(*)::integer
   from public.devices_within_radius(6.5244, 3.3792, 5000, '00000000-0000-4000-8000-000000000311')),
  1,
  'nearby device lookup returns only a fresh active device location'
);

select is(
  public.create_emergency_alert(
    '00000000-0000-4000-8000-000000000301',
    '00000000-0000-4000-8000-000000000311',
    '00000000-0000-4000-8000-000000000321',
    'Notification pipeline incident',
    'accident',
    6.5244,
    3.3792,
    'high'
  )->>'status',
  'pending',
  'notification test alert is created'
);

select is(
  (public.assign_nearby_guardians(
    (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000321'),
    5000, 10
  )->>'new_assignments')::integer,
  1,
  'notification test guardian is assigned'
);

select is(
  (public.enqueue_alert_notifications(
    (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000321'),
    'alert_created',
    '00000000-0000-4000-8000-000000000301'
  )->>'queued')::integer,
  2,
  'alert creation queues one nearby broadcast and one guardian assignment'
);

select is(
  (select count(*)::integer from public.notification_deliveries
   where alert_id = (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000321')
     and event_type = 'guardian_assigned'),
  1,
  'guardian receives a dedicated assignment notification'
);

select is(
  (public.enqueue_alert_notifications(
    (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000321'),
    'alert_created',
    '00000000-0000-4000-8000-000000000301'
  )->>'queued')::integer,
  0,
  're-enqueueing the same alert event is idempotent'
);

select is(
  (select count(*)::integer
   from public.claim_notification_deliveries('00000000-0000-4000-8000-000000000401', 10)),
  2,
  'worker atomically claims both queued alert notifications'
);

select is(
  (select count(*)::integer from public.notification_deliveries
   where alert_id = (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000321')
     and status = 'sending' and attempt_count = 1),
  2,
  'claimed deliveries enter sending state and increment attempt count'
);

select ok(public.complete_notification_delivery(
  (select id from public.notification_deliveries
   where alert_id = (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000321')
     and event_type = 'alert_created'),
  '00000000-0000-4000-8000-000000000401',
  'projects/zenca/messages/provider-accepted-1'
), 'successful provider response marks a delivery accepted');

select is(
  public.fail_notification_delivery(
    (select id from public.notification_deliveries
     where alert_id = (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000321')
       and event_type = 'guardian_assigned'),
    '00000000-0000-4000-8000-000000000401',
    'UNAVAILABLE',
    'FCM request failed with HTTP 503.',
    false,
    false
  ),
  'failed',
  'transient provider errors are scheduled for retry'
);

select ok((select attempt_count = 1 and next_attempt_at > now() and locked_at is null
  from public.notification_deliveries
  where alert_id = (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000321')
    and event_type = 'guardian_assigned'),
  'retryable delivery stores bounded backoff metadata and releases its lock');

update public.notification_deliveries
set next_attempt_at = now()
where alert_id = (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000321')
  and event_type = 'guardian_assigned';

select is(
  (select count(*)::integer
   from public.claim_notification_deliveries('00000000-0000-4000-8000-000000000402', 10)),
  1,
  'due failed delivery can be claimed for another attempt'
);

select is(
  public.fail_notification_delivery(
    (select id from public.notification_deliveries
     where alert_id = (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000321')
       and event_type = 'guardian_assigned'),
    '00000000-0000-4000-8000-000000000402',
    'UNREGISTERED',
    'FCM registration is no longer valid.',
    true,
    true
  ),
  'cancelled',
  'unregistered FCM tokens cancel delivery rather than retrying forever'
);

select ok((select is_active = false and last_location is null and last_location_updated_at is null
  from public.device_tokens
  where device_uuid = '00000000-0000-4000-8000-000000000313'),
  'invalid FCM token is deactivated and its location is cleared');

select ok((
  public.register_device_token(
    '00000000-0000-4000-8000-000000000303',
    '00000000-0000-4000-8000-000000000313',
    'fcm-registration-token-guardian-refresh-0000000000000000000000000000000007',
    'web', null, null
  )->>'token_registered'
)::boolean, 'guardian can register a replacement token after an invalid token is retired');

select throws_ok(
  $query$select public.register_device_token(
    '00000000-0000-4000-8000-000000000306',
    '00000000-0000-4000-8000-000000000315',
    'fcm-registration-token-transfer-0000000000000000000000000000000005',
    'web', null, null
  )$query$,
  '42501', null, 'device token registration requires a device owned by the caller'
);

select ok((
  public.register_device_token(
    '00000000-0000-4000-8000-000000000305',
    '00000000-0000-4000-8000-000000000315',
    'fcm-registration-token-transfer-0000000000000000000000000000000005',
    'web', null, null
  )->>'success'
)::boolean, 'first installation can claim its push token');

select throws_ok(
  $query$select public.register_device_token(
    '00000000-0000-4000-8000-000000000306',
    '00000000-0000-4000-8000-000000000316',
    'fcm-registration-token-transfer-0000000000000000000000000000000005',
    'web', null, null
  )$query$,
  '23505', null, 'an active installation cannot steal another installation token'
);

select is(
  (public.set_device_token_state(
    '00000000-0000-4000-8000-000000000305',
    '00000000-0000-4000-8000-000000000315',
    'revoke_device'
  )->>'action'),
  'revoke_device',
  'device revocation is recorded before token transfer'
);

select ok((
  public.register_device_token(
    '00000000-0000-4000-8000-000000000306',
    '00000000-0000-4000-8000-000000000316',
    'fcm-registration-token-transfer-0000000000000000000000000000000005',
    'web', null, null
  )->>'token_registered'
)::boolean, 'token can move only after the previous installation is revoked');

select is(
  (select user_id::text from public.device_tokens
   where fcm_token = 'fcm-registration-token-transfer-0000000000000000000000000000000005'),
  '00000000-0000-4000-8000-000000000306',
  'transferred token is bound to the new active device owner'
);

select is(
  (public.create_chat_message(
    (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000321'),
    '00000000-0000-4000-8000-000000000301',
    'Please send help.'
  )->>'sender_type'),
  'citizen',
  'alert owner can send a chat message with server-derived sender type'
);

select is(
  (public.enqueue_chat_message_notifications(
    (select id from public.chat_messages
     where alert_id = (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000321')
     order by created_at desc limit 1)
  )->>'queued')::integer,
  1,
  'chat message queues a private notification to the assigned guardian'
);

select ok(not exists (
  select 1 from public.notification_deliveries
  where event_type = 'private_message'
    and body ilike '%Please send help%'
), 'private message content is not copied into push notification bodies');

select is(
  (public.create_chat_message(
    (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000321'),
    '00000000-0000-4000-8000-000000000303',
    'I am responding.'
  )->>'sender_type'),
  'guardian',
  'assigned guardian can send a chat message with server-derived sender type'
);

select is(
  (public.enqueue_chat_message_notifications(
    (select id from public.chat_messages
     where alert_id = (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000321')
     order by created_at desc limit 1)
  )->>'queued')::integer,
  1,
  'guardian chat message queues a private notification to the alert owner'
);

select throws_ok(
  $query$select public.create_chat_message(
    (select id from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000321'),
    '00000000-0000-4000-8000-000000000304',
    'Unauthorized message'
  )$query$,
  '42501', null, 'users outside the alert cannot send private chat messages'
);

select is(
  (public.set_device_token_state(
    '00000000-0000-4000-8000-000000000301',
    '00000000-0000-4000-8000-000000000311',
    'disable_push'
  )->>'action'),
  'disable_push',
  'user can disable push for their own installation without revoking the device'
);

select ok((select is_active = false and last_location is null
  from public.device_tokens
  where device_uuid = '00000000-0000-4000-8000-000000000311'),
  'disabling push deactivates the token and clears its location');

select ok((
  public.register_device_token(
    '00000000-0000-4000-8000-000000000301',
    '00000000-0000-4000-8000-000000000311',
    'fcm-registration-token-owner-0000000000000000000000000000000001',
    'web', null, null
  )->>'token_registered'
)::boolean, 'push can be re-enabled on the same active device');

reset role;
select * from finish();
rollback;
