begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(42);

select ok(not has_table_privilege('authenticated', 'public.guardian_invites', 'SELECT'),
  'authenticated clients cannot read invitation hashes or metadata');
select ok(not has_table_privilege('authenticated', 'public.guardian_applications', 'INSERT'),
  'authenticated clients cannot bypass invitation-backed application submission');
select ok(not has_table_privilege('authenticated', 'public.guardians', 'UPDATE'),
  'authenticated clients cannot change guardian verification state');
select ok(not has_table_privilege('authenticated', 'public.guardian_alerts', 'UPDATE'),
  'authenticated clients cannot change guardian assignment state');
select ok(not has_function_privilege('authenticated',
  'public.submit_guardian_application(uuid,uuid,text,text,text,text,text,text,text,text,text,text,text)', 'EXECUTE'),
  'only trusted backend code can submit guardian applications');
select ok(has_function_privilege('service_role',
  'public.submit_guardian_application(uuid,uuid,text,text,text,text,text,text,text,text,text,text,text)', 'EXECUTE'),
  'service role can submit guardian applications');
select ok(has_function_privilege('authenticated',
  'public.save_trusted_contact(uuid,uuid,text,text,text,boolean)', 'EXECUTE'),
  'authenticated users can save their own trusted contacts through the owner-bound RPC');

-- Independent identities, devices and a platform reviewer.
insert into auth.users (id, aud, role, email, encrypted_password, email_confirmed_at, is_anonymous)
values
  ('00000000-0000-4000-8000-000000000100', 'authenticated', 'authenticated', 'phase4-admin@example.invalid', '', now(), false),
  ('00000000-0000-4000-8000-000000000101', 'authenticated', 'authenticated', 'phase4-approved@example.invalid', '', now(), false),
  ('00000000-0000-4000-8000-000000000102', 'authenticated', 'authenticated', 'phase4-rejected@example.invalid', '', now(), false),
  ('00000000-0000-4000-8000-000000000103', 'authenticated', 'authenticated', 'phase4-withdraw@example.invalid', '', now(), false),
  ('00000000-0000-4000-8000-000000000104', 'authenticated', 'authenticated', 'phase4-outsider@example.invalid', '', now(), false),
  ('00000000-0000-4000-8000-000000000105', 'authenticated', 'authenticated', 'phase4-alert-owner@example.invalid', '', now(), false);

insert into auth.users (id, aud, role, email, email_confirmed_at, encrypted_password, is_anonymous)
values ('00000000-0000-4000-8000-000000000106', 'authenticated', 'authenticated', 'phase4-unverified@example.invalid', null, '', false);

insert into public.citizen_devices (device_uuid, user_id, platform)
values
  ('00000000-0000-4000-8000-000000000110', '00000000-0000-4000-8000-000000000100', 'web'),
  ('00000000-0000-4000-8000-000000000111', '00000000-0000-4000-8000-000000000101', 'web'),
  ('00000000-0000-4000-8000-000000000112', '00000000-0000-4000-8000-000000000102', 'web'),
  ('00000000-0000-4000-8000-000000000113', '00000000-0000-4000-8000-000000000103', 'web'),
  ('00000000-0000-4000-8000-000000000114', '00000000-0000-4000-8000-000000000104', 'web'),
  ('00000000-0000-4000-8000-000000000115', '00000000-0000-4000-8000-000000000105', 'web'),
  ('00000000-0000-4000-8000-000000000116', '00000000-0000-4000-8000-000000000106', 'web');

insert into public.staff_members (user_id, role, is_active)
values ('00000000-0000-4000-8000-000000000100', 'platform_admin', true);

