-- Phase 4: invitation-backed guardian applications, trusted-contact ownership,
-- reviewer decisions, guardian alert transitions and guardian revocation.

alter table public.guardians
  add column if not exists revoked_at timestamptz,
  add column if not exists revoked_by uuid references auth.users(id) on delete set null,
  add column if not exists revocation_reason text;

alter table public.guardians
  add constraint guardians_revocation_reason_length
  check (revocation_reason is null or char_length(revocation_reason) <= 2000);

create table if not exists public.guardian_invites (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique
    check (token_hash ~ '^[0-9a-f]{64}$'),
  token_prefix text not null
    check (char_length(token_prefix) = 8),
  email text,
  created_by uuid not null references auth.users(id) on delete restrict,
  eligibility_verified_by uuid not null references auth.users(id) on delete restrict,
  eligibility_verified_at timestamptz not null default now(),
  used_by uuid references auth.users(id) on delete restrict,
  application_id uuid references public.guardian_applications(id) on delete restrict,
  expires_at timestamptz not null,
  used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint guardian_invites_email_length
    check (email is null or char_length(email) <= 254),
  constraint guardian_invites_consumption_consistency
    check (
      (used_at is null and used_by is null and application_id is null)
      or
      (used_at is not null and used_by is not null and application_id is not null)
    ),
  constraint guardian_invites_not_used_and_revoked
    check (not (used_at is not null and revoked_at is not null))
);

create index if not exists guardian_invites_created_at_idx
  on public.guardian_invites(created_by, created_at desc);
create index if not exists guardian_invites_expiry_idx
  on public.guardian_invites(expires_at)
  where used_at is null and revoked_at is null;

alter table public.guardian_invites enable row level security;
revoke all on public.guardian_invites from anon, authenticated;
grant all on public.guardian_invites to service_role;

-- Assigned, active guardians may read the alert they are responsible for.
-- Unassigned guardians and revoked/cancelled assignments do not gain access.
drop policy if exists alerts_select_assigned_guardian on public.alerts;
create policy alerts_select_assigned_guardian
  on public.alerts for select to authenticated
  using (
    deleted = false
    and exists (
      select 1
      from public.guardian_alerts ga
      where ga.alert_id = alerts.id
        and ga.guardian_user_id = auth.uid()
        and ga.status not in ('cancelled', 'expired', 'declined')
    )
  );

-- Guardian applications can only be created through the atomic invite workflow.
drop policy if exists guardian_applications_insert_own on public.guardian_applications;
revoke insert on public.guardian_applications from authenticated;
revoke insert (
  device_uuid, full_name, phone, email, certification, certification_id,
  insurance_provider, insurance_policy, ref1_name, ref1_phone, ref2_name, ref2_phone
) on public.guardian_applications from authenticated;
revoke update on public.guardian_applications from anon, authenticated;

-- Trusted-contact mutations go through a narrowly scoped auth.uid()-bound RPC.
with ranked_primary as (
  select id,
         row_number() over (partition by user_id order by created_at asc, id asc) as position
  from public.trusted_contacts
  where is_primary = true
)
update public.trusted_contacts tc
set is_primary = false, updated_at = now()
from ranked_primary rp
where tc.id = rp.id and rp.position > 1;

create unique index if not exists trusted_contacts_one_primary_per_user_idx
  on public.trusted_contacts(user_id)
  where is_primary = true;

revoke insert, update on public.trusted_contacts from authenticated;
revoke insert (device_uuid, name, phone, relationship, is_primary)
  on public.trusted_contacts from authenticated;
revoke update (name, phone, relationship, is_primary)
  on public.trusted_contacts from authenticated;

