-- Prevent queued safety-bulletin notifications from dispatching after an administrator withdraws a bulletin.
create or replace function public.withdraw_safety_bulletin(
  p_bulletin_id uuid,
  p_actor_user_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_status text;
  v_cancelled integer := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role required' using errcode = '42501';
  end if;
  if p_actor_user_id is null or not exists (
    select 1 from public.staff_members
    where user_id = p_actor_user_id and is_active = true and role = 'platform_admin'
  ) then
    raise exception 'Platform administrator required' using errcode = '42501';
  end if;
  if p_reason is not null and char_length(p_reason) > 500 then
    raise exception 'Invalid withdrawal reason' using errcode = '22023';
  end if;

  update public.safety_bulletins
  set status = 'withdrawn', withdrawn_at = now(), reviewed_by = p_actor_user_id
  where id = p_bulletin_id and status = 'published'
  returning status into v_status;
  if not found then
    raise exception 'Published safety bulletin not found' using errcode = 'P0002';
  end if;

  update public.notification_deliveries
  set status = 'cancelled',
      locked_at = null,
      locked_by = null,
      last_error_code = 'BULLETIN_WITHDRAWN',
      last_error = 'Bulletin withdrawn before notification dispatch.',
      updated_at = now()
  where event_type = 'safety_bulletin'
    and data->>'bulletin_id' = p_bulletin_id::text
    and status in ('queued', 'failed');
  get diagnostics v_cancelled = row_count;

  insert into public.audit_logs(actor_user_id, action, entity_type, entity_id, metadata)
  values (p_actor_user_id, 'safety_bulletin_withdrawn', 'safety_bulletin', p_bulletin_id,
          jsonb_build_object('reason', left(coalesce(p_reason, ''), 500),
                             'queued_notifications_cancelled', v_cancelled));

  return jsonb_build_object('id', p_bulletin_id, 'status', v_status,
                            'queued_notifications_cancelled', v_cancelled);
end;
$$;
