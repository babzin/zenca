begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(35);

select has_table('public', 'trusted_contact_consent_invites',
  'contact consent invitation table exists');
select ok((select relrowsecurity from pg_class
  where oid = 'public.trusted_contact_consent_invites'::regclass),
  'consent invitation table has row-level security enabled');
select ok(not has_table_privilege('anon', 'public.trusted_contact_consent_invites', 'SELECT'),
  'anonymous clients cannot read invitation token hashes');
select ok(not has_table_privilege('authenticated', 'public.trusted_contact_consent_invites', 'SELECT'),
  'authenticated owners cannot read raw invitation metadata');
select ok(not has_table_privilege('authenticated', 'public.trusted_contact_consent_invites', 'INSERT'),
  'authenticated clients cannot create invitation rows directly');
select ok(not has_table_privilege('authenticated', 'public.trusted_contact_consent_invites', 'UPDATE'),
  'authenticated clients cannot alter invitation decisions directly');
select ok(not has_table_privilege('authenticated', 'public.trusted_contact_consent_invites', 'DELETE'),
  'authenticated clients cannot erase invitation history');
select ok(has_function_privilege('authenticated',
  'public.create_trusted_contact_consent_invite(uuid,text)', 'EXECUTE'),
  'authenticated owners can create invitations through the owner-bound RPC');
select ok(not has_function_privilege('authenticated',
  'public.get_trusted_contact_consent_invite(text)', 'EXECUTE'),
  'unauthenticated contact preview is available only through the trusted Edge Function');
select ok(not has_function_privilege('authenticated',
  'public.resolve_trusted_contact_consent_invite(text,text,text,text)', 'EXECUTE'),
  'contacts cannot bypass the public Edge Function and call the resolver directly');
select ok(has_function_privilege('service_role',
  'public.get_trusted_contact_consent_invite(text)', 'EXECUTE'),
  'service role can preview token-hash invitations');
select ok(has_function_privilege('service_role',
  'public.resolve_trusted_contact_consent_invite(text,text,text,text)', 'EXECUTE'),
  'service role can resolve contact decisions');

insert into auth.users (id, aud, role, email, encrypted_password)
values
  ('00000000-0000-4000-8000-000000000310', 'authenticated', 'authenticated', 'phase22-owner@example.invalid', ''),
  ('00000000-0000-4000-8000-000000000311', 'authenticated', 'authenticated', 'phase22-other@example.invalid', '');

insert into public.citizen_devices (device_uuid, user_id, platform)
values
  ('00000000-0000-4000-8000-000000000320', '00000000-0000-4000-8000-000000000310', 'web'),
  ('00000000-0000-4000-8000-000000000321', '00000000-0000-4000-8000-000000000311', 'web');

insert into public.trusted_contacts (id, user_id, device_uuid, name, phone)
values
  ('00000000-0000-4000-8000-000000000330', '00000000-0000-4000-8000-000000000310',
   '00000000-0000-4000-8000-000000000320', 'Owner Contact', '+2348012345678'),
  ('00000000-0000-4000-8000-000000000331', '00000000-0000-4000-8000-000000000311',
   '00000000-0000-4000-8000-000000000321', 'Other Contact', '+2348098765432');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000310', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

select throws_ok(
  $query$select public.create_trusted_contact_consent_invite(
    '00000000-0000-4000-8000-000000000331', 'sms'
  )$query$,
  '42501',
  null,
  'an owner cannot create an invitation for another account contact'
);

select set_config(
  'test.phase22_sms_token',
  public.create_trusted_contact_consent_invite(
    '00000000-0000-4000-8000-000000000330', 'sms'
  )->>'token',
  true
);
select set_config(
  'test.phase22_sms_hash',
  encode(extensions.digest(convert_to(current_setting('test.phase22_sms_token'), 'UTF8'), 'sha256'), 'hex'),
  true
);

