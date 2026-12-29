-- Phase 26: privacy-preserving, platform-admin-only safety bulletin analytics.
-- Aggregates contain no device locations, recipient identities, source URLs or bulletin text.

create or replace function public.get_safety_bulletin_analytics()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_actor uuid := auth.uid();
  v_result jsonb;
begin
  if coalesce(auth.role(), '') <> 'authenticated'
    or v_actor is null
    or not exists (
      select 1 from public.staff_members
      where user_id = v_actor and is_active = true and role = 'platform_admin'
    ) then
    raise exception 'Active platform administrator required' using errcode = '42501';
  end if;

  with recent as (
    select id, status, category, severity, created_at
    from public.safety_bulletins
    where created_at >= now() - interval '30 days'
  ),
  daily as (
    select
      to_char(days.day, 'YYYY-MM-DD') as day,
      count(recent.id)::integer as count
    from generate_series(
      (now() at time zone 'UTC')::date - 29,
      (now() at time zone 'UTC')::date,
      interval '1 day'
    ) as days(day)
    left join recent
      on recent.created_at >= (days.day at time zone 'UTC')
      and recent.created_at < ((days.day + interval '1 day') at time zone 'UTC')
    group by days.day
    order by days.day
  ),
  category_counts as (
    select category, count(*)::integer as count
    from recent group by category
  ),
  severity_counts as (
    select severity, count(*)::integer as count
    from recent group by severity
  ),
  status_counts as (
    select status, count(*)::integer as count
    from recent group by status
  ),
  delivery_counts as (
    select status, count(*)::integer as count
    from public.notification_deliveries
    where event_type = 'safety_bulletin'
      and created_at >= now() - interval '30 days'
    group by status
  )
  select jsonb_build_object(
    'window_days', 30,
    'total', (select count(*)::integer from recent),
    'status_counts', coalesce((select jsonb_object_agg(status, count) from status_counts), '{}'::jsonb),
    'category_counts', coalesce((select jsonb_object_agg(category, count) from category_counts), '{}'::jsonb),
    'severity_counts', coalesce((select jsonb_object_agg(severity, count) from severity_counts), '{}'::jsonb),
    'daily_counts', coalesce((select jsonb_agg(jsonb_build_object('date', day, 'count', count) order by day) from daily), '[]'::jsonb),
    'notification_counts', coalesce((select jsonb_object_agg(status, count) from delivery_counts), '{}'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function public.get_safety_bulletin_analytics() from public, anon;
grant execute on function public.get_safety_bulletin_analytics() to authenticated;

comment on function public.get_safety_bulletin_analytics() is
  'Returns 30-day aggregate safety bulletin and notification metrics to active platform administrators only; excludes locations, recipient identities, source URLs and bulletin content.';