create or replace function public.save_trusted_contact(
  p_contact_id uuid,
  p_device_uuid uuid,
  p_name text,
  p_phone text,
  p_relationship text,
  p_is_primary boolean
)
returns public.trusted_contacts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_contact public.trusted_contacts;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_name is null or char_length(btrim(p_name)) not between 1 and 120 then
    raise exception 'Contact name must be between 1 and 120 characters' using errcode = '22023';
  end if;
  if p_phone is null or char_length(btrim(p_phone)) not between 5 and 32 then
    raise exception 'Contact phone must be between 5 and 32 characters' using errcode = '22023';
  end if;
  if p_relationship is not null and char_length(btrim(p_relationship)) > 80 then
    raise exception 'Relationship is too long' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.citizen_devices cd
    where cd.device_uuid = p_device_uuid
      and cd.user_id = v_user_id
      and cd.revoked_at is null
  ) then
    raise exception 'Device does not belong to this account' using errcode = '42501';
  end if;

  if p_contact_id is null then
    if coalesce(p_is_primary, false) then
      update public.trusted_contacts
      set is_primary = false, updated_at = now()
      where user_id = v_user_id and is_primary = true;
    end if;

    insert into public.trusted_contacts (
      user_id, device_uuid, name, phone, relationship, is_primary
    ) values (
      v_user_id, p_device_uuid, btrim(p_name), btrim(p_phone),
      nullif(btrim(coalesce(p_relationship, '')), ''), coalesce(p_is_primary, false)
    )
    returning * into v_contact;
  else
    select * into v_contact
    from public.trusted_contacts
    where id = p_contact_id and user_id = v_user_id
    for update;

    if not found then
      raise exception 'Trusted contact not found' using errcode = '42501';
    end if;

    if coalesce(p_is_primary, false) then
      update public.trusted_contacts
      set is_primary = false, updated_at = now()
      where user_id = v_user_id and id <> p_contact_id and is_primary = true;
    end if;

    update public.trusted_contacts
    set device_uuid = p_device_uuid,
        name = btrim(p_name),
        phone = btrim(p_phone),
        relationship = nullif(btrim(coalesce(p_relationship, '')), ''),
        is_primary = coalesce(p_is_primary, false),
        updated_at = now()
    where id = p_contact_id and user_id = v_user_id
    returning * into v_contact;
  end if;

  return v_contact;
end;
$$;

revoke all on function public.save_trusted_contact(uuid, uuid, text, text, text, boolean) from public, anon;
grant execute on function public.save_trusted_contact(uuid, uuid, text, text, text, boolean) to authenticated;

create or replace function public.submit_guardian_application(
  p_user_id uuid,
  p_device_uuid uuid,
  p_token_hash text,
  p_full_name text,
  p_phone text,
  p_certification text,
  p_certification_id text,
  p_insurance_provider text,
  p_insurance_policy text,
  p_ref1_name text,
  p_ref1_phone text,
  p_ref2_name text,
  p_ref2_phone text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_email text;
  v_email_confirmed_at timestamptz;
  v_is_anonymous boolean;
  v_invite public.guardian_invites;
  v_application public.guardian_applications;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_user_id is null or p_device_uuid is null or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64} 'Invalid application request' using errcode = '22023';
  end if;

  select u.email, u.email_confirmed_at, u.is_anonymous
    into v_email, v_email_confirmed_at, v_is_anonymous
  from auth.users u where u.id = p_user_id;
  if not found or v_is_anonymous is distinct from false or v_email_confirmed_at is null then
    raise exception 'A permanent account with a confirmed email is required' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.citizen_devices cd
    where cd.device_uuid = p_device_uuid
      and cd.user_id = p_user_id
      and cd.revoked_at is null
  ) then
    raise exception 'Device is not registered to this account' using errcode = '42501';
  end if;

  select * into v_invite
  from public.guardian_invites gi
  where gi.token_hash = p_token_hash
    and gi.used_at is null
    and gi.revoked_at is null
    and gi.expires_at > now()
  for update;

  if not found then
    raise exception 'Invitation is invalid, expired or already used' using errcode = '22023';
  end if;
  if v_invite.email is not null and lower(v_invite.email) <> lower(coalesce(v_email, '')) then
    raise exception 'This invitation belongs to a different email address' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.guardians g
    where g.user_id = p_user_id and g.is_verified = true and g.revoked_at is null
  ) then
    raise exception 'This account is already a verified guardian' using errcode = '23505';
  end if;

  insert into public.guardian_applications (
    user_id, device_uuid, full_name, phone, email, certification,
    certification_id, insurance_provider, insurance_policy,
    ref1_name, ref1_phone, ref2_name, ref2_phone, status
  ) values (
    p_user_id, p_device_uuid, btrim(p_full_name), btrim(p_phone),
    v_email, coalesce(nullif(btrim(p_certification), ''), 'other'),
    nullif(btrim(coalesce(p_certification_id, '')), ''),
    nullif(btrim(coalesce(p_insurance_provider, '')), ''),
    nullif(btrim(coalesce(p_insurance_policy, '')), ''),
    nullif(btrim(coalesce(p_ref1_name, '')), ''),
    nullif(btrim(coalesce(p_ref1_phone, '')), ''),
    nullif(btrim(coalesce(p_ref2_name, '')), ''),
    nullif(btrim(coalesce(p_ref2_phone, '')), ''),
    'pending'
  )
  returning * into v_application;

  update public.guardian_invites
  set used_by = p_user_id,
      application_id = v_application.id,
      used_at = now()
  where id = v_invite.id;

  insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  values (
    p_user_id,
    'guardian_application_submitted',
    'guardian_application',
    v_application.id,
    jsonb_build_object('invite_id', v_invite.id)
  );

  return jsonb_build_object(
    'success', true,
    'application_id', v_application.id,
    'status', v_application.status,
    'created_at', v_application.created_at
  );