select ok(current_setting('test.phase22_sms_token') ~ '^[0-9a-f]{64}
select is((public.get_trusted_contact_consent_invite(
  current_setting('test.phase22_sms_hash')
)->>'status'), 'pending',
  'valid invitation preview returns pending status');
select is(right(public.get_trusted_contact_consent_invite(
  current_setting('test.phase22_sms_hash')
)->>'phone_masked', 4), '5678',
  'public preview reveals only the final four phone digits');

select is((public.resolve_trusted_contact_consent_invite(
  current_setting('test.phase22_sms_hash'), 'accept', 'v1', repeat('a', 64)
)->>'status'), 'consented',
  'contact can explicitly accept the requested channel');
select is(public.is_trusted_contact_channel_eligible(
  '00000000-0000-4000-8000-000000000330', 'sms'
), true,
  'accepted contact consent passes the server-side delivery guard');

select is((public.resolve_trusted_contact_consent_invite(
  current_setting('test.phase22_sms_hash'), 'accept', 'v1', repeat('a', 64)
)->>'already_recorded'), 'true',
  'repeating the same acceptance is idempotent');

update public.trusted_contact_consent_invites
set created_at = now() - interval '2 days',
    expires_at = now() - interval '1 day'
where token_hash = current_setting('test.phase22_sms_hash');

select is((public.get_trusted_contact_consent_invite(
  current_setting('test.phase22_sms_hash')
)->>'can_withdraw'), 'true',
  'accepted contact can still withdraw using the original link after invitation expiry');

select is((public.resolve_trusted_contact_consent_invite(
  current_setting('test.phase22_sms_hash'), 'accept', 'v1', repeat('a', 64)
)->>'already_recorded'), 'true',
  'repeated acceptance remains idempotent after invitation expiry');

select is((public.resolve_trusted_contact_consent_invite(
  current_setting('test.phase22_sms_hash'), 'withdraw', 'v1', repeat('b', 64)
)->>'status'), 'withdrawn',
  'contact can withdraw consent after the initial invitation window');

select is((public.resolve_trusted_contact_consent_invite(
  current_setting('test.phase22_sms_hash'), 'withdraw', 'v1', repeat('b', 64)
)->>'already_recorded'), 'true',
  'repeated withdrawal remains idempotent');
select is(public.is_trusted_contact_channel_eligible(
  '00000000-0000-4000-8000-000000000330', 'sms'
), false,
  'withdrawal immediately blocks future channel delivery');

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000310', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
  'test.phase22_whatsapp_token',
  public.create_trusted_contact_consent_invite(
    '00000000-0000-4000-8000-000000000330', 'whatsapp'
  )->>'token',
  true
);
select set_config(
  'test.phase22_whatsapp_hash',
  encode(extensions.digest(convert_to(current_setting('test.phase22_whatsapp_token'), 'UTF8'), 'sha256'), 'hex'),
  true
);

reset role;
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select is((public.resolve_trusted_contact_consent_invite(
  current_setting('test.phase22_whatsapp_hash'), 'decline', 'v1', repeat('c', 64)
)->>'status'), 'declined',
  'contact can explicitly decline a separate channel');
select is(public.is_trusted_contact_channel_eligible(
  '00000000-0000-4000-8000-000000000330', 'whatsapp'
), false,
  'declined channel is never eligible for delivery');

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000310', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
  'test.phase22_expired_token',
  public.create_trusted_contact_consent_invite(
    '00000000-0000-4000-8000-000000000330', 'sms'
  )->>'token',
  true
);
select set_config(
  'test.phase22_expired_hash',
  encode(extensions.digest(convert_to(current_setting('test.phase22_expired_token'), 'UTF8'), 'sha256'), 'hex'),
  true
);

reset role;
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
update public.trusted_contact_consent_invites
set created_at = now() - interval '2 minutes',
    expires_at = now() - interval '1 minute'
where token_hash = current_setting('test.phase22_expired_hash');
select is((public.get_trusted_contact_consent_invite(
  current_setting('test.phase22_expired_hash')
)->>'status'), 'expired',
  'unanswered invitations expire');
select throws_ok(
  $query$select public.resolve_trusted_contact_consent_invite(
    current_setting('test.phase22_expired_hash'), 'accept', 'v1', repeat('d', 64)
  )$query$,
  '22023',
  null,
  'an expired pending invitation cannot be accepted'
);

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000310', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
  'test.phase22_replacement_token',
  public.create_trusted_contact_consent_invite(
    '00000000-0000-4000-8000-000000000330', 'sms'
  )->>'token',
  true
);
select set_config(
  'test.phase22_replacement_hash',
  encode(extensions.digest(convert_to(current_setting('test.phase22_replacement_token'), 'UTF8'), 'sha256'), 'hex'),
  true
);

