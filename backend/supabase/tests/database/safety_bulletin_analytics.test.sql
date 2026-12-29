begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(7);

select ok(
  has_function_privilege('authenticated', 'public.get_safety_bulletin_analytics()', 'EXECUTE'),
  'authenticated role can invoke the guarded analytics function'
);
select ok(
  not has_function_privilege('anon', 'public.get_safety_bulletin_analytics()', 'EXECUTE'),
  'anonymous role cannot invoke bulletin analytics'
);

insert into auth.users (id, aud, role, email, encrypted_password)
values
  ('00000000-0000-4000-8000-000000000261', 'authenticated', 'authenticated', 'phase26-admin@example.invalid', ''),
  ('00000000-0000-4000-8000-000000000262', 'authenticated', 'authenticated', 'phase26-citizen@example.invalid', '');
insert into public.staff_members(user_id, role, is_active)
values ('00000000-0000-4000-8000-000000000261', 'platform_admin', true);

set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000262', true);
select throws_ok(
  $query$select public.get_safety_bulletin_analytics()$query$,
  '42501', null, 'ordinary authenticated citizens cannot read administrator analytics'
);

reset role;
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select public.create_safety_bulletin(
  '00000000-0000-4000-8000-000000000261', 'road_closure', 'high',
  'Phase 26 analytics fixture',
  'A test-only road closure bulletin for aggregate analytics assertions.',
  'Test transport authority', 'https://example.invalid/phase26',
  now(), 'Test District', 6.5244, 3.3792, 5000, now() + interval '1 day'
);
select public.publish_safety_bulletin(
  (select id from public.safety_bulletins where title = 'Phase 26 analytics fixture'),
  '00000000-0000-4000-8000-000000000261'
);

reset role;
set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000261', true);
select is(
  public.get_safety_bulletin_analytics()->>'total',
  '1',
  'active platform administrator receives aggregate bulletin totals'
);
select is(
  public.get_safety_bulletin_analytics()->'category_counts'->>'road_closure',
  '1',
  'category counts are aggregated without exposing bulletin content'
);
select is(
  jsonb_array_length(public.get_safety_bulletin_analytics()->'daily_counts'),
  30,
  'daily analytics always returns a bounded 30-day series'
);
select ok(
  not (public.get_safety_bulletin_analytics() ? 'location')
    and not (public.get_safety_bulletin_analytics() ? 'recipient_user_id'),
  'analytics payload excludes precise locations and recipient identities'
);
rollback;
