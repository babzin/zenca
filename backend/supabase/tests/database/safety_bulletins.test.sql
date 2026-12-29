begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(20);

select has_table('public', 'safety_bulletins', 'source-backed safety bulletins have a dedicated table');
select has_column('public', 'safety_bulletins', 'source_url', 'bulletins retain a source URL');
select has_column('public', 'safety_bulletins', 'expires_at', 'bulletins have explicit expiry');
select ok((select relrowsecurity from pg_class where oid = 'public.safety_bulletins'::regclass), 'bulletins enforce row-level security');
select ok(has_table_privilege('authenticated', 'public.safety_bulletins', 'SELECT'), 'authenticated users can read published bulletins');
select ok(not has_table_privilege('authenticated', 'public.safety_bulletins', 'INSERT'), 'authenticated users cannot create bulletins directly');
select ok(not has_table_privilege('authenticated', 'public.safety_bulletins', 'UPDATE'), 'authenticated users cannot publish or modify bulletins directly');
select ok(has_function_privilege('service_role', 'public.create_safety_bulletin(uuid,text,text,text,text,text,text,timestamp with time zone,text,double precision,double precision,integer,timestamp with time zone)', 'EXECUTE'), 'trusted backend can create reviewed drafts');
select ok(not has_function_privilege('authenticated', 'public.create_safety_bulletin(uuid,text,text,text,text,text,text,timestamp with time zone,text,double precision,double precision,integer,timestamp with time zone)', 'EXECUTE'), 'browser clients cannot create privileged bulletins');
select ok(has_function_privilege('authenticated', 'public.list_safety_bulletins(double precision,double precision,integer)', 'EXECUTE'), 'authenticated users can query bulletins relevant to their location');
select ok(has_function_privilege('service_role', 'public.publish_safety_bulletin(uuid,uuid)', 'EXECUTE'), 'trusted backend can publish after administrator authorization');
select ok(has_function_privilege('service_role', 'public.enqueue_safety_bulletin_notifications(uuid)', 'EXECUTE'), 'trusted backend can enqueue area-matched notifications');
select ok(not has_function_privilege('authenticated', 'public.enqueue_safety_bulletin_notifications(uuid)', 'EXECUTE'), 'browser clients cannot choose notification recipients');

insert into auth.users (id, aud, role, email, encrypted_password)
values ('00000000-0000-4000-8000-000000000251', 'authenticated', 'authenticated', 'phase25-admin@example.invalid', '');
insert into public.staff_members(user_id, role, is_active)
values ('00000000-0000-4000-8000-000000000251', 'platform_admin', true);

reset role;
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);

select is(
  public.create_safety_bulletin(
    '00000000-0000-4000-8000-000000000251', 'road_closure', 'high',
    'Demonstration road closure',
    'A road closure has been confirmed by the listed source. Check the source before travelling.',
    'Test transport authority', 'https://example.invalid/closure',
    now(), 'Test District', 6.5244, 3.3792, 5000, now() + interval '1 day'
  )->>'status', 'draft', 'new source-backed bulletin is created as a draft, never auto-published'
);
select throws_ok(
  $query$select public.create_safety_bulletin(
    '00000000-0000-4000-8000-000000000251', 'road_closure', 'high', 'Invalid source URL',
    'A road closure has been confirmed by the listed source for this test.',
    'Test source', 'http://example.invalid/closure',
    now(), 'Test District', 6.5244, 3.3792, 5000, now() + interval '1 day'
  )$query$,
  '22023', null, 'non-HTTPS sources are rejected'
);
select is(
  public.publish_safety_bulletin(
    (select id from public.safety_bulletins where title = 'Demonstration road closure'),
    '00000000-0000-4000-8000-000000000251'
  )->>'status', 'published', 'platform administrator can publish a source-backed draft'
);

insert into public.citizen_devices(device_uuid, user_id, platform)
values ('00000000-0000-4000-8000-000000000252', '00000000-0000-4000-8000-000000000251', 'web');
insert into public.device_tokens(user_id, device_uuid, fcm_token, platform, last_location, last_location_updated_at)
values (
  '00000000-0000-4000-8000-000000000251',
  '00000000-0000-4000-8000-000000000252',
  'phase25-test-device-token-000000000000000000000000',
  'web',
  extensions.st_setsrid(extensions.st_makepoint(3.3792, 6.5244), 4326)::extensions.geography,
  now()
);

reset role;
set local role authenticated;
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000251', true);
select is(
  (select count(*)::integer from public.list_safety_bulletins(6.5244, 3.3792, 10)),
  1, 'published bulletin is returned only inside its geographic radius'
);

reset role;
set local role service_role;
select set_config('request.jwt.claim.role', 'service_role', true);
select is(
  (public.enqueue_safety_bulletin_notifications(
    (select id from public.safety_bulletins where title = 'Demonstration road closure')
  )->>'queued')::integer,
  1, 'notification is queued for a registered device with fresh location inside the radius'
);
select is(
  public.withdraw_safety_bulletin(
    (select id from public.safety_bulletins where title = 'Demonstration road closure'),
    '00000000-0000-4000-8000-000000000251',
    'Source update'
  )->>'status',
  'withdrawn', 'platform administrator can withdraw a published bulletin'
);
select is(
  (select status from public.notification_deliveries
   where event_type = 'safety_bulletin'
     and data->>'bulletin_id' = (select id::text from public.safety_bulletins where title = 'Demonstration road closure')),
  'cancelled', 'withdrawal cancels queued notifications before dispatch'
);
rollback;