reset role;
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select is((public.get_trusted_contact_consent_invite(
  current_setting('test.phase22_expired_hash')
)->>'status'), 'invalidated',
  'creating a replacement invitation revokes the previous pending link');
select is((public.get_trusted_contact_consent_invite(
  current_setting('test.phase22_replacement_hash')
)->>'status'), 'pending',
  'replacement invitation remains active');

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000310', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
  'test.phase22_changed_token',
  public.create_trusted_contact_consent_invite(
    '00000000-0000-4000-8000-000000000330', 'whatsapp'
  )->>'token',
  true
);
select set_config(
  'test.phase22_changed_hash',
  encode(extensions.digest(convert_to(current_setting('test.phase22_changed_token'), 'UTF8'), 'sha256'), 'hex'),
  true
);

reset role;
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
update public.trusted_contacts
set phone = '+2348012345679'
where id = '00000000-0000-4000-8000-000000000330';
select is((public.get_trusted_contact_consent_invite(
  current_setting('test.phase22_changed_hash')
)->>'status'), 'invalidated',
  'changing the saved phone number invalidates outstanding consent links');
select throws_ok(
  $query$select public.resolve_trusted_contact_consent_invite(
    current_setting('test.phase22_changed_hash'), 'accept', 'v1', repeat('e', 64)
  )$query$,
  '22023',
  null,
  'an invitation cannot grant consent to a phone number that has changed'
);

update public.trusted_contacts
set phone = '08012345678'
where id = '00000000-0000-4000-8000-000000000330';
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000310', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select throws_ok(
  $query$select public.create_trusted_contact_consent_invite(
    '00000000-0000-4000-8000-000000000330', 'sms'
  )$query$,
  '22023',
  null,
  'consent invitations require an E.164 phone number'
);

reset role;
select * from finish();
rollback;
,
  'owner receives a high-entropy 256-bit invitation token');

reset role;
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);

select is((select token_hash from public.trusted_contact_consent_invites
  where token_hash = current_setting('test.phase22_sms_hash')),
  current_setting('test.phase22_sms_hash'),
  'database stores only the SHA-256 token hash');
select is((select consent_status from public.trusted_contact_channel_consents
  where trusted_contact_id = '00000000-0000-4000-8000-000000000330' and channel = 'sms'),
  'pending',
  'creating an invitation moves only that channel to pending');

select is((public.get_trusted_contact_consent_invite(
  current_setting('test.phase22_sms_hash')
)->>'status'), 'pending',
  'valid invitation preview returns pending status');
select is(right(public.get_trusted_contact_consent_invite(
  current_setting('test.phase22_sms_hash')
)->>'phone_masked', 4), '5678',
  'public preview reveals only the final four phone digits');

select is((public.resolve_trusted_contact_consent_invite(
  current_setting('test.phase22_sms_hash'), 'accept', 'v1', repeat('a', 64)
)->>'status'), 'consented',
  'contact can explicitly accept the requested channel');
select is(public.is_trusted_contact_channel_eligible(
  '00000000-0000-4000-8000-000000000330', 'sms'
), true,
  'accepted contact consent passes the server-side delivery guard');

select is((public.resolve_trusted_contact_consent_invite(
  current_setting('test.phase22_sms_hash'), 'accept', 'v1', repeat('a', 64)
)->>'already_recorded'), 'true',
  'repeating the same acceptance is idempotent');

update public.trusted_contact_consent_invites
set created_at = now() - interval '2 days',
    expires_at = now() - interval '1 day'
where token_hash = current_setting('test.phase22_sms_hash');

select is((public.get_trusted_contact_consent_invite(
  current_setting('test.phase22_sms_hash')
)->>'can_withdraw'), 'true',
  'accepted contact can still withdraw using the original link after invitation expiry');

select is((public.resolve_trusted_contact_consent_invite(
  current_setting('test.phase22_sms_hash'), 'accept', 'v1', repeat('a', 64)
)->>'already_recorded'), 'true',
  'repeated acceptance remains idempotent after invitation expiry');

select is((public.resolve_trusted_contact_consent_invite(
  current_setting('test.phase22_sms_hash'), 'withdraw', 'v1', repeat('b', 64)
)->>'status'), 'withdrawn',
  'contact can withdraw consent after the initial invitation window');

select is((public.resolve_trusted_contact_consent_invite(
  current_setting('test.phase22_sms_hash'), 'withdraw', 'v1', repeat('b', 64)
)->>'already_recorded'), 'true',
  'repeated withdrawal remains idempotent');
