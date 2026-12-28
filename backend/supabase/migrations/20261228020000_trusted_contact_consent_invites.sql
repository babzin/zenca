-- Phase 22: contact-controlled, single-use consent invitation links.
-- Tokens are random 256-bit bearer secrets; only SHA-256 hashes are stored.
-- The link-holder may withdraw an accepted choice even after the initial
-- invitation window expires. No SMS or WhatsApp provider is contacted here.

create table if not exists public.trusted_contact_consent_invites (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique
    check (token_hash ~ '^[0-9a-f]{64}$'),
  trusted_contact_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  channel text not null check (channel in ('sms', 'whatsapp')),
  phone_e164_snapshot text not null
    check (phone_e164_snapshot ~ '^\\+[1-9][0-9]{7,14}$'),
  consent_version text not null default 'v1'
    check (char_length(consent_version) between 1 and 64),
  created_by uuid not null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  declined_at timestamptz,
  withdrawn_at timestamptz,
  revoked_at timestamptz,
  last_action_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint trusted_contact_consent_invites_owner_fk
    foreign key (trusted_contact_id, user_id)
    references public.trusted_contacts(id, user_id) on delete cascade,
  constraint trusted_contact_consent_invites_creator_is_owner
    check (created_by = user_id),
  constraint trusted_contact_consent_invites_state
    check (
      not (accepted_at is not null and declined_at is not null)
      and not (declined_at is not null and withdrawn_at is not null)
      and (withdrawn_at is null or accepted_at is not null)
    ),
  constraint trusted_contact_consent_invites_expiry
    check (expires_at > created_at)
);

create index if not exists trusted_contact_consent_invites_contact_idx
  on public.trusted_contact_consent_invites(trusted_contact_id, channel, created_at desc);
create index if not exists trusted_contact_consent_invites_expiry_idx
  on public.trusted_contact_consent_invites(expires_at)
  where accepted_at is null and declined_at is null and revoked_at is null;

alter table public.trusted_contact_consent_invites enable row level security;
revoke all on public.trusted_contact_consent_invites from anon, authenticated;
grant all on public.trusted_contact_consent_invites to service_role;

