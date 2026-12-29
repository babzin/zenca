begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(21);

select has_table('public', 'trusted_contact_channel_consents',
  'trusted contact channel consent ledger exists');
select ok((select relrowsecurity from pg_class
  where oid = 'public.trusted_contact_channel_consents'::regclass),
  'consent ledger has row-level security enabled');
select ok(has_table_privilege('authenticated', 'public.trusted_contact_channel_consents', 'SELECT'),
  'owners can read their own consent status through RLS');
select ok(not has_table_privilege('authenticated', 'public.trusted_contact_channel_consents', 'INSERT'),
  'authenticated clients cannot create consent records');
select ok(not has_table_privilege('authenticated', 'public.trusted_contact_channel_consents', 'UPDATE'),
  'authenticated clients cannot self-grant or alter consent');
select ok(not has_table_privilege('authenticated', 'public.trusted_contact_channel_consents', 'DELETE'),
  'authenticated clients cannot erase the consent audit trail');
select ok(not has_table_privilege('anon', 'public.trusted_contact_channel_consents', 'SELECT'),
  'anonymous clients cannot read consent records');
select ok(not has_function_privilege('authenticated',
  'public.is_trusted_contact_channel_eligible(uuid,text)', 'EXECUTE'),
  'authenticated clients cannot call the private delivery eligibility guard');
select ok(has_function_privilege('service_role',
  'public.is_trusted_contact_channel_eligible(uuid,text)', 'EXECUTE'),
  'trusted backend code can check channel eligibility');

insert into auth.users (id, aud, role, email, encrypted_password)
values
  ('00000000-0000-4000-8000-000000000210', 'authenticated', 'authenticated', 'phase21-owner@example.invalid', ''),
  ('00000000-0000-4000-8000-000000000211', 'authenticated', 'authenticated', 'phase21-other@example.invalid', '');

insert into public.citizen_devices (device_uuid, user_id, platform)
values
  ('00000000-0000-4000-8000-000000000220', '00000000-0000-4000-8000-000000000210', 'web'),
  ('00000000-0000-4000-8000-000000000221', '00000000-0000-4000-8000-000000000211', 'web');

insert into public.trusted_contacts (id, user_id, device_uuid, name, phone)
values
  ('00000000-0000-4000-8000-000000000230', '00000000-0000-4000-8000-000000000210',
   '00000000-0000-4000-8000-000000000220', 'Owner Contact', '+2348012345678'),
  ('00000000-0000-4000-8000-000000000231', '00000000-0000-4000-8000-000000000211',
   '00000000-0000-4000-8000-000000000221', 'Other Contact', '+2348098765432');

insert into public.trusted_contact_channel_consents (
  trusted_contact_id, user_id, channel, consent_status
)
values (
  '00000000-0000-4000-8000-000000000230',
  '00000000-0000-4000-8000-000000000210',
  'sms',
  'pending'
);

insert into public.trusted_contact_channel_consents (
  trusted_contact_id, user_id, channel, consent_status,
  phone_e164_snapshot, consented_at, consent_source, consent_version, evidence_hash
)
values
  (
    '00000000-0000-4000-8000-000000000230',
    '00000000-0000-4000-8000-000000000210',
    'whatsapp', 'consented', '+2348012345678', now(),
    'contact_confirmation_link', 'v1', repeat('a', 64)
  ),
  (
    '00000000-0000-4000-8000-000000000231',
    '00000000-0000-4000-8000-000000000211',
    'sms', 'consented', '+2348098765432', now(),
    'provider_verified', 'v1', repeat('b', 64)
  ),
  (
    '00000000-0000-4000-8000-000000000231',
    '00000000-0000-4000-8000-000000000211',
    'whatsapp', 'consented', '+2348098765432', now(),
    'contact_confirmation_link', 'v2', repeat('d', 64)
  );

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000210', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select is((select count(*)::integer from public.trusted_contact_channel_consents), 2,
  'an owner can read their own per-channel consent records but not another account');
reset role;

set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);

select throws_ok(
  $query$insert into public.trusted_contact_channel_consents (
    trusted_contact_id, user_id, channel, consent_status
  ) values (
    '00000000-0000-4000-8000-000000000230',
    '00000000-0000-4000-8000-000000000210',
    'telegram', 'pending'
  )$query$,
  '23514',
  null,
  'unsupported message channels cannot be added to the consent ledger'
);

select throws_ok(
  $query$insert into public.trusted_contact_channel_consents (
    trusted_contact_id, user_id, channel, consent_status, phone_e164_snapshot,
    consented_at, consent_source, consent_version
  ) values (
    '00000000-0000-4000-8000-000000000230',
    '00000000-0000-4000-8000-000000000210',
    'sms', 'consented', '+2348012345678', now(),
    'contact_confirmation_link', 'v1'
  )$query$,
  '23514',
  null,
  'consent cannot be recorded without an evidence hash'
);

select throws_ok(
  $query$insert into public.trusted_contact_channel_consents (
    trusted_contact_id, user_id, channel, consent_status, phone_e164_snapshot
  ) values (
    '00000000-0000-4000-8000-000000000230',
    '00000000-0000-4000-8000-000000000210',
    'sms', 'pending', '08012345678'
  )$query$,
  '23514',
  null,
  'consent phone snapshots must be valid E.164 numbers'
);
select is(public.is_trusted_contact_channel_eligible(
  '00000000-0000-4000-8000-000000000230', 'sms'
), false, 'pending SMS consent is never eligible for delivery');
select is(public.is_trusted_contact_channel_eligible(
  '00000000-0000-4000-8000-000000000230', 'whatsapp'
), false, 'consent alone is ineligible until channel ownership verification');
select is(public.is_trusted_contact_channel_eligible(
  '00000000-0000-4000-8000-000000000230', 'voice'
), false, 'unsupported channels are never eligible');
select is(public.is_trusted_contact_channel_eligible(
  '00000000-0000-4000-8000-000000000999', 'sms'
), false, 'unknown contacts are never eligible');

update public.trusted_contacts
set phone = '+2348012345679'
where id = '00000000-0000-4000-8000-000000000230';
select is(public.is_trusted_contact_channel_eligible(
  '00000000-0000-4000-8000-000000000230', 'whatsapp'
), false, 'changing the phone number invalidates the old channel consent snapshot');

update public.trusted_contact_channel_consents
set consent_status = 'withdrawn',
    revoked_at = now(),
    evidence_hash = repeat('c', 64),
    updated_at = now()
where trusted_contact_id = '00000000-0000-4000-8000-000000000230'
  and channel = 'whatsapp';
select is(public.is_trusted_contact_channel_eligible(
  '00000000-0000-4000-8000-000000000230', 'whatsapp'
), false, 'withdrawn consent is immediately ineligible');

select is(public.is_trusted_contact_channel_eligible(
  '00000000-0000-4000-8000-000000000231', 'sms'
), false, 'another contact consent remains blocked without channel verification');

select is(public.is_trusted_contact_channel_eligible(
  '00000000-0000-4000-8000-000000000231', 'whatsapp'
), false, 'consent captured under an unsupported wording version is not eligible');

reset role;

select * from finish();
rollback;