insert into public.guardian_invites (
  token_hash, token_prefix, email, created_by, eligibility_verified_by,
  eligibility_verification_method, eligibility_verification_reference, expires_at
)
values
  (repeat('a', 64), 'aaaaaaaa', 'phase4-approved@example.invalid',
   '00000000-0000-4000-8000-000000000100', '00000000-0000-4000-8000-000000000100',
   'approved_provider', 'VERIFY-APPROVED-001', now() + interval '7 days'),
  (repeat('b', 64), 'bbbbbbbb', 'phase4-rejected@example.invalid',
   '00000000-0000-4000-8000-000000000100', '00000000-0000-4000-8000-000000000100',
   'approved_provider', 'VERIFY-REJECTED-002', now() + interval '7 days'),
  (repeat('c', 64), 'cccccccc', 'phase4-withdraw@example.invalid',
   '00000000-0000-4000-8000-000000000100', '00000000-0000-4000-8000-000000000100',
   'in_person_review', 'VERIFY-WITHDRAW-003', now() + interval '7 days'),
  (repeat('d', 64), 'dddddddd', 'different@example.invalid',
   '00000000-0000-4000-8000-000000000100', '00000000-0000-4000-8000-000000000100',
   'approved_provider', 'VERIFY-MISMATCH-004', now() + interval '7 days'),
  (repeat('e', 64), 'eeeeeeee', 'phase4-outsider@example.invalid',
   '00000000-0000-4000-8000-000000000100', '00000000-0000-4000-8000-000000000100',
   'approved_provider', 'VERIFY-EXPIRED-005', now() - interval '1 day');

-- Trusted contacts are account-scoped and maintain one primary contact.
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000101', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

select ok((
  public.save_trusted_contact(
    null,
    '00000000-0000-4000-8000-000000000111',
    'Primary One',
    '+2348000000101',
    'family',
    true
  )).is_primary, 'trusted contact RPC creates a primary contact for the signed-in owner');

select public.save_trusted_contact(
  null,
  '00000000-0000-4000-8000-000000000111',
  'Primary Two',
  '+2348000000102',
  'friend',
  true
);

select is((select count(*)::integer from public.trusted_contacts where user_id = auth.uid() and is_primary = true),
  1, 'a user can have only one primary trusted contact');
select is((select name from public.trusted_contacts where user_id = auth.uid() and is_primary = true),
  'Primary Two', 'setting a new primary contact clears the previous primary flag');

select throws_ok(
  $query$select public.save_trusted_contact(
    null,
    '00000000-0000-4000-8000-000000000112',
    'Cross Account Contact',
    '+2348000000199',
    'other',
    false
  )$query$,
  '42501',
  null,
  'a user cannot attach a trusted contact to another account device'
);

reset role;

-- Submit an application. The invitation is consumed in the same transaction.
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);

select ok((
  public.submit_guardian_application(
    '00000000-0000-4000-8000-000000000101',
    '00000000-0000-4000-8000-000000000111',
    repeat('a', 64),
    'Approved Applicant',
    '+2348000000201',
    'first_aid',
    'CERT-101',
    'Example Insurance',
    'POLICY-101',
    'Reference One',
    '+2348000000202',
    'Reference Two',
    '+2348000000203'
  )->>'success'
)::boolean, 'valid invitation submits a guardian application');

select is((select status from public.guardian_applications where user_id = '00000000-0000-4000-8000-000000000101'),
  'pending', 'new guardian application begins pending review');
select ok((select used_at is not null and used_by = '00000000-0000-4000-8000-000000000101'
  from public.guardian_invites where token_hash = repeat('a', 64)),
  'invitation is atomically marked used by the applicant');

select ok((
  public.submit_guardian_application(
    '00000000-0000-4000-8000-000000000101',
    '00000000-0000-4000-8000-000000000111',
    repeat('a', 64),
    'Guardian Applicant One',
    '+2348000000101',
    'first_aid', null, null, null, null, null, null, null
  )->>'already_submitted'
)::boolean, 'same-account retries return the existing application without consuming the invitation twice');

