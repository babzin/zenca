begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(14);

select has_table('public','trusted_contact_provider_status_events','private provider callback ledger exists');
select ok(not has_table_privilege('authenticated','public.trusted_contact_provider_status_events','SELECT'),'clients cannot read provider callback ledger');
select ok(not has_function_privilege('authenticated','public.record_trusted_contact_alert_delivery_status(text,text,text)','EXECUTE'),'clients cannot forge provider status callbacks');

insert into auth.users(id,aud,role,email,encrypted_password,raw_user_meta_data) values
('00000000-0000-4000-8000-000000000860','authenticated','authenticated','phase29-owner@example.invalid','','{"full_name":"Phase 29 Owner"}');
insert into public.citizen_devices(device_uuid,user_id,platform) values
('00000000-0000-4000-8000-000000000861','00000000-0000-4000-8000-000000000860','web');
insert into public.trusted_contacts(id,user_id,device_uuid,name,phone) values
('00000000-0000-4000-8000-000000000862','00000000-0000-4000-8000-000000000860','00000000-0000-4000-8000-000000000861','Verified Contact','+2348012345678');
insert into public.alerts(id,user_id,device_uuid,text,category,location,is_guardian_alert,alert_status,deleted)
values ('00000000-0000-4000-8000-000000000863','00000000-0000-4000-8000-000000000860','00000000-0000-4000-8000-000000000861','private description must not be sent','accident',extensions.st_setsrid(extensions.st_makepoint(3.4,6.5),4326)::extensions.geography,true,'pending',false);
insert into public.trusted_contact_channel_consents(
 trusted_contact_id,user_id,channel,consent_status,phone_e164_snapshot,consented_at,
 consent_source,consent_version,evidence_hash
) values
 ('00000000-0000-4000-8000-000000000862','00000000-0000-4000-8000-000000000860','sms','consented','+2348012345678',now(),'contact_confirmation_link','v1',repeat('a',64)),
 ('00000000-0000-4000-8000-000000000862','00000000-0000-4000-8000-000000000860','whatsapp','consented','+2348012345678',now(),'contact_confirmation_link','v1',repeat('b',64));

set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
select public.record_trusted_contact_channel_verification('00000000-0000-4000-8000-000000000862','sms','+2348012345678','sms_otp',repeat('c',64));
select public.record_trusted_contact_channel_verification('00000000-0000-4000-8000-000000000862','whatsapp','+2348012345678','whatsapp_otp',repeat('d',64));

select is((public.enqueue_trusted_contact_alert_deliveries('00000000-0000-4000-8000-000000000863')->>'queued')::integer,2,'both explicitly consented and verified channels are queued independently');
create temporary table phase29_claimed as
select * from public.claim_trusted_contact_alert_deliveries('00000000-0000-4000-8000-000000000864',10);
select is((select count(*)::integer from phase29_claimed),2,'worker can claim both eligible channel deliveries');
select ok((select bool_and(map_url like 'https://maps.google.com/?q=%') from phase29_claimed),'worker receives a map link for the emergency alert');

select is(public.complete_trusted_contact_alert_delivery(
 (select delivery_id from phase29_claimed where channel='sms'),
 '00000000-0000-4000-8000-000000000864',repeat('e',64)
),true,'SMS provider acceptance is recorded against the worker lease');
select is(public.record_trusted_contact_alert_delivery_status(repeat('e',64),'delivered',null),true,'signed provider delivery status can update the matching delivery');
select is((select status from public.trusted_contact_alert_deliveries where channel='sms' and alert_id='00000000-0000-4000-8000-000000000863'),'delivered','SMS delivery receipt advances accepted message to delivered');

select is(public.complete_trusted_contact_alert_delivery(
 (select delivery_id from phase29_claimed where channel='whatsapp'),
 '00000000-0000-4000-8000-000000000864',repeat('f',64)
),true,'WhatsApp provider acceptance is recorded independently');
select is(public.record_trusted_contact_alert_delivery_status(repeat('f',64),'undelivered','TWILIO_30003'),true,'undelivered callback is recorded');
select is((select status from public.trusted_contact_alert_deliveries where channel='whatsapp' and alert_id='00000000-0000-4000-8000-000000000863'),'failed','WhatsApp undelivered receipt is not reported as delivered');
select is(public.record_trusted_contact_alert_delivery_status(repeat('f',64),'delivered',null),true,'out-of-order callback is accepted idempotently');
select is((select status from public.trusted_contact_alert_deliveries where channel='whatsapp' and alert_id='00000000-0000-4000-8000-000000000863'),'failed','terminal undelivered status cannot be overwritten by a later callback');

select * from finish();
rollback;
