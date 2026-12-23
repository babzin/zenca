begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(31);

insert into auth.users (id, aud, role, email, encrypted_password, is_anonymous)
values
  ('00000000-0000-4000-8000-000000000901', 'authenticated', 'authenticated', 'phase10-privacy@example.invalid', '', false),
  ('00000000-0000-4000-8000-000000000902', 'authenticated', 'authenticated', 'phase10-active@example.invalid', '', false);

insert into public.citizen_devices (device_uuid, user_id, platform)
values
  ('00000000-0000-4000-8000-000000000911', '00000000-0000-4000-8000-000000000901', 'web'),
  ('00000000-0000-4000-8000-000000000912', '00000000-0000-4000-8000-000000000902', 'web');

insert into public.device_tokens (
  user_id, device_uuid, fcm_token, platform, last_location, last_location_updated_at
) values (
  '00000000-0000-4000-8000-000000000901',
  '00000000-0000-4000-8000-000000000911',
  'phase10-test-push-token-000000000000000000',
  'web',
  extensions.st_setsrid(extensions.st_makepoint(3.4, 6.5), 4326)::extensions.geography,
  now() - interval '48 hours'
);

insert into public.guardians (
  user_id, device_uuid, full_name, phone, is_verified, is_available,
  last_location, last_location_updated_at
) values (
  '00000000-0000-4000-8000-000000000901',
  '00000000-0000-4000-8000-000000000911',
  'Stale Location Guardian',
  '+2348000000901',
  true,
  true,
  extensions.st_setsrid(extensions.st_makepoint(3.4, 6.5), 4326)::extensions.geography,
  now() - interval '48 hours'
);

insert into public.error_logs (service, error_message, created_at)
values ('phase10-test', 'old operational record', now() - interval '31 days');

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

insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
select
  '00000000-0000-4000-8000-000000000902',
  'test_erasure_event',
  'alert',
  id,
  jsonb_build_object('private_detail', 'remove on erasure')
from public.alerts
where client_request_id = '00000000-0000-4000-8000-000000000922';

insert into public.chat_messages (alert_id, sender_user_id, sender_type, message)
select id, '00000000-0000-4000-8000-000000000902', 'citizen', 'private erasure test message'
from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000922';

insert into public.trusted_contacts (user_id, device_uuid, name, phone, relationship)
values (
  '00000000-0000-4000-8000-000000000902',
  '00000000-0000-4000-8000-000000000912',
  'Test Contact',
  '+2348000000992',
  'family'
);

insert into public.notification_deliveries (
  alert_id, recipient_user_id, event_type, title, body, data, idempotency_key, status
)
select id, '00000000-0000-4000-8000-000000000902', 'alert_created',
  'Test alert', 'Test notification', '{}'::jsonb, 'phase10-test-notification-922', 'accepted'
from public.alerts where client_request_id = '00000000-0000-4000-8000-000000000922';

insert into public.guardian_invites (
  token_hash, token_prefix, email, created_by, eligibility_verified_by,
  eligibility_verification_method, eligibility_verification_reference, expires_at
) values (
  repeat('a', 64),
  'aaaaaaaa',
  'phase10-active@example.invalid',
  '00000000-0000-4000-8000-000000000902',
  '00000000-0000-4000-8000-000000000902',
  'approved_provider',
  'PHASE10-REF-902',
  now() + interval '7 days'
);