select throws_ok(
  $query$select public.submit_guardian_application(
    '00000000-0000-4000-8000-000000000104',
    '00000000-0000-4000-8000-000000000114',
    repeat('f', 64),
    'Unknown Applicant',
    '+2348000000401',
    'other', null, null, null, null, null, null, null
  )$query$,
  '22023',
  null,
  'an invalid invitation token is rejected'
);

select throws_ok(
  $query$select public.submit_guardian_application(
    '00000000-0000-4000-8000-000000000106',
    '00000000-0000-4000-8000-000000000116',
    repeat('f', 64),
    'Unverified Email Applicant',
    '+2348000000601',
    'other', null, null, null, null, null, null, null
  )$query$,
  '42501',
  null,
  'an account without a confirmed email cannot submit a guardian application'
);

select throws_ok(
  $query$select public.submit_guardian_application(
    '00000000-0000-4000-8000-000000000104',
    '00000000-0000-4000-8000-000000000114',
    repeat('d', 64),
    'Email Mismatch Applicant',
    '+2348000000401',
    'other', null, null, null, null, null, null, null
  )$query$,
  '42501',
  null,
  'an email-bound invitation cannot be used by a different account email'
);

select throws_ok(
  $query$select public.submit_guardian_application(
    '00000000-0000-4000-8000-000000000104',
    '00000000-0000-4000-8000-000000000114',
    repeat('e', 64),
    'Expired Invitation Applicant',
    '+2348000000401',
    'other', null, null, null, null, null, null, null
  )$query$,
  '22023',
  null,
  'an expired invitation cannot be used'
);

select throws_ok(
  $query$select public.submit_guardian_application(
    '00000000-0000-4000-8000-000000000101',
    '00000000-0000-4000-8000-000000000112',
    repeat('b', 64),
    'Device Mismatch Applicant',
    '+2348000000201',
    'other', null, null, null, null, null, null, null
  )$query$,
  '42501',
  null,
  'application submission cannot claim a device owned by another account'
);

-- Approve the verified applicant and create the guardian profile atomically.
select ok((
  public.review_guardian_application(
    (select id from public.guardian_applications where user_id = '00000000-0000-4000-8000-000000000101'),
    '00000000-0000-4000-8000-000000000100',
    'approved',
    'Eligibility and qualification checks completed.'
  )->>'success'
)::boolean, 'review approval creates a guardian profile');

select ok((select is_verified = true and is_available = false and revoked_at is null
  from public.guardians where user_id = '00000000-0000-4000-8000-000000000101'),
  'approved guardian is verified but starts unavailable');
select ok((select status = 'approved' and reviewer_user_id = '00000000-0000-4000-8000-000000000100'
  from public.guardian_applications where user_id = '00000000-0000-4000-8000-000000000101'),
  'application records its decision and authenticated reviewer');

-- Create two alerts and assign the approved guardian.
insert into public.alerts (user_id, device_uuid, text, category, location)
values
  ('00000000-0000-4000-8000-000000000105',
   '00000000-0000-4000-8000-000000000115',
   'Phase four workflow alert one', 'other',
   extensions.st_setsrid(extensions.st_makepoint(3.3792, 6.5244), 4326)::extensions.geography),
  ('00000000-0000-4000-8000-000000000105',
   '00000000-0000-4000-8000-000000000115',
   'Phase four workflow alert two', 'other',
   extensions.st_setsrid(extensions.st_makepoint(3.3800, 6.5250), 4326)::extensions.geography);

insert into public.guardian_alerts (alert_id, guardian_id, guardian_user_id, guardian_device_uuid)
select a.id, g.id, g.user_id, g.device_uuid
from public.alerts a
cross join public.guardians g
where a.text in ('Phase four workflow alert one', 'Phase four workflow alert two')
  and g.user_id = '00000000-0000-4000-8000-000000000101';

select ok((
  public.transition_guardian_alert(
    (select ga.id from public.guardian_alerts ga join public.alerts a on a.id = ga.alert_id where a.text = 'Phase four workflow alert one'),
    '00000000-0000-4000-8000-000000000101',
    'accepted'
  )->>'success'
)::boolean, 'assigned guardian can accept their own pending assignment');
select is((select alert_status from public.alerts where text = 'Phase four workflow alert one'),
  'active', 'accepting an assignment activates its alert');