select is(public.is_trusted_contact_channel_eligible(
  '00000000-0000-4000-8000-000000000330', 'sms'
), false,
  'withdrawal immediately blocks future channel delivery');

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000310', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
  'test.phase22_whatsapp_token',
  public.create_trusted_contact_consent_invite(
    '00000000-0000-4000-8000-000000000330', 'whatsapp'
  )->>'token',
  true
);
select set_config(
  'test.phase22_whatsapp_hash',
  encode(extensions.digest(convert_to(current_setting('test.phase22_whatsapp_token'), 'UTF8'), 'sha256'), 'hex'),
  true
);

reset role;
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select is((public.resolve_trusted_contact_consent_invite(
  current_setting('test.phase22_whatsapp_hash'), 'decline', 'v1', repeat('c', 64)
)->>'status'), 'declined',
  'contact can explicitly decline a separate channel');
select is(public.is_trusted_contact_channel_eligible(
  '00000000-0000-4000-8000-000000000330', 'whatsapp'
), false,
  'declined channel is never eligible for delivery');

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000310', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
  'test.phase22_expired_token',
  public.create_trusted_contact_consent_invite(
    '00000000-0000-4000-8000-000000000330', 'sms'
  )->>'token',
  true
);
select set_config(
  'test.phase22_expired_hash',
  encode(extensions.digest(convert_to(current_setting('test.phase22_expired_token'), 'UTF8'), 'sha256'), 'hex'),
  true
);

reset role;
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
update public.trusted_contact_consent_invites
set created_at = now() - interval '2 minutes',
    expires_at = now() - interval '1 minute'
where token_hash = current_setting('test.phase22_expired_hash');
select is((public.get_trusted_contact_consent_invite(
  current_setting('test.phase22_expired_hash')
)->>'status'), 'expired',
  'unanswered invitations expire');
select throws_ok(
  $query$select public.resolve_trusted_contact_consent_invite(
    current_setting('test.phase22_expired_hash'), 'accept', 'v1', repeat('d', 64)
  )$query$,
  '22023',
  null,
  'an expired pending invitation cannot be accepted'
);

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000310', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
  'test.phase22_replacement_token',
  public.create_trusted_contact_consent_invite(
    '00000000-0000-4000-8000-000000000330', 'sms'
  )->>'token',
  true
);
select set_config(
  'test.phase22_replacement_hash',
  encode(extensions.digest(convert_to(current_setting('test.phase22_replacement_token'), 'UTF8'), 'sha256'), 'hex'),
  true
);

reset role;
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select is((public.get_trusted_contact_consent_invite(
  current_setting('test.phase22_expired_hash')
)->>'status'), 'invalidated',
  'creating a replacement invitation revokes the previous pending link');
select is((public.get_trusted_contact_consent_invite(
  current_setting('test.phase22_replacement_hash')
)->>'status'), 'pending',
  'replacement invitation remains active');

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000310', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
  'test.phase22_changed_token',
  public.create_trusted_contact_consent_invite(
    '00000000-0000-4000-8000-000000000330', 'whatsapp'
  )->>'token',
  true
);
select set_config(
  'test.phase22_changed_hash',
  encode(extensions.digest(convert_to(current_setting('test.phase22_changed_token'), 'UTF8'), 'sha256'), 'hex'),
  true
);

reset role;
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
update public.trusted_contacts
set phone = '+2348012345679'
where id = '00000000-0000-4000-8000-000000000330';
select is((public.get_trusted_contact_consent_invite(
  current_setting('test.phase22_changed_hash')
)->>'status'), 'invalidated',
  'changing the saved phone number invalidates outstanding consent links');
select throws_ok(
  $query$select public.resolve_trusted_contact_consent_invite(
    current_setting('test.phase22_changed_hash'), 'accept', 'v1', repeat('e', 64)
  )$query$,
  '22023',
  null,
  'an invitation cannot grant consent to a phone number that has changed'
);

update public.trusted_contacts
set phone = '08012345678'
where id = '00000000-0000-4000-8000-000000000330';
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000310', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select throws_ok(
  $query$select public.create_trusted_contact_consent_invite(
    '00000000-0000-4000-8000-000000000330', 'sms'
  )$query$,
  '22023',
  null,
  'consent invitations require an E.164 phone number'
);

reset role;
select * from finish();
rollback;
