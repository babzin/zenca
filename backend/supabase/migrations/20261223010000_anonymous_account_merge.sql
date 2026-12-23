-- Zenca Phase 3: safe anonymous identity conversion and device ownership transfer.
-- This migration is additive; the Phase 2 schema remains the source of truth.

-- Account conversion changes user_id on records that also reference a device's
-- (device_uuid, user_id) pair. Defer these ownership checks until the transaction
-- commits so the trusted merge operation can move the entire graph atomically.
alter table public.device_tokens
  drop constraint device_tokens_owner_fk;
alter table public.device_tokens
  add constraint device_tokens_owner_fk
  foreign key (device_uuid, user_id)
  references public.citizen_devices(device_uuid, user_id)
  on delete cascade
  deferrable initially deferred;

alter table public.alerts
  drop constraint alerts_device_owner_fk;
alter table public.alerts
  add constraint alerts_device_owner_fk
  foreign key (device_uuid, user_id)
  references public.citizen_devices(device_uuid, user_id)
  on delete restrict
  deferrable initially deferred;

alter table public.trusted_contacts
  drop constraint trusted_contacts_device_owner_fk;
alter table public.trusted_contacts
  add constraint trusted_contacts_device_owner_fk
  foreign key (device_uuid, user_id)
  references public.citizen_devices(device_uuid, user_id)
  on delete restrict
  deferrable initially deferred;

alter table public.guardian_applications
  drop constraint guardian_applications_device_owner_fk;
alter table public.guardian_applications
  add constraint guardian_applications_device_owner_fk
  foreign key (device_uuid, user_id)
  references public.citizen_devices(device_uuid, user_id)
  on delete restrict
  deferrable initially deferred;

alter table public.guardians
  drop constraint guardians_device_owner_fk;
alter table public.guardians
  add constraint guardians_device_owner_fk
  foreign key (device_uuid, user_id)
  references public.citizen_devices(device_uuid, user_id)
  on delete restrict
  deferrable initially deferred;

alter table public.guardian_alerts
  drop constraint guardian_alerts_guardian_identity_fk;
alter table public.guardian_alerts
  add constraint guardian_alerts_guardian_identity_fk
  foreign key (guardian_id, guardian_user_id, guardian_device_uuid)
  references public.guardians(id, user_id, device_uuid)
  on delete cascade
  deferrable initially deferred;

create unique index if not exists audit_logs_account_merge_unique_idx
  on public.audit_logs(actor_user_id, entity_id)
  where action = 'anonymous_account_merged' and entity_type = 'auth_user';

-- A source guest identity may be transferred to one permanent account only.
create unique index if not exists audit_logs_account_merge_source_unique_idx
  on public.audit_logs(entity_id)
  where action = 'anonymous_account_merged' and entity_type = 'auth_user';

create or replace function public.merge_anonymous_account(
  source_user_id uuid,
  target_user_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  source_is_anonymous boolean;
  target_is_anonymous boolean;
  moved_devices integer := 0;
  moved_tokens integer := 0;
  moved_alerts integer := 0;
  moved_contacts integer := 0;
  moved_applications integer := 0;
  moved_guardians integer := 0;
  moved_guardian_alerts integer := 0;
  moved_messages integer := 0;
  moved_deliveries integer := 0;
  existing_merge_target uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;

  if source_user_id is null or target_user_id is null or source_user_id = target_user_id then
    raise exception 'Invalid account merge request' using errcode = '22023';
  end if;

  select u.is_anonymous into source_is_anonymous
  from auth.users u where u.id = source_user_id
  for update;

  select u.is_anonymous into target_is_anonymous
  from auth.users u where u.id = target_user_id
  for update;

  if source_is_anonymous is distinct from true then
    raise exception 'Source account is not an anonymous account' using errcode = '42501';
  end if;

  if target_is_anonymous is distinct from false then
    raise exception 'Target account must be a permanent account' using errcode = '42501';
  end if;

  select al.actor_user_id into existing_merge_target
  from public.audit_logs al
  where al.action = 'anonymous_account_merged'
    and al.entity_type = 'auth_user'
    and al.entity_id = source_user_id
  limit 1;

  if existing_merge_target is not null then
    if existing_merge_target = target_user_id then
      return jsonb_build_object('already_merged', true);
    end if;
    raise exception 'Source account has already been transferred to another account'
      using errcode = '42501';
  end if;

  -- Anonymous identities must never carry staff privileges. Refuse the merge
  -- rather than silently transferring an unexpected privileged membership.
  if exists (select 1 from public.staff_members sm where sm.user_id = source_user_id) then
    raise exception 'Anonymous source cannot own staff membership' using errcode = '42501';
  end if;

  if exists (select 1 from public.guardians source_guardian
             join public.guardians target_guardian on target_guardian.user_id = target_user_id
             where source_guardian.user_id = source_user_id) then
    raise exception 'Target account already has a guardian profile' using errcode = '23505';
  end if;

  -- Keep the same device UUID so this browser installation remains registered.
  -- All related ownership references are deferred and validated at commit.
  update public.citizen_devices
  set user_id = target_user_id, last_seen_at = now()
  where user_id = source_user_id;
  get diagnostics moved_devices = row_count;

  update public.device_tokens set user_id = target_user_id
  where user_id = source_user_id;
  get diagnostics moved_tokens = row_count;

  update public.alerts set user_id = target_user_id
  where user_id = source_user_id;
  get diagnostics moved_alerts = row_count;

  update public.trusted_contacts set user_id = target_user_id
  where user_id = source_user_id;
  get diagnostics moved_contacts = row_count;

  update public.guardian_applications set user_id = target_user_id
  where user_id = source_user_id;
  get diagnostics moved_applications = row_count;

  update public.guardians set user_id = target_user_id
  where user_id = source_user_id;
  get diagnostics moved_guardians = row_count;

  update public.guardian_alerts set guardian_user_id = target_user_id
  where guardian_user_id = source_user_id;
  get diagnostics moved_guardian_alerts = row_count;

  update public.chat_messages set sender_user_id = target_user_id
  where sender_user_id = source_user_id;
  get diagnostics moved_messages = row_count;

  update public.notification_deliveries set recipient_user_id = target_user_id
  where recipient_user_id = source_user_id;
  get diagnostics moved_deliveries = row_count;

  -- Preserve original audit actors and record the verified account transfer.
  insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, metadata)
  values (
    target_user_id,
    'anonymous_account_merged',
    'auth_user',
    source_user_id,
    jsonb_build_object(
      'devices', moved_devices,
      'alerts', moved_alerts,
      'trusted_contacts', moved_contacts,
      'guardian_applications', moved_applications,
      'guardians', moved_guardians
    )
  );

  return jsonb_build_object(
    'devices', moved_devices,
    'device_tokens', moved_tokens,
    'alerts', moved_alerts,
    'trusted_contacts', moved_contacts,
    'guardian_applications', moved_applications,
    'guardians', moved_guardians,
    'guardian_alerts', moved_guardian_alerts,
    'chat_messages', moved_messages,
    'notification_deliveries', moved_deliveries
  );
end;
$$;

revoke all on function public.merge_anonymous_account(uuid, uuid) from public, anon, authenticated;
grant execute on function public.merge_anonymous_account(uuid, uuid) to service_role;

comment on function public.merge_anonymous_account(uuid, uuid) is
  'Service-only atomic transfer of a verified anonymous user data graph to a permanent authenticated account. The Edge Function must validate both sessions before calling.';
