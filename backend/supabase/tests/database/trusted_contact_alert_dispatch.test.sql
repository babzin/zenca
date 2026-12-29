begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(18);

select has_table('public','trusted_contact_alert_deliveries','trusted-contact dispatch outbox exists');
select ok((select relrowsecurity from pg_class where oid='public.trusted_contact_alert_deliveries'::regclass),'outbox has RLS enabled');
select ok(not has_table_privilege('anon','public.trusted_contact_alert_deliveries','SELECT'),'anonymous clients cannot read dispatch rows');
select ok(not has_table_privilege('authenticated','public.trusted_contact_alert_deliveries','SELECT'),'authenticated clients cannot read dispatch rows');
select ok(not has_table_privilege('authenticated','public.trusted_contact_alert_deliveries','INSERT'),'clients cannot enqueue dispatch rows');
select ok(not has_function_privilege('authenticated','public.enqueue_trusted_contact_alert_deliveries(uuid)','EXECUTE'),'only service role can enqueue');
select ok(not has_function_privilege('authenticated','public.claim_trusted_contact_alert_deliveries(uuid,integer)','EXECUTE'),'only service role can claim');
select ok(not has_function_privilege('authenticated','public.complete_trusted_contact_alert_delivery(uuid,uuid,text)','EXECUTE'),'clients cannot complete provider dispatch');
select ok(not has_function_privilege('authenticated','public.fail_trusted_contact_alert_delivery(uuid,uuid,text,boolean)','EXECUTE'),'clients cannot mutate dispatch failures');

insert into auth.users(id,aud,role,email,encrypted_password) values
('00000000-0000-4000-8000-000000000810','authenticated','authenticated','phase28-owner@example.invalid','');
insert into public.citizen_devices(device_uuid,user_id,platform) values
('00000000-0000-4000-8000-000000000820','00000000-0000-4000-8000-000000000810','web');
insert into public.trusted_contacts(id,user_id,device_uuid,name,phone) values
('00000000-0000-4000-8000-000000000830','00000000-0000-4000-8000-000000000810','00000000-0000-4000-8000-000000000820','Dispatch Contact','+2348012345678');
insert into public.alerts(id,user_id,device_uuid,text,category,location,is_guardian_alert,alert_status,deleted)
values ('00000000-0000-4000-8000-000000000840','00000000-0000-4000-8000-000000000810','00000000-0000-4000-8000-000000000820','private incident details','other',extensions.st_setsrid(extensions.st_makepoint(3.4,6.5),4326)::extensions.geography,true,'pending',false);

set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
select is((public.enqueue_trusted_contact_alert_deliveries('00000000-0000-4000-8000-000000000840')->>'queued')::integer,0,'no contact is queued without consent and channel verification');
insert into public.trusted_contact_channel_consents(
 trusted_contact_id,user_id,channel,consent_status,phone_e164_snapshot,consented_at,
 consent_source,consent_version,evidence_hash
) values ('00000000-0000-4000-8000-000000000830','00000000-0000-4000-8000-000000000810','sms','consented','+2348012345678',now(),'contact_confirmation_link','v1',repeat('a',64));
select is((public.enqueue_trusted_contact_alert_deliveries('00000000-0000-4000-8000-000000000840')->>'queued')::integer,0,'consent without provider verification is not queued');
select public.record_trusted_contact_channel_verification('00000000-0000-4000-8000-000000000830','sms','+2348012345678','sms_otp',repeat('b',64));
select is((public.enqueue_trusted_contact_alert_deliveries('00000000-0000-4000-8000-000000000840')->>'queued')::integer,1,'only verified and consented SMS channel is queued');
select is((select count(*)::integer from public.trusted_contact_alert_deliveries where alert_id='00000000-0000-4000-8000-000000000840'),1,'one channel creates one independent outbox row');
select is((select count(*)::integer from public.claim_trusted_contact_alert_deliveries('00000000-0000-4000-8000-000000000850',10)),1,'eligible row can be claimed by a worker');
select is(public.complete_trusted_contact_alert_delivery((select id from public.trusted_contact_alert_deliveries limit 1),'00000000-0000-4000-8000-000000000850',repeat('c',64)),true,'provider acceptance can be recorded with hashed provider id only');
select is((select status from public.trusted_contact_alert_deliveries limit 1),'accepted','provider acceptance is not represented as delivered');

reset role;
update public.alerts set alert_status='cancelled' where id='00000000-0000-4000-8000-000000000840';
select is((select count(*)::integer from public.trusted_contact_alert_deliveries where alert_id='00000000-0000-4000-8000-000000000840' and status='cancelled'),0,'already accepted provider submissions are not retroactively labelled cancelled');
set local role authenticated;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000810',true);
select throws_ok($q$select public.enqueue_trusted_contact_alert_deliveries('00000000-0000-4000-8000-000000000840')$q$,'42501',null,'authenticated clients cannot enqueue');
select * from finish();
rollback;
