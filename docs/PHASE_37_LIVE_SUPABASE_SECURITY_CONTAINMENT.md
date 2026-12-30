# Phase 37: Live Supabase security containment

**Target:** Zenca Supabase project `heywjzucjjunvvxthuos` (eu-west-1)  
**Applied:** 2026-12-30  
**Status:** Containment applied; compatibility remediation and production acceptance remain open.

## Why this phase was necessary

The live project did not match the repository's newer authenticated-owner schema. It had no migration ledger before this phase, no authenticated users, no registered devices, and 42 legacy alerts. Existing policies granted broad public access based on spoofable device UUID request headers. The deployed Edge Functions and repository migrations expect tables and columns that were not present in the live schema.

Do not apply the repository's initial clean-install migrations to this populated legacy database without a reviewed, additive compatibility migration and a verified restore point.

## Live migrations applied

Supabase recorded these migrations:

- `20261230082659_zenca_live_security_containment_and_legacy_identity_bridge`
- `20261230083000_zenca_restrict_privileged_functions_and_pin_search_paths`
- `20261230083214_zenca_remove_duplicate_indexes_and_complete_function_hardening`

### Containment changes

- Removed all existing permissive policies from the listed legacy private tables and replaced them with authenticated owner/participant policies.
- Removed anonymous access to alert, chat, trusted-contact and related private records.
- Removed direct browser insert privileges for alerts and chat messages; those actions must go through verified server workflows.
- Added nullable owner fields to legacy alerts, contacts, guardian applications, guardian profiles, guardian assignments and chat messages. Existing legacy records were deliberately left unclaimed.
- Added a registered-device ownership table and a guard preventing a new account from claiming a device UUID already present in legacy data.
- Replaced the nearby-alert RPC with an authenticated, bounded, rate-limited, approximate-coordinate query. It only returns records owned by the authenticated user until verified legacy ownership is established.
- Removed the public `set_config(text,text,boolean)` wrapper.
- Restricted direct execution of legacy cleanup, admin-notification, device-recipient, guardian lookup, counter and reputation routines.
- Set fixed search paths on project-owned functions identified by the Supabase linter.
- Removed three exact duplicate indexes and added indexes for the new ownership foreign keys.
- Preserved the 42 alert rows; no records were deleted or exported.

## Verification performed

After the migrations:

- Anonymous SELECT privilege checks returned false for alerts, chat messages and trusted contacts.
- Authenticated direct INSERT checks returned false for alerts and chat messages.
- The service role retained alert read access.
- All legacy private application tables remain RLS-enabled.
- Legacy alerts remain present (42) and all 42 remain unclaimed.
- No user, device or contact records were created as part of this work.
- Supabase migration history lists the three migrations above.

## Known limitations and remaining blockers

1. **Do not mark production-ready.** The deployed Edge Functions expect newer tables/RPCs that are absent from the legacy database. This phase intentionally blocks direct browser writes and anonymous reads, so some existing UI paths may now fail until compatibility functions and migrations are completed.
2. The 42 legacy alerts are intentionally invisible to authenticated users until ownership is proven. Do not bulk-assign them based on old device UUID headers.
3. Supabase's security advisor still flags `public.spatial_ref_sys` because its owner is the provider-managed `supabase_admin` role; the connected database role cannot enable RLS on that table. Do not attempt ownership changes or force RLS. Keep it as provider-managed spatial reference data and request Supabase support if this must be remediated.
4. Supabase still flags three provider-owned PostGIS `st_estimatedextent` SECURITY DEFINER overloads despite the attempted privilege revocations; their ACLs are controlled by the extension owner. Do not alter extension ownership or move PostGIS schemas in a populated live database without an approved provider-supported migration.
5. PostGIS is installed in `public`; moving it requires a planned extension migration and function/schema compatibility testing.
6. No backup/restore rehearsal, staging deployment, external penetration test, privacy/legal review, or live SMS/WhatsApp delivery test was performed.
7. No actual Twilio/WhatsApp/SMS messages were sent.

## Next required phase

- Build an additive migration compatible with the existing live schema; inventory and reconcile every live table, function, trigger, storage bucket, scheduled job and deployed Edge Function.
- Implement authenticated owner binding and server-side workflows for device registration, alert create/cancel/resolve, trusted contacts, guardian applications, guardian assignments and chat.
- Provide a reviewed, auditable process for legacy alert ownership recovery. Keep records quarantined where proof is unavailable.
- Add integration tests against a disposable staging database with synthetic accounts and fixtures.
- Only after staging acceptance, plan production rollout and rollback.
- Complete verified backup/restore, provider configuration review, and independent security/privacy sign-off.

## Safety rule

Do not claim the application is production-ready from the containment checks alone. The project remains **NO-GO for production** until the schema/function mismatch, user-facing workflows, backup recovery, and independent reviews are complete.
