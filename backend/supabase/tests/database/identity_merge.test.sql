begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(18);

select ok(has_function_privilege('service_role',
  'public.merge_anonymous_account(uuid,uuid)', 'EXECUTE'),
  'only the trusted service role is granted merge execution');
select ok(not has_function_privilege('authenticated',
  'public.merge_anonymous_account(uuid,uuid)', 'EXECUTE'),
  'browser users cannot call the account merge function');

insert into auth.users (id, aud, role, email, encrypted_password, is_anonymous)
values
  ('00000000-0000-4000-8000-000000000101', 'authenticated', 'authenticated', null, '', true),
  ('00000000-0000-4000-8000-000000000102', 'authenticated', 'authenticated', 'phase3-target@example.invalid', '', false),
  ('00000000-0000-4000-8000-000000000103', 'authenticated', 'authenticated', 'phase3-other@example.invalid', '', false);

insert into public.citizen_devices (device_uuid, user_id, platform)
values ('00000000-0000-4000-8000-000000000111',
        '00000000-0000-4000-8000-000000000101', 'web');

insert into public.device_tokens (user_id, device_uuid, fcm_token)
values ('00000000-0000-4000-8000-000000000101',
        '00000000-0000-4000-8000-000000000111',
        'fcm-test-token-phase-three-000000000000000000000000000000000000000000000000');

insert into public.alerts (id, user_id, device_uuid, text, category, location)
values ('00000000-0000-4000-8000-000000000121',
        '00000000-0000-4000-8000-000000000101',
        '00000000-0000-4000-8000-000000000111',
        'Anonymous account test alert', 'other',
        extensions.st_setsrid(extensions.st_makepoint(3.3792, 6.5244), 4326)::extensions.geography);

insert into public.trusted_contacts (user_id, device_uuid, name, phone)
values ('00000000-0000-4000-8000-000000000101',
        '00000000-0000-4000-8000-000000000111', 'Merge Contact', '+2348000000011');

insert into public.guardian_applications (user_id, device_uuid, full_name, phone)
values ('00000000-0000-4000-8000-000000000101',
        '00000000-0000-4000-8000-000000000111', 'Merge Applicant', '+2348000000012');

insert into public.guardians (id, user_id, device_uuid, full_name, phone, is_verified)
values ('00000000-0000-4000-8000-000000000131',
        '00000000-0000-4000-8000-000000000101',
        '00000000-0000-4000-8000-000000000111',
        'Merge Guardian', '+2348000000013', true);

insert into public.guardian_alerts (
  id, alert_id, guardian_id, guardian_user_id, guardian_device_uuid
)
values (
  '00000000-0000-4000-8000-000000000141',
  '00000000-0000-4000-8000-000000000121',
  '00000000-0000-4000-8000-000000000131',
  '00000000-0000-4000-8000-000000000101',
  '00000000-0000-4000-8000-000000000111'
);

insert into public.chat_messages (alert_id, sender_user_id, sender_type, message)
values ('00000000-0000-4000-8000-000000000121',
        '00000000-0000-4000-8000-000000000101', 'citizen', 'Account merge test message');

insert into public.notification_deliveries (alert_id, recipient_user_id, device_token_id)
select '00000000-0000-4000-8000-000000000121',
       '00000000-0000-4000-8000-000000000101',
       id
from public.device_tokens
where device_uuid = '00000000-0000-4000-8000-000000000111';

insert into public.audit_logs (actor_user_id, action, entity_type)
values ('00000000-0000-4000-8000-000000000101', 'anonymous_test', 'account');

set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);

select is(
  (public.merge_anonymous_account(
    '00000000-0000-4000-8000-000000000101',
    '00000000-0000-4000-8000-000000000102'
  )->>'devices')::integer,
  1,
  'merge transfers the owned device to the permanent account'
);
select ok((
  public.merge_anonymous_account(
    '00000000-0000-4000-8000-000000000101',
    '00000000-0000-4000-8000-000000000102'
  )->>'already_merged'
)::boolean, 'repeated transfer requests are idempotent');

select throws_ok(
  'select public.merge_anonymous_account(''00000000-0000-4000-8000-000000000101'', ''00000000-0000-4000-8000-000000000103'')',
  '42501',
  null,
  'a guest identity cannot be transferred to a second destination account'
);

reset role;

select is((select count(*)::integer from public.citizen_devices
  where user_id = '00000000-0000-4000-8000-000000000101'), 0,
  'source anonymous account no longer owns the device');
select is((select count(*)::integer from public.citizen_devices
  where user_id = '00000000-0000-4000-8000-000000000102'), 1,
  'target account owns the transferred device');
select is((select count(*)::integer from public.device_tokens
  where user_id = '00000000-0000-4000-8000-000000000102'), 1,
  'push token ownership follows the device');
select is((select count(*)::integer from public.alerts
  where user_id = '00000000-0000-4000-8000-000000000102'), 1,
  'alerts transfer to the permanent account');
select is((select count(*)::integer from public.trusted_contacts
  where user_id = '00000000-0000-4000-8000-000000000102'), 1,
  'trusted contacts transfer to the permanent account');
select is((select count(*)::integer from public.guardian_applications
  where user_id = '00000000-0000-4000-8000-000000000102'), 1,
  'guardian application ownership transfers');
select is((select count(*)::integer from public.guardians
  where user_id = '00000000-0000-4000-8000-000000000102'), 1,
  'guardian profile identity transfers');
select is((select count(*)::integer from public.guardian_alerts
  where guardian_user_id = '00000000-0000-4000-8000-000000000102'), 1,
  'guardian assignments follow the guardian identity');
select is((select count(*)::integer from public.chat_messages
  where sender_user_id = '00000000-0000-4000-8000-000000000102'), 1,
  'chat sender identity transfers');
select is((select count(*)::integer from public.notification_deliveries
  where recipient_user_id = '00000000-0000-4000-8000-000000000102'), 1,
  'notification ownership transfers');
select is((select count(*)::integer from public.audit_logs
  where actor_user_id = '00000000-0000-4000-8000-000000000101'), 1,
  'audit history retains the original actor identity');
select is((select count(*)::integer from public.audit_logs
  where actor_user_id = '00000000-0000-4000-8000-000000000102'
    and action = 'anonymous_account_merged'), 1,
  'successful account transfers create an audit event');

set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select throws_ok(
  'select public.merge_anonymous_account(''00000000-0000-4000-8000-000000000103'', ''00000000-0000-4000-8000-000000000102'')',
  '42501',
  null,
  'a permanent account cannot be used as the anonymous merge source'
);

reset role;
select * from finish();
rollback;
