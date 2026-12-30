# Phase 39: local synthetic legacy-schema migration rehearsal

## Scope and cost boundary

This phase uses only the existing GitHub repository and its disposable local Supabase CI database. It creates no hosted Supabase branch, paid resource, external account, or provider configuration. No production DDL, Edge Function deployment, real notification, SMS, or WhatsApp message is performed.

## What was added

- `backend/supabase/tests/database/legacy_schema_rehearsal.sql` creates temporary synthetic legacy tables inside a transaction and rolls the transaction back.
- The fixture contains exactly 42 synthetic alerts, synthetic trusted contacts, and a synthetic guardian application. It contains no real names, phone numbers, user IDs, device IDs, tokens, or location data.
- The rehearsal models the additive identity bridge by adding nullable owner columns. It asserts that every legacy row remains present and that every legacy row remains unclaimed.
- A synthetic device-claim trigger rejects a new account attempting to claim a UUID-shaped legacy device identifier, while permitting a separate new device identifier.
- `scripts/zenca-legacy-schema-rehearsal.test.mjs` checks that the SQL harness remains transactional, synthetic-only, and includes the key preservation/claim assertions.
- CI runs the SQL fixture after a clean local migration reset and runs the Node contract test in release preflight.

## What this establishes

The local fixture verifies the key safety invariants required of a future migration plan: preserve legacy rows, retain legacy device identifiers, do not guess account ownership, and prevent automatic claims of identifiers already present in legacy records.

The fixture is deliberately isolated in temporary tables and rolled back. It does not modify the local migrated schema, any hosted database, or production records.

## Limitations and release decision

This is a **synthetic local rehearsal**, not a hosted staging migration. It does not prove that the complete repository migration chain can be applied directly to the actual legacy production schema. The Phase 38 audit found substantial structural drift between the live database and the repository's clean-install schema; a full compatibility migration still needs a separately reviewed, reproducible migration plan and a verified recovery path before any production schema rollout.

The Phase 37 live SQL operations were not reconstructed or replayed as new migrations in this phase. The existing live migration history and repository migration history remain different and must be reconciled without falsely marking unapplied migrations as applied.

**Production remains NO-GO.** Assigned-guardian access remains restricted until the guardian identity/assignment model is reconciled. No live records were read or exported for this rehearsal.
