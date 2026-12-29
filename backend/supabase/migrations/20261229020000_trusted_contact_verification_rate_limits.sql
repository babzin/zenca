-- Phase 24: protect provider OTP sends with per-number/channel cooldown and hourly caps.
-- Only a one-way phone hash is stored; the full number stays inside the server request.

create table if not exists public.trusted_contact_verification_send_limits (
  phone_hash text not null check (phone_hash ~ '^[0-9a-f]{64}$'),
  channel text not null check (channel in ('sms', 'whatsapp')),
  window_started_at timestamptz not null default now(),
  last_sent_at timestamptz,
  send_count integer not null default 0 check (send_count between 0 and 5),
  updated_at timestamptz not null default now(),
  primary key (phone_hash, channel)
);

alter table public.trusted_contact_verification_send_limits enable row level security;
revoke all on public.trusted_contact_verification_send_limits from public, anon, authenticated;
grant all on public.trusted_contact_verification_send_limits to service_role;

create or replace function public.reserve_trusted_contact_verification_send(
  p_phone_hash text,
  p_channel text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  v_limit public.trusted_contact_verification_send_limits;
  v_now timestamptz := now();
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_phone_hash is null or p_phone_hash !~ '^[0-9a-f]{64}$'
     or p_channel is null or p_channel not in ('sms', 'whatsapp') then
    raise exception 'Invalid verification rate-limit key' using errcode = '22023';
  end if;

  insert into public.trusted_contact_verification_send_limits(phone_hash, channel)
  values (p_phone_hash, p_channel)
  on conflict (phone_hash, channel) do nothing;

  select * into v_limit
  from public.trusted_contact_verification_send_limits
  where phone_hash = p_phone_hash and channel = p_channel
  for update;

  if v_limit.last_sent_at is not null and v_limit.last_sent_at > v_now - interval '60 seconds' then
    return false;
  end if;

  if v_limit.window_started_at <= v_now - interval '1 hour' then
    update public.trusted_contact_verification_send_limits
    set window_started_at = v_now, send_count = 1, last_sent_at = v_now, updated_at = v_now
    where phone_hash = p_phone_hash and channel = p_channel;
    return true;
  end if;

  if v_limit.send_count >= 5 then
    return false;
  end if;

  update public.trusted_contact_verification_send_limits
  set send_count = send_count + 1, last_sent_at = v_now, updated_at = v_now
  where phone_hash = p_phone_hash and channel = p_channel;
  return true;
end;
$$;

revoke all on function public.reserve_trusted_contact_verification_send(text, text)
  from public, anon, authenticated;
grant execute on function public.reserve_trusted_contact_verification_send(text, text)
  to service_role;

comment on table public.trusted_contact_verification_send_limits is
  'Service-only OTP send throttle keyed by one-way phone hash and channel; five starts per hour and a 60-second cooldown.';
