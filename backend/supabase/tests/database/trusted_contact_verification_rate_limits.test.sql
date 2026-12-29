begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(7);

select has_table('public','trusted_contact_verification_send_limits','private provider send limit table exists');
select ok(not has_table_privilege('anon','public.trusted_contact_verification_send_limits','SELECT'),'anonymous users cannot read send limit table');
select ok(not has_table_privilege('authenticated','public.trusted_contact_verification_send_limits','SELECT'),'authenticated users cannot read send limit table');
select ok(not has_function_privilege('authenticated','public.reserve_trusted_contact_verification_send(text,text)','EXECUTE'),'only service role can reserve OTP sends');
select ok(has_function_privilege('service_role','public.reserve_trusted_contact_verification_send(text,text)','EXECUTE'),'service role can reserve OTP sends');

set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
select is(public.reserve_trusted_contact_verification_send(repeat('a',64),'sms'),true,'first send reservation is allowed');
select is(public.reserve_trusted_contact_verification_send(repeat('a',64),'sms'),false,'immediate resend is blocked by cooldown');

reset role;
select * from finish();
rollback;
