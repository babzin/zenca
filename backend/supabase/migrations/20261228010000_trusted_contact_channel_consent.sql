-- Phase 21: auditable, per-channel trusted-contact consent foundation.
-- No SMS or WhatsApp provider is enabled by this migration.

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'trusted_contacts_id_user_id_unique'
      and conrelid = 'public.trusted_contacts'::regclass
  ) then
    alter table public.trusted_contacts
      add constraint trusted_contacts_id_user_id_unique unique (id, user_id);
  end if;
end;
$$;

create table if not exists public.trusted_contact_channel_consents (
  id uuid primary key default gen_random_uuid(),
  trusted_contact_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  channel text not null check (channel in ('sms', 'whatsapp')),
  consent_status text not null default 'not_requested'
    check (consent_status in ('not_requested', 'pending', 'consented', 'declined', 'withdrawn')),
  phone_e164_snapshot text,
  consented_at timestamptz,
  declined_at timestamptz,
  revoked_at timestamptz,
  consent_source text
    check (consent_source is null or consent_source in ('contact_confirmation_link', 'provider_verified')),
  consent_version text,
  evidence_hash text
    check (evidence_hash is null or evidence_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint trusted_contact_channel_consents_owner_fk
    foreign key (trusted_contact_id, user_id)
    references public.trusted_contacts(id, user_id) on delete cascade,
  constraint trusted_contact_channel_consents_phone_e164
    check (
      phone_e164_snapshot is null
      or phone_e164_snapshot ~ '^\\+[1-9][0-9]{7,14}$'
    ),
  constraint trusted_contact_channel_consents_version_length
    check (consent_version is null or char_length(consent_version) between 1 and 64),
  constraint trusted_contact_channel_consents_state_evidence
    check (
      (
        consent_status in ('not_requested', 'pending')
        and consented_at is null
        and declined_at is null
        and revoked_at is null
        and consent_source is null
        and consent_version is null
        and evidence_hash is null
      )
      or
      (
        consent_status = 'consented'
        and phone_e164_snapshot is not null
        and consented_at is not null
        and declined_at is null
        and revoked_at is null
        and consent_source is not null
        and consent_version is not null
        and evidence_hash is not null
      )
      or
      (
        consent_status = 'declined'
        and phone_e164_snapshot is not null
        and consented_at is null
        and declined_at is not null
        and revoked_at is null
        and consent_source is not null
        and consent_version is not null
        and evidence_hash is not null
      )
      or
      (
        consent_status = 'withdrawn'
        and phone_e164_snapshot is not null
        and consented_at is not null
        and declined_at is null
        and revoked_at is not null
        and consent_source is not null
        and consent_version is not null
        and evidence_hash is not null
      )
    ),
  constraint trusted_contact_channel_consents_unique_channel
    unique (trusted_contact_id, channel)
);

create index if not exists trusted_contact_channel_consents_user_idx
  on public.trusted_contact_channel_consents(user_id, trusted_contact_id);

alter table public.trusted_contact_channel_consents enable row level security;
revoke all on public.trusted_contact_channel_consents from anon, authenticated;
grant select on public.trusted_contact_channel_consents to authenticated;
grant all on public.trusted_contact_channel_consents to service_role;

drop policy if exists trusted_contact_channel_consents_select_own
  on public.trusted_contact_channel_consents;
create policy trusted_contact_channel_consents_select_own
  on public.trusted_contact_channel_consents
  for select to authenticated
  using (user_id = auth.uid());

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
    where tc.id = p_trusted_contact_id
      and consent.channel = p_channel
      and p_channel in ('sms', 'whatsapp')
      and consent.consent_status = 'consented'
      and consent.consented_at is not null
      and consent.revoked_at is null
      and consent.phone_e164_snapshot = tc.phone
      and tc.phone ~ '^\\+[1-9][0-9]{7,14}$'
      and consent.consent_source in ('contact_confirmation_link', 'provider_verified')
      and consent.consent_version is not null
      and consent.evidence_hash ~ '^[0-9a-f]{64}$'
  ), false);
$$;

revoke all on function public.is_trusted_contact_channel_eligible(uuid, text)
  from public, anon, authenticated;
grant execute on function public.is_trusted_contact_channel_eligible(uuid, text)
  to service_role;

comment on table public.trusted_contact_channel_consents is
  'Per-contact, per-channel opt-in ledger. Direct client writes are disabled; only verified contact confirmation workflows may record consent.';
comment on function public.is_trusted_contact_channel_eligible(uuid, text) is
  'Service-only delivery guard. Returns true only for explicit, evidenced, unrevoked consent that still matches the contact current E.164 phone number.';