select ok((
  public.transition_guardian_alert(
    (select ga.id from public.guardian_alerts ga join public.alerts a on a.id = ga.alert_id where a.text = 'Phase four workflow alert one'),
    '00000000-0000-4000-8000-000000000101',
    'en_route'
  )->>'success'
)::boolean, 'accepted assignment can transition to en route');

select ok((
  public.transition_guardian_alert(
    (select ga.id from public.guardian_alerts ga join public.alerts a on a.id = ga.alert_id where a.text = 'Phase four workflow alert one'),
    '00000000-0000-4000-8000-000000000101',
    'arrived'
  )->>'success'
)::boolean, 'en-route assignment can transition to arrived');

select ok((
  public.transition_guardian_alert(
    (select ga.id from public.guardian_alerts ga join public.alerts a on a.id = ga.alert_id where a.text = 'Phase four workflow alert one'),
    '00000000-0000-4000-8000-000000000101',
    'completed'
  )->>'success'
)::boolean, 'arrived assignment can transition to completed');

select is((select alert_status from public.alerts where text = 'Phase four workflow alert one'),
  'resolved', 'last completed guardian assignment resolves its alert');

select ok((
  public.transition_guardian_alert(
    (select ga.id from public.guardian_alerts ga join public.alerts a on a.id = ga.alert_id where a.text = 'Phase four workflow alert one'),
    '00000000-0000-4000-8000-000000000101',
    'completed'
  )->>'unchanged'
)::boolean, 'repeated completion is idempotent after alert resolution');

insert into public.agencies (name, agency_type)
values ('Phase Four Test Agency', 'other');

insert into public.alerts (user_id, device_uuid, text, category, location)
values (
  '00000000-0000-4000-8000-000000000105',
  '00000000-0000-4000-8000-000000000115',
  'Phase four guardian and agency alert',
  'other',
  extensions.st_setsrid(extensions.st_makepoint(3.3810, 6.5260), 4326)::extensions.geography
);

insert into public.agency_alerts (alert_id, agency_id)
select a.id, ag.id
from public.alerts a
cross join public.agencies ag
where a.text = 'Phase four guardian and agency alert'
  and ag.name = 'Phase Four Test Agency';

insert into public.guardian_alerts (alert_id, guardian_id, guardian_user_id, guardian_device_uuid)
select a.id, g.id, g.user_id, g.device_uuid
from public.alerts a
cross join public.guardians g
where a.text = 'Phase four guardian and agency alert'
  and g.user_id = '00000000-0000-4000-8000-000000000101';

select public.transition_guardian_alert(
  (select ga.id from public.guardian_alerts ga join public.alerts a on a.id = ga.alert_id where a.text = 'Phase four guardian and agency alert'),
  '00000000-0000-4000-8000-000000000101',
  'accepted'
);
select public.transition_guardian_alert(
  (select ga.id from public.guardian_alerts ga join public.alerts a on a.id = ga.alert_id where a.text = 'Phase four guardian and agency alert'),
  '00000000-0000-4000-8000-000000000101',
  'en_route'
);
select public.transition_guardian_alert(
  (select ga.id from public.guardian_alerts ga join public.alerts a on a.id = ga.alert_id where a.text = 'Phase four guardian and agency alert'),
  '00000000-0000-4000-8000-000000000101',
  'arrived'
);
select public.transition_guardian_alert(
  (select ga.id from public.guardian_alerts ga join public.alerts a on a.id = ga.alert_id where a.text = 'Phase four guardian and agency alert'),
  '00000000-0000-4000-8000-000000000101',
  'completed'
);
select is((select alert_status from public.alerts where text = 'Phase four guardian and agency alert'),
  'en_route', 'guardian completion keeps an alert open while an agency assignment remains active');