end;
$$;

create or replace function public.review_guardian_application(
  p_application_id uuid,
  p_reviewer_user_id uuid,
  p_decision text,
  p_review_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_application public.guardian_applications;
  v_guardian public.guardians;
  v_guardian_id uuid;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Decision must be approved or rejected' using errcode = '22023';
  end if;
  if p_reviewer_user_id is null then
    raise exception 'Reviewer identity is required' using errcode = '22023';
  end if;
  if p_review_notes is not null and char_length(p_review_notes) > 2000 then
    raise exception 'Review notes are too long' using errcode = '22023';
  end if;

  select * into v_application
  from public.guardian_applications
  where id = p_application_id
  for update;

  if not found then
    raise exception 'Application not found' using errcode = 'P0002';
  end if;
  if v_application.status <> 'pending' then
    raise exception 'Application is no longer pending' using errcode = '23514';
  end if;

  if p_decision = 'approved' then
    select * into v_guardian
    from public.guardians
    where user_id = v_application.user_id
    for update;

    if found then
      if v_guardian.is_verified = true and v_guardian.revoked_at is null then
        raise exception 'This account already has a verified guardian profile' using errcode = '23505';
      end if;

      update public.guardians
      set full_name = v_application.full_name,
          phone = v_application.phone,
          email = v_application.email,
          certification = v_application.certification,
          certification_id = v_application.certification_id,
          insurance_provider = v_application.insurance_provider,
          insurance_policy = v_application.insurance_policy,
          is_verified = true,
          is_available = false,
          revoked_at = null,
          revoked_by = null,
          revocation_reason = null,
          updated_at = now()
      where id = v_guardian.id
      returning id into v_guardian_id;
    else
      insert into public.guardians (
        user_id, device_uuid, full_name, phone, email, certification,
        certification_id, insurance_provider, insurance_policy,
        is_verified, is_available
      ) values (
        v_application.user_id, v_application.device_uuid, v_application.full_name,
        v_application.phone, v_application.email, v_application.certification,
        v_application.certification_id, v_application.insurance_provider,
        v_application.insurance_policy, true, false
      )
      returning id into v_guardian_id;
    end if;
  end if;

  update public.guardian_applications
  set status = p_decision,
      reviewer_user_id = p_reviewer_user_id,
      reviewed_at = now(),
      review_notes = nullif(btrim(coalesce(p_review_notes, '')), ''),
      updated_at = now()
  where id = p_application_id;

  insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  values (
    p_reviewer_user_id,
    case when p_decision = 'approved' then 'guardian_application_approved' else 'guardian_application_rejected' end,
    'guardian_application',
    p_application_id,
    jsonb_build_object('guardian_id', v_guardian_id, 'review_notes', p_review_notes)
  );

  return jsonb_build_object(
    'success', true,
    'application_id', p_application_id,
    'decision', p_decision,
    'guardian_id', v_guardian_id
  );
end;
$$;

create or replace function public.withdraw_guardian_application(
  p_application_id uuid,
  p_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_application public.guardian_applications;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  select * into v_application
  from public.guardian_applications
  where id = p_application_id and user_id = p_user_id
  for update;

  if not found then
    raise exception 'Application not found' using errcode = 'P0002';
  end if;
  if v_application.status <> 'pending' then
    raise exception 'Only pending applications can be withdrawn' using errcode = '23514';
  end if;

  update public.guardian_applications
  set status = 'withdrawn', updated_at = now()
  where id = p_application_id;

  insert into public.audit_logs (actor_user_id, action, entity_type, entity_id)
  values (p_user_id, 'guardian_application_withdrawn', 'guardian_application', p_application_id);

  return jsonb_build_object('success', true, 'application_id', p_application_id, 'status', 'withdrawn');
end;
$$;

create or replace function public.transition_guardian_alert(
  p_guardian_alert_id uuid,
  p_user_id uuid,
  p_new_status text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_assignment public.guardian_alerts;
  v_guardian public.guardians;
  v_alert public.alerts;
  v_allowed boolean := false;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_new_status not in ('accepted', 'declined', 'en_route', 'arrived', 'completed') then
    raise exception 'Invalid guardian alert status' using errcode = '22023';
  end if;

  select * into v_assignment
  from public.guardian_alerts
  where id = p_guardian_alert_id and guardian_user_id = p_user_id
  for update;

  if not found then
    raise exception 'Guardian assignment not found' using errcode = '42501';
  end if;

  select * into v_guardian
  from public.guardians
  where id = v_assignment.guardian_id
    and user_id = p_user_id
    and is_verified = true
    and revoked_at is null
  for update;

  if not found then
    raise exception 'Verified guardian access is required' using errcode = '42501';
  end if;

  select * into v_alert
  from public.alerts
  where id = v_assignment.alert_id
  for update;

  if not found or v_alert.deleted = true
    or v_alert.alert_status in ('resolved', 'cancelled', 'expired') then
    raise exception 'Alert is no longer active' using errcode = '23514';
  end if;

  if v_assignment.status = p_new_status then
    return jsonb_build_object(
      'success', true,
      'alert_id', v_assignment.alert_id,
      'guardian_alert_id', v_assignment.id,
      'status', v_assignment.status,
      'unchanged', true
    );
  end if;

  v_allowed := case v_assignment.status
    when 'pending' then p_new_status in ('accepted', 'declined')
    when 'accepted' then p_new_status = 'en_route'
    when 'en_route' then p_new_status = 'arrived'
    when 'arrived' then p_new_status = 'completed'
    else false
  end;

  if not v_allowed then
    raise exception 'Invalid status transition from % to %', v_assignment.status, p_new_status
      using errcode = '23514';
  end if;

  update public.guardian_alerts
  set status = p_new_status,
      accepted_at = case when p_new_status = 'accepted' then now() else accepted_at end,
      arrived_at = case when p_new_status = 'arrived' then now() else arrived_at end,
      completed_at = case when p_new_status = 'completed' then now() else completed_at end,
      updated_at = now()
  where id = v_assignment.id;

  if p_new_status = 'accepted' then
    update public.alerts
    set alert_status = 'active', updated_at = now()
    where id = v_alert.id and alert_status = 'pending';
  elsif p_new_status = 'en_route' then
    update public.alerts
    set alert_status = 'en_route', updated_at = now()
    where id = v_alert.id and alert_status in ('pending', 'active');
  elsif p_new_status = 'completed' then
    if not exists (
      select 1 from public.guardian_alerts ga
      where ga.alert_id = v_alert.id
        and ga.status in ('pending', 'accepted', 'en_route', 'arrived')
        and ga.id <> v_assignment.id
    ) then
      update public.alerts
      set alert_status = 'resolved', updated_at = now()
      where id = v_alert.id;
    end if;
  end if;

  insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  values (
    p_user_id,
    'guardian_alert_status_changed',
    'guardian_alert',
    v_assignment.id,
    jsonb_build_object('alert_id', v_assignment.alert_id, 'from', v_assignment.status, 'to', p_new_status)
  );

  return jsonb_build_object(
    'success', true,
    'alert_id', v_assignment.alert_id,
    'guardian_alert_id', v_assignment.id,
    'status', p_new_status
  );
end;
$$;

create or replace function public.revoke_guardian_profile(
  p_guardian_id uuid,
  p_reviewer_user_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_guardian public.guardians;
  v_cancelled integer := 0;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_reviewer_user_id is null then
    raise exception 'Reviewer identity is required' using errcode = '22023';
  end if;
  if p_reason is not null and char_length(p_reason) > 2000 then
    raise exception 'Revocation reason is too long' using errcode = '22023';
  end if;

  select * into v_guardian
  from public.guardians
  where id = p_guardian_id
  for update;

  if not found then
    raise exception 'Guardian not found' using errcode = 'P0002';
  end if;

  if v_guardian.revoked_at is not null then
    return jsonb_build_object('success', true, 'guardian_id', p_guardian_id, 'already_revoked', true);
  end if;

  update public.guardians
  set is_verified = false,
      is_available = false,
      last_location = null,
      revoked_at = now(),
      revoked_by = p_reviewer_user_id,
      revocation_reason = nullif(btrim(coalesce(p_reason, '')), ''),
      updated_at = now()
  where id = p_guardian_id;

  update public.guardian_alerts
  set status = 'cancelled', updated_at = now()
  where guardian_id = p_guardian_id
    and status in ('pending', 'accepted', 'en_route', 'arrived');
  get diagnostics v_cancelled = row_count;

  insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  values (
    p_reviewer_user_id,
    'guardian_profile_revoked',
    'guardian',
    p_guardian_id,
    jsonb_build_object('reason', p_reason, 'cancelled_assignments', v_cancelled)
  );

  return jsonb_build_object(
    'success', true,
    'guardian_id', p_guardian_id,
    'cancelled_assignments', v_cancelled
  );
end;
$$;

revoke all on function public.submit_guardian_application(uuid, uuid, text, text, text, text, text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.review_guardian_application(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.withdraw_guardian_application(uuid, uuid) from public, anon, authenticated;
revoke all on function public.transition_guardian_alert(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.revoke_guardian_profile(uuid, uuid, text) from public, anon, authenticated;

grant execute on function public.submit_guardian_application(uuid, uuid, text, text, text, text, text, text, text, text, text, text, text) to service_role;
grant execute on function public.review_guardian_application(uuid, uuid, text, text) to service_role;
grant execute on function public.withdraw_guardian_application(uuid, uuid) to service_role;
grant execute on function public.transition_guardian_alert(uuid, uuid, text) to service_role;
grant execute on function public.revoke_guardian_profile(uuid, uuid, text) to service_role;
 then
    raise exception 'Invalid application request' using errcode = '22023';
  end if;

  select u.email, u.is_anonymous into v_email, v_is_anonymous
  from auth.users u where u.id = p_user_id;
  if not found or v_is_anonymous is distinct from false then
    raise exception 'A permanent account is required' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.citizen_devices cd
    where cd.device_uuid = p_device_uuid
      and cd.user_id = p_user_id
      and cd.revoked_at is null
  ) then
    raise exception 'Device is not registered to this account' using errcode = '42501';
  end if;

  select * into v_invite
  from public.guardian_invites gi
  where gi.token_hash = p_token_hash
    and gi.used_at is null
    and gi.revoked_at is null
    and gi.expires_at > now()
  for update;

  if not found then
    raise exception 'Invitation is invalid, expired or already used' using errcode = '22023';
  end if;
  if v_invite.email is not null and lower(v_invite.email) <> lower(coalesce(v_email, '')) then
    raise exception 'This invitation belongs to a different email address' using errcode = '42501';
  end if;
  if exists (
    select 1 from public.guardians g
    where g.user_id = p_user_id and g.is_verified = true and g.revoked_at is null
  ) then
    raise exception 'This account is already a verified guardian' using errcode = '23505';
  end if;

  insert into public.guardian_applications (
    user_id, device_uuid, full_name, phone, email, certification,
    certification_id, insurance_provider, insurance_policy,
    ref1_name, ref1_phone, ref2_name, ref2_phone, status
  ) values (
    p_user_id, p_device_uuid, btrim(p_full_name), btrim(p_phone),
    v_email, coalesce(nullif(btrim(p_certification), ''), 'other'),
    nullif(btrim(coalesce(p_certification_id, '')), ''),
    nullif(btrim(coalesce(p_insurance_provider, '')), ''),
    nullif(btrim(coalesce(p_insurance_policy, '')), ''),
    nullif(btrim(coalesce(p_ref1_name, '')), ''),
    nullif(btrim(coalesce(p_ref1_phone, '')), ''),
    nullif(btrim(coalesce(p_ref2_name, '')), ''),
    nullif(btrim(coalesce(p_ref2_phone, '')), ''),
    'pending'
  )
  returning * into v_application;

  update public.guardian_invites
  set used_by = p_user_id,
      application_id = v_application.id,
      used_at = now()
  where id = v_invite.id;

  insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  values (
    p_user_id,
    'guardian_application_submitted',
    'guardian_application',
    v_application.id,
    jsonb_build_object('invite_id', v_invite.id)
  );

  return jsonb_build_object(
    'success', true,
    'application_id', v_application.id,
    'status', v_application.status,
    'created_at', v_application.created_at
  );
end;
$$;

create or replace function public.review_guardian_application(
  p_application_id uuid,
  p_reviewer_user_id uuid,
  p_decision text,
  p_review_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_application public.guardian_applications;
  v_guardian public.guardians;
  v_guardian_id uuid;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Decision must be approved or rejected' using errcode = '22023';
  end if;
  if p_reviewer_user_id is null then
    raise exception 'Reviewer identity is required' using errcode = '22023';
  end if;
  if p_review_notes is not null and char_length(p_review_notes) > 2000 then
    raise exception 'Review notes are too long' using errcode = '22023';
  end if;

  select * into v_application
  from public.guardian_applications
  where id = p_application_id
  for update;

  if not found then
    raise exception 'Application not found' using errcode = 'P0002';
  end if;
  if v_application.status <> 'pending' then
    raise exception 'Application is no longer pending' using errcode = '23514';
  end if;

  if p_decision = 'approved' then
    select * into v_guardian
    from public.guardians
    where user_id = v_application.user_id
    for update;

    if found then
      if v_guardian.is_verified = true and v_guardian.revoked_at is null then
        raise exception 'This account already has a verified guardian profile' using errcode = '23505';
      end if;

      update public.guardians
      set device_uuid = v_application.device_uuid,
          full_name = v_application.full_name,
          phone = v_application.phone,
          email = v_application.email,
          certification = v_application.certification,
          certification_id = v_application.certification_id,
          insurance_provider = v_application.insurance_provider,
          insurance_policy = v_application.insurance_policy,
          is_verified = true,
          is_available = false,
          revoked_at = null,
          revoked_by = null,
          revocation_reason = null,
          updated_at = now()
      where id = v_guardian.id
      returning id into v_guardian_id;
    else
      insert into public.guardians (
        user_id, device_uuid, full_name, phone, email, certification,
        certification_id, insurance_provider, insurance_policy,
        is_verified, is_available
      ) values (
        v_application.user_id, v_application.device_uuid, v_application.full_name,
        v_application.phone, v_application.email, v_application.certification,
        v_application.certification_id, v_application.insurance_provider,
        v_application.insurance_policy, true, false
      )
      returning id into v_guardian_id;
    end if;
  end if;

  update public.guardian_applications
  set status = p_decision,
      reviewer_user_id = p_reviewer_user_id,
      reviewed_at = now(),
      review_notes = nullif(btrim(coalesce(p_review_notes, '')), ''),
      updated_at = now()
  where id = p_application_id;

  insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  values (
    p_reviewer_user_id,
    case when p_decision = 'approved' then 'guardian_application_approved' else 'guardian_application_rejected' end,
    'guardian_application',
    p_application_id,
    jsonb_build_object('guardian_id', v_guardian_id, 'review_notes', p_review_notes)
  );

  return jsonb_build_object(
    'success', true,
    'application_id', p_application_id,
    'decision', p_decision,
    'guardian_id', v_guardian_id
  );
end;
$$;

create or replace function public.withdraw_guardian_application(
  p_application_id uuid,
  p_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_application public.guardian_applications;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  select * into v_application
  from public.guardian_applications
  where id = p_application_id and user_id = p_user_id
  for update;

  if not found then
    raise exception 'Application not found' using errcode = 'P0002';
  end if;
  if v_application.status <> 'pending' then
    raise exception 'Only pending applications can be withdrawn' using errcode = '23514';
  end if;

  update public.guardian_applications
  set status = 'withdrawn', updated_at = now()
  where id = p_application_id;

  insert into public.audit_logs (actor_user_id, action, entity_type, entity_id)
  values (p_user_id, 'guardian_application_withdrawn', 'guardian_application', p_application_id);

  return jsonb_build_object('success', true, 'application_id', p_application_id, 'status', 'withdrawn');
end;
$$;

create or replace function public.transition_guardian_alert(
  p_guardian_alert_id uuid,
  p_user_id uuid,
  p_new_status text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_assignment public.guardian_alerts;
  v_guardian public.guardians;
  v_alert public.alerts;
  v_allowed boolean := false;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_new_status not in ('accepted', 'declined', 'en_route', 'arrived', 'completed') then
    raise exception 'Invalid guardian alert status' using errcode = '22023';
  end if;

  select * into v_assignment
  from public.guardian_alerts
  where id = p_guardian_alert_id and guardian_user_id = p_user_id
  for update;

  if not found then
    raise exception 'Guardian assignment not found' using errcode = '42501';
  end if;

  select * into v_guardian
  from public.guardians
  where id = v_assignment.guardian_id
    and user_id = p_user_id
    and is_verified = true
    and revoked_at is null
  for update;

  if not found then
    raise exception 'Verified guardian access is required' using errcode = '42501';
  end if;

  select * into v_alert
  from public.alerts
  where id = v_assignment.alert_id
  for update;

  if not found or v_alert.deleted = true
    or v_alert.alert_status in ('resolved', 'cancelled', 'expired') then
    raise exception 'Alert is no longer active' using errcode = '23514';
  end if;

  if v_assignment.status = p_new_status then
    return jsonb_build_object(
      'success', true,
      'alert_id', v_assignment.alert_id,
      'guardian_alert_id', v_assignment.id,
      'status', v_assignment.status,
      'unchanged', true
    );
  end if;

  v_allowed := case v_assignment.status
    when 'pending' then p_new_status in ('accepted', 'declined')
    when 'accepted' then p_new_status = 'en_route'
    when 'en_route' then p_new_status = 'arrived'
    when 'arrived' then p_new_status = 'completed'
    else false
  end;

  if not v_allowed then
    raise exception 'Invalid status transition from % to %', v_assignment.status, p_new_status
      using errcode = '23514';
  end if;

  update public.guardian_alerts
  set status = p_new_status,
      accepted_at = case when p_new_status = 'accepted' then now() else accepted_at end,
      arrived_at = case when p_new_status = 'arrived' then now() else arrived_at end,
      completed_at = case when p_new_status = 'completed' then now() else completed_at end,
      updated_at = now()
  where id = v_assignment.id;

  if p_new_status = 'accepted' then
    update public.alerts
    set alert_status = 'active', updated_at = now()
    where id = v_alert.id and alert_status = 'pending';
  elsif p_new_status = 'en_route' then
    update public.alerts
    set alert_status = 'en_route', updated_at = now()
    where id = v_alert.id and alert_status in ('pending', 'active');
  elsif p_new_status = 'completed' then
    if not exists (
      select 1 from public.guardian_alerts ga
      where ga.alert_id = v_alert.id
        and ga.status in ('pending', 'accepted', 'en_route', 'arrived')
        and ga.id <> v_assignment.id
    ) then
      update public.alerts
      set alert_status = 'resolved', updated_at = now()
      where id = v_alert.id;
    end if;
  end if;

  insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  values (
    p_user_id,
    'guardian_alert_status_changed',
    'guardian_alert',
    v_assignment.id,
    jsonb_build_object('alert_id', v_assignment.alert_id, 'from', v_assignment.status, 'to', p_new_status)
  );

  return jsonb_build_object(
    'success', true,
    'alert_id', v_assignment.alert_id,
    'guardian_alert_id', v_assignment.id,
    'status', p_new_status
  );
end;
$$;

create or replace function public.revoke_guardian_profile(
  p_guardian_id uuid,
  p_reviewer_user_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_guardian public.guardians;
  v_cancelled integer := 0;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_reviewer_user_id is null then
    raise exception 'Reviewer identity is required' using errcode = '22023';
  end if;
  if p_reason is not null and char_length(p_reason) > 2000 then
    raise exception 'Revocation reason is too long' using errcode = '22023';
  end if;

  select * into v_guardian
  from public.guardians
  where id = p_guardian_id
  for update;

  if not found then
    raise exception 'Guardian not found' using errcode = 'P0002';
  end if;

  if v_guardian.revoked_at is not null then
    return jsonb_build_object('success', true, 'guardian_id', p_guardian_id, 'already_revoked', true);
  end if;

  update public.guardians
  set is_verified = false,
      is_available = false,
      revoked_at = now(),
      revoked_by = p_reviewer_user_id,
      revocation_reason = nullif(btrim(coalesce(p_reason, '')), ''),
      updated_at = now()
  where id = p_guardian_id;

  update public.guardian_alerts
  set status = 'cancelled', updated_at = now()
  where guardian_id = p_guardian_id
    and status in ('pending', 'accepted', 'en_route', 'arrived');
  get diagnostics v_cancelled = row_count;

  insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  values (
    p_reviewer_user_id,
    'guardian_profile_revoked',
    'guardian',
    p_guardian_id,
    jsonb_build_object('reason', p_reason, 'cancelled_assignments', v_cancelled)
  );

  return jsonb_build_object(
    'success', true,
    'guardian_id', p_guardian_id,
    'cancelled_assignments', v_cancelled
  );
end;
$$;

revoke all on function public.submit_guardian_application(uuid, uuid, text, text, text, text, text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.review_guardian_application(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.withdraw_guardian_application(uuid, uuid) from public, anon, authenticated;
revoke all on function public.transition_guardian_alert(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.revoke_guardian_profile(uuid, uuid, text) from public, anon, authenticated;

grant execute on function public.submit_guardian_application(uuid, uuid, text, text, text, text, text, text, text, text, text, text, text) to service_role;
grant execute on function public.review_guardian_application(uuid, uuid, text, text) to service_role;
grant execute on function public.withdraw_guardian_application(uuid, uuid) to service_role;
grant execute on function public.transition_guardian_alert(uuid, uuid, text) to service_role;
grant execute on function public.revoke_guardian_profile(uuid, uuid, text) to service_role;
