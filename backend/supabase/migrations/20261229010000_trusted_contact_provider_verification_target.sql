-- Phase 24: provide a private server-side target lookup for the configured OTP provider.
-- The public invitation endpoint never receives the full phone number from this RPC.

create or replace function public.get_trusted_contact_channel_verification_target(
  p_token_hash text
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
  v_status text;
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

  if v_status not in ('pending', 'consented') then
    return null;
  end if;

  return jsonb_build_object(
    'trusted_contact_id', v_contact.id,
    'channel', v_invite.channel,
    'phone_e164_snapshot', v_invite.phone_e164_snapshot,
    'consent_status', v_status,
    'invite_expires_at', v_invite.expires_at
  );
end;
$$;

revoke all on function public.get_trusted_contact_channel_verification_target(text)
  from public, anon, authenticated;
grant execute on function public.get_trusted_contact_channel_verification_target(text)
  to service_role;

comment on function public.get_trusted_contact_channel_verification_target(text) is
  'Service-role-only lookup for the provider OTP endpoint. Returns full phone only to trusted server code, and only for current pending/consented invitations.';