insert into public.guardian_invites (
  token_hash, token_prefix, email, created_by, eligibility_verified_by,
  eligibility_verification_method, eligibility_verification_reference, expires_at
) values (
  repeat('b', 64),
  'bbbbbbbb',
  'phase10-privacy@example.invalid',
  '00000000-0000-4000-8000-000000000901',
  '00000000-0000-4000-8000-000000000901',
  'approved_provider',
  'PHASE10-REF-901',
  now() - interval '91 days'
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

select ok((select relrowsecurity from pg_class where oid = 'public.account_erasure_markers'::regclass),
  'account erasure markers have row-level security enabled');
select ok(not has_table_privilege('anon', 'public.account_erasure_markers', 'SELECT'),
  'anonymous users cannot read account erasure markers');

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

reset role;
update public.api_rate_limit_buckets
set expires_at = now() - interval '1 minute'
where user_id = '00000000-0000-4000-8000-000000000901' and action = 'phase10_test';
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select public.purge_expired_data();
reset role;
select is((select count(*)::integer from public.error_logs where service = 'phase10-test'),
  0, 'retention cleanup removes operational error logs after 30 days');
select is((select count(*)::integer from public.device_tokens
  where device_uuid = '00000000-0000-4000-8000-000000000911' and last_location is not null),
  0, 'retention cleanup clears stale precise device location');
select ok((select last_location is null and last_location_updated_at is null and is_available = false
  from public.guardians where user_id = '00000000-0000-4000-8000-000000000901'),
  'retention cleanup clears stale guardian location and availability');
select is((select count(*)::integer from public.api_rate_limit_buckets
  where user_id = '00000000-0000-4000-8000-000000000901' and action = 'phase10_test'),
  0, 'retention cleanup removes expired rate-limit buckets');
select is((select count(*)::integer from public.guardian_invites
  where token_prefix = 'bbbbbbbb'),
  0, 'retention cleanup removes expired guardian invitations after 90 days');

set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);

select throws_ok(
  $query$select public.erase_user_personal_data('00000000-0000-4000-8000-000000000902')$query$,
  'P0001', 'Resolve or cancel active alerts before account erasure',
  'active alerts block account erasure'
);

insert into public.guardian_alerts (alert_id, guardian_id, guardian_user_id, guardian_device_uuid, status)
select a.id, g.id, g.user_id, g.device_uuid, 'accepted'
from public.alerts a
cross join public.guardians g
where a.client_request_id = '00000000-0000-4000-8000-000000000922'
  and g.user_id = '00000000-0000-4000-8000-000000000901';

select throws_ok(
  $query$select public.erase_user_personal_data('00000000-0000-4000-8000-000000000901')$query$,
  'P0001', 'Complete or have an administrator revoke active guardian assignments before account erasure',
  'active guardian assignments block account erasure'
);

update public.guardian_alerts
set status = 'completed'
where guardian_user_id = '00000000-0000-4000-8000-000000000901';

insert into public.staff_members (user_id, role, is_active)
values ('00000000-0000-4000-8000-000000000901', 'platform_admin', true);

select throws_ok(
  $query$select public.erase_user_personal_data('00000000-0000-4000-8000-000000000901')$query$,
  'P0001', 'Active staff must be deactivated before account erasure',
  'active staff accounts cannot self-delete'
);

delete from public.staff_members where user_id = '00000000-0000-4000-8000-000000000901';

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
select is((select count(*)::integer from public.trusted_contacts where user_id = '00000000-0000-4000-8000-000000000902'),
  0, 'account erasure removes trusted contacts');
select is((select count(*)::integer from public.notification_deliveries where recipient_user_id = '00000000-0000-4000-8000-000000000902'),
  0, 'account erasure removes notification records');
select is((select count(*)::integer from public.guardian_invites where email = 'phase10-active@example.invalid'),
  0, 'account erasure removes invitations tied to the account');
select is((select count(*)::integer from public.audit_logs where action = 'account_personal_data_erased'),
  1, 'account erasure leaves a minimal non-identifying audit event');
select ok((public.erase_user_personal_data('00000000-0000-4000-8000-000000000902')->>'success')::boolean,
  'repeating personal-data erasure is safe');
select is((select count(*)::integer from public.audit_logs where action = 'account_personal_data_erased'),
  1, 'repeated erasure does not duplicate the anonymized audit event');
select is((select count(*)::integer from public.audit_logs
  where action = 'test_erasure_event' and actor_user_id is null and entity_id is null and metadata = '{}'::jsonb),
  1, 'account erasure anonymizes related audit actor, subject and metadata');

reset role;
select * from finish();
rollback;
