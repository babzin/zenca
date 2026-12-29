begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(6);

select ok(to_regprocedure('public.get_trusted_contact_channel_verification_target(text)') is not null,'private verification target RPC exists');
select ok(not has_function_privilege('anon','public.get_trusted_contact_channel_verification_target(text)','EXECUTE'),'anonymous users cannot call private target RPC');
select ok(not has_function_privilege('authenticated','public.get_trusted_contact_channel_verification_target(text)','EXECUTE'),'authenticated users cannot call private target RPC');
select ok(has_function_privilege('service_role','public.get_trusted_contact_channel_verification_target(text)','EXECUTE'),'service role can call private target RPC');

insert into auth.users(id,aud,role,email,encrypted_password) values
('00000000-0000-4000-8000-000000000510','authenticated','authenticated','phase24-owner@example.invalid','');
insert into public.citizen_devices(device_uuid,user_id,platform) values
('00000000-0000-4000-8000-000000000520','00000000-0000-4000-8000-000000000510','web');
insert into public.trusted_contacts(id,user_id,device_uuid,name,phone) values
('00000000-0000-4000-8000-000000000530','00000000-0000-4000-8000-000000000510','00000000-0000-4000-8000-000000000520','Provider Contact','+2348012345678');
insert into public.trusted_contact_consent_invites(
 token_hash,trusted_contact_id,user_id,channel,phone_e164_snapshot,consent_version,created_by,expires_at
) values (
 repeat('d',64),'00000000-0000-4000-8000-000000000530','00000000-0000-4000-8000-000000000510',
 'sms','+2348012345678','v1','00000000-0000-4000-8000-000000000510',now()+interval '1 day'
);

set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
select is(public.get_trusted_contact_channel_verification_target(repeat('d',64))->>'phone_e164_snapshot','+2348012345678','trusted backend receives exact current phone for active invite');
select is(public.get_trusted_contact_channel_verification_target(repeat('e',64)),null,'unknown invite hash returns no target');

reset role;
select * from finish();
rollback;