select throws_ok(
  $query$select public.transition_guardian_alert(
    (select ga.id from public.guardian_alerts ga join public.alerts a on a.id = ga.alert_id where a.text = 'Phase four workflow alert one'),
    '00000000-0000-4000-8000-000000000101',
    'en_route'
  )$query$,
  '23514',
  null,
  'completed assignments cannot move backwards to an active status'
);

select throws_ok(
  $query$select public.transition_guardian_alert(
    (select ga.id from public.guardian_alerts ga join public.alerts a on a.id = ga.alert_id where a.text = 'Phase four workflow alert one'),
    '00000000-0000-4000-8000-000000000104',
    'accepted'
  )$query$,
  '42501',
  null,
  'a different account cannot transition another guardian assignment'
);

-- Revocation removes guardian privileges and cancels any remaining assignments.
update public.guardians
set last_location = extensions.st_setsrid(extensions.st_makepoint(3.3800, 6.5250), 4326)::extensions.geography
where user_id = '00000000-0000-4000-8000-000000000101';

select ok((
  public.revoke_guardian_profile(
    (select id from public.guardians where user_id = '00000000-0000-4000-8000-000000000101'),
    '00000000-0000-4000-8000-000000000100',
    'Verification no longer current'
  )->>'success'
)::boolean, 'platform reviewer can revoke a guardian profile');

select ok((select is_verified = false and is_available = false and revoked_at is not null and last_location is null
  from public.guardians where user_id = '00000000-0000-4000-8000-000000000101'),
  'revocation disables guardian access and clears the last-known location');
select is((select status from public.guardian_alerts ga join public.alerts a on a.id = ga.alert_id where a.text = 'Phase four workflow alert two'),
  'cancelled', 'revocation cancels the guardian remaining active assignment');

select throws_ok(
  $query$select public.transition_guardian_alert(
    (select ga.id from public.guardian_alerts ga join public.alerts a on a.id = ga.alert_id where a.text = 'Phase four workflow alert two'),
    '00000000-0000-4000-8000-000000000101',
    'accepted'
  )$query$,
  '42501',
  null,
  'a revoked guardian cannot accept an assignment'
);

-- Rejection and withdrawal leave no verified guardian profile.
select public.submit_guardian_application(
  '00000000-0000-4000-8000-000000000102',
  '00000000-0000-4000-8000-000000000112',
  repeat('b', 64),
  'Rejected Applicant',
  '+2348000000301',
  'other', null, null, null, null, null, null, null
);

select ok((
  public.review_guardian_application(
    (select id from public.guardian_applications where user_id = '00000000-0000-4000-8000-000000000102'),
    '00000000-0000-4000-8000-000000000100',
    'rejected',
    'Qualification review was not satisfied.'
  )->>'success'
)::boolean, 'platform reviewer can reject an application');

select is((select status from public.guardian_applications where user_id = '00000000-0000-4000-8000-000000000102'),
  'rejected', 'rejected application records the decision');
select is((select count(*)::integer from public.guardians where user_id = '00000000-0000-4000-8000-000000000102'),
  0, 'rejected application does not create a guardian profile');

select public.submit_guardian_application(
  '00000000-0000-4000-8000-000000000103',
  '00000000-0000-4000-8000-000000000113',
  repeat('c', 64),
  'Withdrawn Applicant',
  '+2348000000401',
  'other', null, null, null, null, null, null, null
);

select ok((
  public.withdraw_guardian_application(
    (select id from public.guardian_applications where user_id = '00000000-0000-4000-8000-000000000103'),
    '00000000-0000-4000-8000-000000000103'
  )->>'success'
)::boolean, 'applicant can withdraw their own pending application');

select is((select status from public.guardian_applications where user_id = '00000000-0000-4000-8000-000000000103'),
  'withdrawn', 'withdrawn application is no longer pending');

reset role;

select * from finish();
rollback;
