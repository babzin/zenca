-- Read-only audit of the live Zenca schema against the repository contract.
-- Safe to run against populated databases: this file contains SELECT statements only.
with expected_tables(name) as (
  values
    ('citizen_devices'), ('device_tokens'), ('alerts'), ('trusted_contacts'),
    ('guardian_applications'), ('guardians'), ('guardian_alerts'), ('agencies'),
    ('agency_alerts'), ('staff_members'), ('chat_messages'),
    ('notification_deliveries'), ('audit_logs'), ('error_logs'), ('guardian_invites'),
    ('api_rate_limit_buckets'), ('account_erasure_markers'),
    ('trusted_contact_channel_consents'), ('trusted_contact_consent_invites'),
    ('trusted_contact_channel_verifications'), ('trusted_contact_verification_send_limits'),
    ('safety_bulletins'), ('trusted_contact_alert_deliveries'),
    ('trusted_contact_provider_status_events'), ('trusted_contact_dispatch_worker_runs')
),
expected_functions(name) as (
  values
    ('set_updated_at'), ('has_staff_role'), ('nearby_alerts'), ('devices_within_radius'),
    ('merge_anonymous_account'), ('is_assigned_guardian_for_alert'), ('save_trusted_contact'),
    ('submit_guardian_application'), ('review_guardian_application'),
    ('withdraw_guardian_application'), ('transition_guardian_alert'), ('revoke_guardian_profile'),
    ('create_emergency_alert'), ('assign_nearby_guardians'), ('transition_emergency_alert'),
    ('set_guardian_availability'), ('update_guardian_location'), ('register_device_token'),
    ('update_device_location'), ('set_device_token_state'), ('enqueue_alert_notifications'),
    ('create_chat_message'), ('enqueue_chat_message_notifications'),
    ('claim_notification_deliveries'), ('complete_notification_delivery'),
    ('fail_notification_delivery'), ('consume_rate_limit'), ('erase_user_personal_data'),
    ('purge_expired_data'), ('is_trusted_contact_channel_eligible'),
    ('create_trusted_contact_consent_invite'), ('get_trusted_contact_consent_invite'),
    ('resolve_trusted_contact_consent_invite'), ('record_trusted_contact_channel_verification'),
    ('get_trusted_contact_channel_verification_status'),
    ('get_trusted_contact_channel_verification_target'),
    ('reserve_trusted_contact_verification_send'), ('create_safety_bulletin'),
    ('publish_safety_bulletin'), ('withdraw_safety_bulletin'), ('list_safety_bulletins'),
    ('enqueue_safety_bulletin_notifications'), ('get_safety_bulletin_analytics'),
    ('enqueue_trusted_contact_alert_deliveries'), ('claim_trusted_contact_alert_deliveries'),
    ('complete_trusted_contact_alert_delivery'), ('fail_trusted_contact_alert_delivery'),
    ('cancel_trusted_contact_alert_deliveries_on_alert_close'),
    ('record_trusted_contact_alert_delivery_status'),
    ('record_trusted_contact_dispatch_worker_run'), ('get_trusted_contact_dispatch_health')
),
expected_columns(table_name, column_name, expected_udt) as (
  values
    ('alerts','device_uuid','uuid'), ('alerts','user_id','uuid'),
    ('alerts','request_id','uuid'), ('alerts','severity','text'), ('alerts','location','geography'),
    ('device_tokens','id','uuid'), ('device_tokens','user_id','uuid'),
    ('device_tokens','device_uuid','uuid'), ('device_tokens','fcm_token','text'),
    ('device_tokens','platform','text'), ('device_tokens','last_location','geography'),
    ('device_tokens','is_active','bool'), ('device_tokens','token_updated_at','timestamptz'),
    ('device_tokens','last_seen_at','timestamptz'),
    ('trusted_contacts','id','uuid'), ('trusted_contacts','user_id','uuid'),
    ('trusted_contacts','device_uuid','uuid'), ('trusted_contacts','name','text'),
    ('trusted_contacts','phone','text'), ('trusted_contacts','is_primary','bool'),
    ('guardian_applications','id','uuid'), ('guardian_applications','user_id','uuid'),
    ('guardian_applications','device_uuid','uuid'), ('guardian_applications','reviewer_user_id','uuid'),
    ('guardian_applications','reviewed_at','timestamptz'), ('guardian_applications','review_notes','text'),
    ('guardians','id','uuid'), ('guardians','user_id','uuid'), ('guardians','device_uuid','uuid'),
    ('guardians','last_location','geography'), ('guardians','revoked_by','uuid'),
    ('guardian_alerts','guardian_id','uuid'), ('guardian_alerts','guardian_user_id','uuid'),
    ('guardian_alerts','guardian_device_uuid','uuid'),
    ('chat_messages','sender_user_id','uuid'), ('chat_messages','sender_type','text')
)
select 'table' as object_type, e.name as object_name,
       case when c.oid is null then 'missing'
            when not c.relrowsecurity then 'present_but_rls_disabled'
            else 'present_rls_enabled' end as status,
       null::text as expected, null::text as actual
from expected_tables e
left join pg_class c on c.relnamespace='public'::regnamespace and c.relname=e.name
  and c.relkind in ('r','p')
union all
select 'function', e.name,
       case when exists (
         select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
         where n.nspname='public' and p.proname=e.name
       ) then 'present' else 'missing' end,
       null, null
from expected_functions e
union all
select 'column', e.table_name||'.'||e.column_name,
       case when c.oid is null then 'table_missing'
            when a.attnum is null then 'column_missing'
            when t.typname <> e.expected_udt then 'type_mismatch'
            else 'present' end,
       e.expected_udt, t.typname
from expected_columns e
left join pg_class c on c.relnamespace='public'::regnamespace and c.relname=e.table_name
left join pg_attribute a on a.attrelid=c.oid and a.attname=e.column_name
  and a.attnum>0 and not a.attisdropped
left join pg_type t on t.oid=a.atttypid
union all
select 'migration_ledger', 'repository_migration_count',
       case when count(*) >= 18 then 'complete_or_ahead' else 'incomplete' end,
       'at_least 18 repository migrations', count(*)::text
from supabase_migrations.schema_migrations
order by object_type, object_name;
