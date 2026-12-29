-- Phase 23: require provider-confirmed channel ownership before SMS/WhatsApp dispatch.
-- This migration stores verification evidence only; no OTP is generated or sent.

create table if not exists public.trusted_contact_channel_verifications (
  id uuid primary key default gen_random_uuid(),
  trusted_contact_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  channel text not null check (channel in ('sms', 'whatsapp')),
  phone_e164_snapshot text not null
    check (phone_e164_snapshot ~ '^[+][1-9][0-9]{7,14}$'),
  verification_method text not null
    check (verification_method in ('sms_otp', 'whatsapp_otp')),
  evidence_hash text not null
    check (evidence_hash ~ '^[0-9a-f]{64}$'),
  verified_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '365 days'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint trusted_contact_channel_verifications_owner_fk
    foreign key (trusted_contact_id, user_id)
    references public.trusted_contacts(id, user_id) on delete cascade,
  constraint trusted_contact_channel_verifications_method_channel
    check (
      (channel = 'sms' and verification_method = 'sms_otp')
      or (channel = 'whatsapp' and verification_method = 'whatsapp_otp')
    ),
  constraint trusted_contact_channel_verifications_expiry
    check (expires_at > verified_at),
  constraint trusted_contact_channel_verifications_unique
    unique (trusted_contact_id, channel)
);

create index if not exists trusted_contact_channel_verifications_owner_idx
  on public.trusted_contact_channel_verifications(user_id, trusted_contact_id);

alter table public.trusted_contact_channel_verifications enable row level security;
revoke all on public.trusted_contact_channel_verifications from public, anon, authenticated;
grant all on public.trusted_contact_channel_verifications to service_role;

create or replace function public.record_trusted_contact_channel_verification(
  p_trusted_contact_id uuid,
  p_channel text,
  p_phone_e164_snapshot text,
  p_verification_method text,
  p_evidence_hash text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  v_contact public.trusted_contacts;
  v_verified_at timestamptz := now();
  v_expires_at timestamptz := now() + interval '365 days';
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;

  if p_channel not in ('sms', 'whatsapp')
     or p_phone_e164_snapshot !~ '^[+][1-9][0-9]{7,14}$'
     or p_verification_method not in ('sms_otp', 'whatsapp_otp')
     or (p_channel = 'sms' and p_verification_method <> 'sms_otp')
     or (p_channel = 'whatsapp' and p_verification_method <> 'whatsapp_otp')
     or p_evidence_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid channel verification evidence' using errcode = '22023';
  end if;

  select * into v_contact
  from public.trusted_contacts
  where id = p_trusted_contact_id
    and phone = p_phone_e164_snapshot
  for update;

  if not found then
    raise exception 'Contact not found or phone snapshot changed' using errcode = '22023';
  end if;

  insert into public.trusted_contact_channel_verifications (
    trusted_contact_id, user_id, channel, phone_e164_snapshot,
    verification_method, evidence_hash, verified_at, expires_at
  ) values (
    v_contact.id, v_contact.user_id, p_channel, p_phone_e164_snapshot,
    p_verification_method, p_evidence_hash, v_verified_at, v_expires_at
  )
  on conflict (trusted_contact_id, channel)
  do update set
    user_id = excluded.user_id,
    phone_e164_snapshot = excluded.phone_e164_snapshot,
    verification_method = excluded.verification_method,
    evidence_hash = excluded.evidence_hash,
    verified_at = excluded.verified_at,
    expires_at = excluded.expires_at,
    updated_at = now();

  return jsonb_build_object(
    'success', true,
    'status', 'verified',
    'channel', p_channel,
    'verified_at', v_verified_at,
    'expires_at', v_expires_at
  );
end;
$$;

revoke all on function public.record_trusted_contact_channel_verification(uuid, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.record_trusted_contact_channel_verification(uuid, text, text, text, text)
  to service_role;

create or replace function public.get_trusted_contact_channel_verification_status(
  p_trusted_contact_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  v_user_id uuid := auth.uid();
  v_contact public.trusted_contacts;
  v_results jsonb;
begin
  if v_user_id is null or coalesce(auth.role(), '') <> 'authenticated' then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_contact
  from public.trusted_contacts
  where id = p_trusted_contact_id
    and user_id = v_user_id;

  if not found then
    raise exception 'Trusted contact not found' using errcode = '42501';
  end if;

  select jsonb_agg(jsonb_build_object(
    'channel', channels.channel,
    'status', case
      when verification.id is null then 'not_verified'
      when verification.phone_e164_snapshot <> v_contact.phone then 'number_changed'
      when verification.expires_at <= now() then 'expired'
      else 'verified'
    end,
    'verification_method', verification.verification_method,
    'verified_at', verification.verified_at,
    'expires_at', verification.expires_at
  ) order by channels.channel)
  into v_results
  from (values ('sms'::text), ('whatsapp'::text)) as channels(channel)
  left join public.trusted_contact_channel_verifications verification
    on verification.trusted_contact_id = v_contact.id
   and verification.user_id = v_user_id
   and verification.channel = channels.channel;

  return coalesce(v_results, '[]'::jsonb);
end;
$$;

revoke all on function public.get_trusted_contact_channel_verification_status(uuid)
  from public, anon;
grant execute on function public.get_trusted_contact_channel_verification_status(uuid)
  to authenticated;

create or replace function public.is_trusted_contact_channel_eligible(
  p_trusted_contact_id uuid,
  p_channel text
)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
set row_security = off
as $$
  select coalesce(exists (
    select 1
    from public.trusted_contacts tc
    join public.trusted_contact_channel_consents consent
      on consent.trusted_contact_id = tc.id
     and consent.user_id = tc.user_id
    join public.trusted_contact_channel_verifications verification
      on verification.trusted_contact_id = tc.id
     and verification.user_id = tc.user_id
     and verification.channel = consent.channel
    where tc.id = p_trusted_contact_id
      and consent.channel = p_channel
      and p_channel in ('sms', 'whatsapp')
      and consent.consent_status = 'consented'
      and consent.consented_at is not null
      and consent.revoked_at is null
      and consent.phone_e164_snapshot = tc.phone
      and tc.phone ~ '^[+][1-9][0-9]{7,14}$'
      and consent.consent_source in ('contact_confirmation_link', 'provider_verified')
      and consent.consent_version = 'v1'
      and consent.evidence_hash ~ '^[0-9a-f]{64}$'
      and verification.phone_e164_snapshot = tc.phone
      and verification.verified_at is not null
      and verification.expires_at > now()
      and verification.evidence_hash ~ '^[0-9a-f]{64}$'
      and verification.verification_method = case p_channel
        when 'sms' then 'sms_otp'
        when 'whatsapp' then 'whatsapp_otp'
        else null
      end
  ), false);
$$;

revoke all on function public.is_trusted_contact_channel_eligible(uuid, text)
  from public, anon, authenticated;
grant execute on function public.is_trusted_contact_channel_eligible(uuid, text)
  to service_role;

comment on table public.trusted_contact_channel_verifications is
  'Private provider-confirmed contact channel ownership evidence. Never stores OTP codes or raw provider references.';
comment on function public.record_trusted_contact_channel_verification(uuid, text, text, text, text) is
  'Service-role-only write gate. Call only after a configured provider confirms the channel challenge; this function itself sends or validates no OTP.';
comment on function public.is_trusted_contact_channel_eligible(uuid, text) is
  'Delivery guard requiring active evidenced consent plus unexpired provider-confirmed channel verification for the current E.164 phone snapshot.';
