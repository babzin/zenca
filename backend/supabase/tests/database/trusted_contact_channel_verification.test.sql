begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(22);

select has_table('public','trusted_contact_channel_verifications','verification evidence table exists');
select ok((select relrowsecurity from pg_class where oid='public.trusted_contact_channel_verifications'::regclass),'verification evidence table has RLS');
select ok(not has_table_privilege('anon','public.trusted_contact_channel_verifications','SELECT'),'anonymous clients cannot read verification evidence');
select ok(not has_table_privilege('authenticated','public.trusted_contact_channel_verifications','SELECT'),'owners cannot read private verification evidence directly');
select ok(not has_table_privilege('authenticated','public.trusted_contact_channel_verifications','INSERT'),'clients cannot self-record verification');
select ok(not has_table_privilege('authenticated','public.trusted_contact_channel_verifications','UPDATE'),'clients cannot alter verification evidence');
select ok(not has_table_privilege('authenticated','public.trusted_contact_channel_verifications','DELETE'),'clients cannot erase verification evidence');
select ok(not has_function_privilege('authenticated','public.record_trusted_contact_channel_verification(uuid,text,text,text,text)','EXECUTE'),'only service role can record provider verification');
select ok(has_function_privilege('authenticated','public.get_trusted_contact_channel_verification_status(uuid)','EXECUTE'),'authenticated owner can read safe verification status');
select ok(has_function_privilege('service_role','public.is_trusted_contact_channel_eligible(uuid,text)','EXECUTE'),'trusted backend can check final eligibility');

insert into auth.users(id,aud,role,email,encrypted_password) values
('00000000-0000-4000-8000-000000000410','authenticated','authenticated','phase23-owner@example.invalid',''),
('00000000-0000-4000-8000-000000000411','authenticated','authenticated','phase23-other@example.invalid','');
insert into public.citizen_devices(device_uuid,user_id,platform) values
('00000000-0000-4000-8000-000000000420','00000000-0000-4000-8000-000000000410','web'),
('00000000-0000-4000-8000-000000000421','00000000-0000-4000-8000-000000000411','web');
insert into public.trusted_contacts(id,user_id,device_uuid,name,phone) values
('00000000-0000-4000-8000-000000000430','00000000-0000-4000-8000-000000000410','00000000-0000-4000-8000-000000000420','Owner Contact','+2348012345678'),
('00000000-0000-4000-8000-000000000431','00000000-0000-4000-8000-000000000411','00000000-0000-4000-8000-000000000421','Other Contact','+2348098765432');
insert into public.trusted_contact_channel_consents(
 trusted_contact_id,user_id,channel,consent_status,phone_e164_snapshot,consented_at,
 consent_source,consent_version,evidence_hash
) values
('00000000-0000-4000-8000-000000000430','00000000-0000-4000-8000-000000000410','sms','consented','+2348012345678',now(),'contact_confirmation_link','v1',repeat('a',64)),
('00000000-0000-4000-8000-000000000430','00000000-0000-4000-8000-000000000410','whatsapp','consented','+2348012345678',now(),'contact_confirmation_link','v1',repeat('b',64));

set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
select is(public.is_trusted_contact_channel_eligible('00000000-0000-4000-8000-000000000430','sms'),false,'consent alone is insufficient before phone channel verification');
select throws_ok($q$select public.record_trusted_contact_channel_verification('00000000-0000-4000-8000-000000000430','sms','+2348012345678','whatsapp_otp',repeat('c',64))$q$,'22023',null,'SMS cannot be verified with a WhatsApp challenge');
select throws_ok($q$select public.record_trusted_contact_channel_verification('00000000-0000-4000-8000-000000000430','sms','+2348099999999','sms_otp',repeat('c',64))$q$,'22023',null,'verification cannot be attached to a stale or unrelated phone snapshot');
select throws_ok($q$select public.record_trusted_contact_channel_verification('00000000-0000-4000-8000-000000000430','sms','+2348012345678','sms_otp','not-a-hash')$q$,'22023',null,'verification requires hashed provider evidence');
select is((public.record_trusted_contact_channel_verification('00000000-0000-4000-8000-000000000430','sms','+2348012345678','sms_otp',repeat('c',64))->>'status'),'verified','service role can record provider-confirmed SMS verification');
select is(public.is_trusted_contact_channel_eligible('00000000-0000-4000-8000-000000000430','sms'),true,'consent plus current verified SMS channel passes delivery guard');
select is(public.is_trusted_contact_channel_eligible('00000000-0000-4000-8000-000000000430','whatsapp'),false,'SMS verification does not verify WhatsApp');

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000410',true);
select set_config('request.jwt.claim.role','authenticated',true);
select is((public.get_trusted_contact_channel_verification_status('00000000-0000-4000-8000-000000000430')->0->>'status'),'verified','owner sees safe verified status for own contact');
select is((public.get_trusted_contact_channel_verification_status('00000000-0000-4000-8000-000000000430')->1->>'status'),'not_verified','owner sees independent unverified WhatsApp status');
select throws_ok($q$select public.get_trusted_contact_channel_verification_status('00000000-0000-4000-8000-000000000431')$q$,'42501',null,'owner cannot inspect another account contact verification status');

reset role;
set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
update public.trusted_contacts set phone='+2348012345679' where id='00000000-0000-4000-8000-000000000430';
select is(public.is_trusted_contact_channel_eligible('00000000-0000-4000-8000-000000000430','sms'),false,'changing the contact number immediately invalidates prior verification');
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000410',true);
select set_config('request.jwt.claim.role','authenticated',true);
select is((public.get_trusted_contact_channel_verification_status('00000000-0000-4000-8000-000000000430')->0->>'status'),'number_changed','safe status identifies a changed phone snapshot');

reset role;
select * from finish();
rollback;