create or replace function public.create_trusted_contact_consent_invite(
  p_trusted_contact_id uuid,
  p_channel text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_contact public.trusted_contacts;
  v_consent public.trusted_contact_channel_consents;
  v_token text;
  v_token_hash text;
  v_expires_at timestamptz := now() + interval '7 days';
  v_masked_phone text;
begin
  if v_user_id is null or coalesce(auth.role(), '') <> 'authenticated' then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_channel is null or p_channel not in ('sms', 'whatsapp') then
    raise exception 'Unsupported consent channel' using errcode = '22023';
  end if;

  select * into v_contact
  from public.trusted_contacts
  where id = p_trusted_contact_id
    and user_id = v_user_id
  for update;

  if not found then
    raise exception 'Trusted contact not found' using errcode = '42501';
  end if;
  if v_contact.phone !~ '^\\+[1-9][0-9]{7,14}$' then
    raise exception 'Trusted contact phone must use E.164 format' using errcode = '22023';
  end if;

  select * into v_consent
  from public.trusted_contact_channel_consents
  where trusted_contact_id = v_contact.id
    and channel = p_channel
  for update;

  if found
     and v_consent.consent_status = 'consented'
     and v_consent.revoked_at is null
     and v_consent.phone_e164_snapshot = v_contact.phone
     and v_consent.consent_version = 'v1'
     and v_consent.evidence_hash is not null then
    raise exception 'This contact has already consented for this channel' using errcode = '23505';
  end if;

  -- Revoke previous pending links and any link tied to an old phone snapshot.
  -- Accepted links for the unchanged number remain available for withdrawal.
  update public.trusted_contact_consent_invites
  set revoked_at = now(), updated_at = now()
  where trusted_contact_id = v_contact.id
    and channel = p_channel
    and revoked_at is null
    and (
      phone_e164_snapshot <> v_contact.phone
      or (accepted_at is null and declined_at is null and withdrawn_at is null)
    );

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  v_token_hash := encode(extensions.digest(convert_to(v_token, 'UTF8'), 'sha256'), 'hex');

  insert into public.trusted_contact_consent_invites (
    token_hash, trusted_contact_id, user_id, channel,
    phone_e164_snapshot, consent_version, created_by, expires_at
  ) values (
    v_token_hash, v_contact.id, v_user_id, p_channel,
    v_contact.phone, 'v1', v_user_id, v_expires_at
  );

  insert into public.trusted_contact_channel_consents (
    trusted_contact_id, user_id, channel, consent_status, phone_e164_snapshot
  ) values (
    v_contact.id, v_user_id, p_channel, 'pending', v_contact.phone
  )
  on conflict (trusted_contact_id, channel)
  do update set
    consent_status = 'pending',
    phone_e164_snapshot = excluded.phone_e164_snapshot,
    consented_at = null,
    declined_at = null,
    revoked_at = null,
    consent_source = null,
    consent_version = null,
    evidence_hash = null,
    updated_at = now();

  v_masked_phone := repeat('•', greatest(char_length(v_contact.phone) - 4, 0))
    || right(v_contact.phone, 4);

  return jsonb_build_object(
    'token', v_token,
    'channel', p_channel,
    'phone_masked', v_masked_phone,
    'expires_at', v_expires_at
  );
end;
$$;

revoke all on function public.create_trusted_contact_consent_invite(uuid, text)
  from public, anon;
grant execute on function public.create_trusted_contact_consent_invite(uuid, text)
  to authenticated;

create or replace function public.get_trusted_contact_consent_invite(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  v_invite public.trusted_contact_consent_invites;
  v_contact public.trusted_contacts;
  v_status text;
  v_masked_phone text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return null;
  end if;

  select * into v_invite
  from public.trusted_contact_consent_invites
  where token_hash = p_token_hash;

  if not found then return null; end if;

  select * into v_contact
  from public.trusted_contacts
  where id = v_invite.trusted_contact_id
    and user_id = v_invite.user_id;

  if not found then return null; end if;

  v_masked_phone := repeat('•', greatest(char_length(v_invite.phone_e164_snapshot) - 4, 0))
    || right(v_invite.phone_e164_snapshot, 4);

  if v_invite.revoked_at is not null
     or v_contact.phone <> v_invite.phone_e164_snapshot then
    v_status := 'invalidated';
  elsif v_invite.withdrawn_at is not null then
    v_status := 'withdrawn';
  elsif v_invite.declined_at is not null then
    v_status := 'declined';
  elsif v_invite.accepted_at is not null then
    v_status := 'consented';
  elsif v_invite.expires_at <= now() then
    v_status := 'expired';
  else
    v_status := 'pending';
  end if;

  return jsonb_build_object(
    'status', v_status,
    'channel', v_invite.channel,
    'phone_masked', v_masked_phone,
    'consent_version', v_invite.consent_version,
    'expires_at', v_invite.expires_at,
    'can_accept', v_status = 'pending',
    'can_decline', v_status = 'pending',
    'can_withdraw', v_status = 'consented'
  );
end;
$$;

revoke all on function public.get_trusted_contact_consent_invite(text)
  from public, anon, authenticated;
grant execute on function public.get_trusted_contact_consent_invite(text)
  to service_role;

create or replace function public.resolve_trusted_contact_consent_invite(
  p_token_hash text,
  p_action text,
  p_consent_version text,
  p_evidence_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  v_invite public.trusted_contact_consent_invites;
  v_contact public.trusted_contacts;
  v_consent public.trusted_contact_channel_consents;
  v_now timestamptz := now();
  v_status text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_action is null or p_action not in ('accept', 'decline', 'withdraw')
     or p_consent_version is null or char_length(p_consent_version) not between 1 and 64
     or p_evidence_hash is null or p_evidence_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid consent decision' using errcode = '22023';
  end if;

  select * into v_invite
  from public.trusted_contact_consent_invites
  where token_hash = p_token_hash
  for update;

  if not found then
    raise exception 'Consent invitation is invalid or unavailable' using errcode = '22023';
  end if;
  if v_invite.revoked_at is not null
     or v_invite.consent_version <> p_consent_version then
    raise exception 'Consent invitation is no longer valid' using errcode = '22023';
  end if;

  select * into v_contact
  from public.trusted_contacts
  where id = v_invite.trusted_contact_id
    and user_id = v_invite.user_id
  for update;

  if not found or v_contact.phone <> v_invite.phone_e164_snapshot then
    raise exception 'The trusted contact phone number has changed' using errcode = '22023';
  end if;

  select * into v_consent
  from public.trusted_contact_channel_consents
  where trusted_contact_id = v_invite.trusted_contact_id
    and channel = v_invite.channel
  for update;

  if not found then
    raise exception 'Consent record is unavailable' using errcode = 'P0002';
  end if;

  if p_action in ('accept', 'decline')
     and v_invite.accepted_at is null
     and v_invite.declined_at is null
     and v_invite.expires_at <= v_now then
    raise exception 'Consent invitation has expired' using errcode = '22023';
  end if;

  if p_action = 'accept' then
    if v_invite.accepted_at is not null and v_invite.withdrawn_at is null then
      return jsonb_build_object('success', true, 'status', 'consented', 'already_recorded', true);
    end if;
    if v_invite.declined_at is not null or v_invite.withdrawn_at is not null then
      raise exception 'This invitation already has a final decision' using errcode = '22023';
    end if;

    update public.trusted_contact_consent_invites
    set accepted_at = v_now, last_action_at = v_now, updated_at = v_now
    where id = v_invite.id;

    update public.trusted_contact_channel_consents
    set consent_status = 'consented',
        phone_e164_snapshot = v_invite.phone_e164_snapshot,
        consented_at = v_now,
        declined_at = null,
        revoked_at = null,
        consent_source = 'contact_confirmation_link',
        consent_version = v_invite.consent_version,
        evidence_hash = p_evidence_hash,
        updated_at = v_now
    where trusted_contact_id = v_invite.trusted_contact_id
      and channel = v_invite.channel;
    v_status := 'consented';

  elsif p_action = 'decline' then
    if v_invite.accepted_at is not null or v_invite.withdrawn_at is not null then
      raise exception 'This invitation already has a final decision' using errcode = '22023';
    end if;
    if v_invite.declined_at is not null then
      return jsonb_build_object('success', true, 'status', 'declined', 'already_recorded', true);
    end if;

    update public.trusted_contact_consent_invites
    set declined_at = v_now, last_action_at = v_now, updated_at = v_now
    where id = v_invite.id;

    update public.trusted_contact_channel_consents
    set consent_status = 'declined',
        phone_e164_snapshot = v_invite.phone_e164_snapshot,
        consented_at = null,
        declined_at = v_now,
        revoked_at = null,
        consent_source = 'contact_confirmation_link',
        consent_version = v_invite.consent_version,
        evidence_hash = p_evidence_hash,
        updated_at = v_now
    where trusted_contact_id = v_invite.trusted_contact_id
      and channel = v_invite.channel;
    v_status := 'declined';

  else
    if v_invite.accepted_at is null then
      raise exception 'Only a consenting contact can withdraw consent' using errcode = '22023';
    end if;
    if v_invite.withdrawn_at is not null then
      return jsonb_build_object('success', true, 'status', 'withdrawn', 'already_recorded', true);
    end if;

    update public.trusted_contact_consent_invites
    set withdrawn_at = v_now, last_action_at = v_now, updated_at = v_now
    where id = v_invite.id;

    update public.trusted_contact_channel_consents
    set consent_status = 'withdrawn',
        phone_e164_snapshot = v_invite.phone_e164_snapshot,
        consented_at = coalesce(v_consent.consented_at, v_invite.accepted_at),
        declined_at = null,
        revoked_at = v_now,
        consent_source = 'contact_confirmation_link',
        consent_version = v_invite.consent_version,
        evidence_hash = p_evidence_hash,
        updated_at = v_now
    where trusted_contact_id = v_invite.trusted_contact_id
      and channel = v_invite.channel;
    v_status := 'withdrawn';
  end if;

  return jsonb_build_object('success', true, 'status', v_status, 'already_recorded', false);
end;
$$;

revoke all on function public.resolve_trusted_contact_consent_invite(text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.resolve_trusted_contact_consent_invite(text, text, text, text)
  to service_role;

comment on table public.trusted_contact_consent_invites is
  'Hash-only contact-controlled consent invitations. The raw bearer token is returned once to the account owner and is never stored.';
comment on function public.create_trusted_contact_consent_invite(uuid, text) is
  'Owner-bound RPC that creates a short-lived contact confirmation link. The link-holder can later withdraw an accepted decision.';
