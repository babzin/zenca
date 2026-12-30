# Phase 40: migration reconciliation strategy

## Status

**Plan and automated drift guard complete. Production migration remains blocked (NO-GO).** This phase does not run DDL against the live database, alter the Supabase migration ledger, deploy Edge Functions, or create any paid/hosted staging resource.

## Why two migration tracks are mandatory

Zenca has two materially different database starting points:

1. **Clean install:** an empty local database can receive the repository's ordered migration chain.
2. **Legacy production:** the live Zenca database already contains 14 legacy application tables, incompatible text-based identity columns, legacy guardian and invite models, and 42 historical alerts. It also has three Phase 37 security-containment migrations applied directly to the live database. Those three changes are not part of the repository's 18-migration clean-install chain.

The successful clean-install CI job therefore proves only that the repository chain can initialize an empty disposable database. It does not prove that the same chain can safely run against legacy production.

## Authoritative migration inventory

The machine-readable inventory is `backend/supabase/setup/migration_reconciliation_manifest.json`. It records the exact 18 repository migration files in timestamp order and the three known Phase 37 live-only migration identifiers.

The manifest is descriptive. It is not a migration runner and must not be used to fabricate rows in `supabase_migrations.schema_migrations`.

## Track A — clean install

- Continue to apply the 18 repository migrations in timestamp order on disposable local CI databases.
- Keep `supabase db reset` as the clean-install proof.
- Run database security tests and the synthetic legacy fixture after reset.
- Keep this track independent of live production migration history.

## Track B — legacy production reconciliation

No production migration SQL is authorized by this phase. The eventual sequence must be designed as a separate, forward-only compatibility path, with each step independently rehearsed against a faithful synthetic copy of the legacy schema.

### Required sequence

1. **Re-inventory:** rerun the read-only audit and record table/column/function/policy/index/trigger state. Compare actual schema with the Phase 38 baseline and this manifest.
2. **Establish a truthful baseline:** document the three Phase 37 changes as out-of-band live changes. Do not mark the 18 repository migrations as applied merely to bypass CLI checks. Do not replay the Phase 37 statements blindly.
3. **Additive schema bridge:** add new nullable ownership and current-model columns/tables without dropping or repurposing legacy columns. Preserve legacy identifiers in their original text form.
4. **Identity reconciliation:** map legacy and current device identities only through a separately verified process. UUID-shaped text is not proof of ownership. Never auto-claim a legacy device for a newly authenticated user.
5. **Guardian and invite reconciliation:** preserve old guardian, guardian-alert and raw-token invite records in a quarantined legacy representation. Build and validate the new guardian foreign-key and hashed-token model separately. Keep assigned-guardian access disabled until two-user isolation and revocation tests pass.
6. **Notification and function dependencies:** create and test the required database objects before deploying any Edge Function that calls them. Preserve existing endpoints until replacement contracts pass.
7. **Recovery rehearsal:** verify a backup and restore path before production DDL. Define measured recovery objectives rather than inventing RPO/RTO values.
8. **Controlled rollout:** only after all evidence exists, use an approved maintenance window, apply one reviewed step at a time, verify invariants after each step, and stop on any unexpected row count or schema result.

### Compatibility decisions

| Legacy area | Required treatment |
|---|---|
| Alerts and device identifiers | Preserve all rows and original text identifiers; owner remains null unless independently established. |
| Device tokens | Add current ownership and lifecycle model separately; never infer account ownership from token/device headers. |
| Trusted contacts | Keep legacy rows private and unclaimed; migrate only with an independently validated owner relationship. |
| Guardian applications/profiles/assignments | Retain legacy records; do not map device strings to current UUID foreign keys by guesswork. |
| Guardian invites | Do not reinterpret or expose legacy raw tokens as hashed current invites; expire/revoke only under a separately reviewed policy. |
| Edge Functions | Deploy only after their database dependencies, grants, RLS and client payload contracts are verified. |

## Hard release gates

The migration is still **NO-GO** until all of the following are evidenced:

- A faithful synthetic legacy fixture models the actual legacy table definitions, constraints, indexes, policies and representative legacy states.
- The proposed compatibility sequence preserves every fixture row and does not assign unknown ownership.
- All 25 expected application tables, 51 expected database functions, required columns/types, grants, RLS policies, triggers and indexes pass contract checks.
- Guardian isolation, contact consent/withdrawal, notification idempotency and account-erasure behavior pass tests.
- Every required Edge Function is deployed to an isolated, approved staging target and its client/RPC contract passes.
- A backup restore and rollback/recovery rehearsal succeeds.
- Physical Android, push delivery, SMS/WhatsApp and monitoring acceptance evidence is available.
- No paid resource or provider message is used without a separate explicit authorization; this phase's plan assumes free local CI only.

## Explicitly prohibited

- Do not run `supabase db push`, `supabase migration repair`, or production DDL as a shortcut to reconcile the histories.
- Do not fabricate migration-ledger entries.
- Do not drop/rename legacy columns or tables as part of a broad schema reset.
- Do not delete or bulk-rewrite historical alerts, contact data, guardian records, tokens or audit data.
- Do not deploy Edge Functions to the production project as part of a schema rehearsal.
- Do not send live SMS/WhatsApp messages.

## Evidence and limitations

This phase is a migration strategy, an inventory manifest and an automated repository-drift guard. It is not a production migration rehearsal: no faithful database clone is available under the user's no-payment constraint. The Phase 39 temporary-table fixture remains a limited invariant test, not proof that all 18 migrations can run on the live schema.

**Decision: production NO-GO.** The next safe engineering task is to expand the local synthetic fixture to reproduce the actual legacy DDL and rehearse a concrete additive compatibility migration against it.