# Phase 38: live database and backend compatibility audit

**Target:** Zenca Supabase project `heywjzucjjunvvxthuos` (`eu-west-1`)  
**Repository base:** Phase 37 merged to `master` as `263f2831d04c1984318f1a1df4a8d72e9aa89d41`  
**Audit date:** 2026-12-30  
**Status:** Read-only compatibility audit complete; migration/deployment remains blocked pending an isolated rehearsal and verified recovery point.

## Why this phase exists

The production database was created from an older schema and does not match the current repository migrations. The previous clean-install CI only proved that the repository migrations work on a fresh database; it did not prove that those migrations can be safely applied to the populated live database.

Phase 37 applied security containment to the legacy schema. This phase establishes a reproducible, read-only contract audit before any attempt to reconcile the live database.

## Live database inventory

The live database currently contains 14 legacy application tables plus the provider-managed PostGIS `spatial_ref_sys` table. The current repository contract expects 25 application tables.

The following 15 expected tables are missing:

- `agencies`, `agency_alerts`, `staff_members`, `notification_deliveries`, `audit_logs`
- `api_rate_limit_buckets`, `account_erasure_markers`
- `trusted_contact_channel_consents`, `trusted_contact_consent_invites`
- `trusted_contact_channel_verifications`, `trusted_contact_verification_send_limits`
- `safety_bulletins`
- `trusted_contact_alert_deliveries`, `trusted_contact_provider_status_events`
- `trusted_contact_dispatch_worker_runs`

Of the 51 database functions declared by the repository migration contract, 49 are absent from the live database; only `nearby_alerts` and `devices_within_radius` are present by name.

The column-level audit found 10 required columns missing and six critical column-type mismatches. The existing base tables are not structurally interchangeable with the current schema:

- `alerts.device_uuid` is `text` rather than `uuid`; `alerts.user_id` remains nullable to preserve unclaimed legacy records.
- `device_tokens` has only the legacy token/location fields and lacks authenticated owner, active-state, platform and token lifecycle fields.
- `trusted_contacts.device_uuid` is `text`, not `uuid`.
- `guardian_applications.device_uuid` is `text`; the legacy table also contains NIN/BVN columns that the current schema intentionally does not use.
- `guardians` lacks the current UUID primary-key and location/ownership contract.
- `guardian_alerts` retains legacy device-string identity fields and lacks the current guardian foreign-key identity.
- `guardian_invites` uses a legacy raw-token layout rather than the current hashed-token invite contract.

No application row values, phone numbers, precise coordinates, tokens, or other user data were read or exported during this audit.

## Deployed Edge Function mismatch

Supabase currently reports 18 deployed Edge Functions. Only five overlap with the repository's 20 required release functions:

- `register-device`
- `broadcast-alert`
- `chat-messages`
- `send-private`
- `log-error`

The remaining 15 required functions are not deployed. The live project also has 13 legacy function names that are not part of the current required release list. In particular, current frontend workflows depend on server endpoints such as `alert-workflow`, `guardian-workflow`, `update-device-location`, `update-guardian-availability`, `update-guardian-location`, `unregister-device`, `delete-account`, and trusted-contact consent/dispatch functions that are not present in the live deployment inventory.

Do not deploy these functions before their database dependencies are installed and validated. Replacing an existing function immediately changes the live endpoint.

## Migration ledger

The live migration ledger currently contains only the three Phase 37 containment migrations. The repository contains 18 timestamped migrations. The clean-install CI run is not evidence that the production migration history has been reconciled.

## New audit artefact

Run `backend/supabase/setup/live_schema_compatibility_audit.sql` against a target database using a read-only SQL session. It reports missing tables, RLS state, missing functions, key column type mismatches and migration-ledger completeness. It contains SELECT statements only.

CI now checks that the audit remains read-only and continues to cover the critical legacy/current contract.

## Why no further live DDL or Edge Function replacement was performed

The live database contains 42 historical alerts and no authenticated users or registered device owners. A blind application of the clean-install migrations would encounter incompatible legacy column types, primary-key shapes, invite token storage, and foreign-key assumptions. It could fail midway or make existing workflows inaccessible.

The current access lockdown intentionally leaves legacy records unclaimed. Assigning them to accounts using old device UUID request headers would reintroduce spoofable identity.

An isolated staging rehearsal and a verified backup/restore point are required before changing production schema or replacing live Edge Functions. The available Supabase branch option was quoted at **US$0.01344 per hour** for the connected Zenca organization. No branch was created and no charge was incurred because explicit cost approval has not been given.

## Phase 39 entry criteria

1. Obtain approval for the quoted isolated Supabase branch cost, or provide a separate staging project with no production data.
2. Build a legacy-schema fixture with synthetic records matching the live table shapes, including 42 synthetic alerts and the old text-based device identifiers.
3. Apply a reviewed additive migration sequence to that fixture; prove all existing rows survive and remain unclaimed until independently verified.
4. Apply the current repository migration chain and verify all expected tables, columns, functions, grants, RLS policies, triggers and indexes.
5. Deploy the repository Edge Functions to staging only, verify each frontend invocation and RPC contract, and run two-user isolation tests.
6. Complete backup/restore rehearsal before any production rollout.
7. Only then plan the production compatibility migration and deploy missing Edge Functions.

## Release decision

**NO-GO for production.** Phase 38 completes the live drift inventory and fail-safe audit tooling. It does not claim that the live application workflows are restored, that all functions are deployed, or that production is ready.
