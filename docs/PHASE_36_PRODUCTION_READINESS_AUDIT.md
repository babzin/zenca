# Zenca Phase 36 — Production-readiness work across staging, recovery and security

**Status:** Repository-side controls and acceptance criteria are being strengthened. This phase does not certify a hosted deployment, a successful backup restore, a completed independent security review or live emergency-message delivery.

## Scope and release decision

This phase addresses the three outstanding production-readiness tracks:

1. **Dedicated staging deployment and end-to-end acceptance.**
2. **Verified backup, restore, rollback and incident recovery.**
3. **Security and privacy acceptance based on current source, database tests and independent review.**

The current decision remains **NO-GO for public/emergency reliance**. Passing CI is necessary but does not prove that the hosted project matches the repository or that the service can recover from an incident.

## Track 1 — Dedicated staging deployment

### Repository controls already present

- A manual-only GitHub Actions workflow, `.github/workflows/deploy-staging.yml`, restricted to `master` and the protected `zenca-staging` environment.
- An explicit confirmation input and a required environment-scoped credential set.
- A project-list identity check that rejects any target other than the exact dedicated project named `zenca-staging`.
- A database migration dry run before applying migrations, with explicit remote project targeting.
- A deployment path for the repository's configured Edge Functions.
- Offline staging configuration and release-preflight validators.

### Current environment finding

The connected Supabase account currently exposes one healthy project named **theticketmaster7@gmail.com's Project**. It is not a Zenca staging project. It has not been inspected for Zenca data, modified, deployed to, or used for tests.

No separate Zenca staging project is currently available through this connection. Consequently, no hosted migration, Edge Function deployment, cron setup, secret write or provider test is authorized or possible from the currently visible project inventory.

### Remaining acceptance actions

1. Create a dedicated Supabase project named exactly `zenca-staging` under the project owner's account.
2. Configure the GitHub `zenca-staging` environment, including a required reviewer, exact project-name/ref variables and environment-scoped deployment credentials.
3. Configure staging-only Supabase, Firebase and Twilio secrets through their respective secret managers. Do not place secret values in GitHub variables, source files or evidence.
4. Review the migration dry run and deploy only the reviewed `master` commit to that exact staging ref.
5. Install and verify the trusted-contact worker schedule using staging-only Vault values.
6. Complete the controlled acceptance sequence in Phase 32 with synthetic accounts, consenting test contacts and controlled devices. Verify provider callback state and actual receiving-handset receipt separately.

**Exit evidence:** project identity, deployed commit, migration history, Edge Function inventory, schedule/worker health, configuration preflight and the complete redacted acceptance packet. A successful deployment alone is not a pass.

## Track 2 — Backup, restore, rollback and incident recovery

### Repository controls already present

- Phase 34 defines safe backup coverage inventory, recovery objectives, a staging-only restore rehearsal, application/database rollback separation and incident response.
- The CI suite checks that the recovery runbook retains required safety boundaries.
- The staging acceptance packet requires backup/restore/rollback and monitoring/incident-response evidence before public launch.

### Current evidence gap

No dedicated Zenca staging project is available, no actual Supabase backup schedule or retention entitlement has been verified, no RPO/RTO values have been approved, and no restore or rollback rehearsal has been performed. Repository documentation is not evidence that a backup exists or is recoverable.

### Remaining acceptance actions

1. Verify the active Supabase plan's backup frequency, retention, restore method and point-in-time recovery entitlement in the dedicated staging project.
2. Approve numerical RPO and RTO objectives with the service and operations owners.
3. Inventory Postgres, Storage objects, migrations, Edge Functions, scheduled jobs, secrets and external Firebase/Twilio configuration separately.
4. Restore a selected backup into a separate disposable recovery project where possible. Never rehearse against production or overwrite the source project as the first test.
5. Reapply only reviewed forward migrations and deploy the exact recorded Edge Function revision.
6. Verify auth, RLS, device registration, alert lifecycle, consent/withdrawal, queue idempotency, worker schedules and controlled delivery using synthetic data.
7. Measure actual recovery time and data-loss window; record gaps, reviewer and evidence references.
8. Rehearse incident containment, operator notification, escalation and safe service resumption.

**Exit evidence:** backup timestamp and coverage, restore target, migration/function revisions, measured RPO/RTO, smoke-test output and reviewer approval. Do not claim a restore test until one has actually run.

## Track 3 — Security and privacy acceptance

### Repository evidence inspected

- All 25 application/operational tables declared in the current migration set have an explicit RLS enablement statement.
- The current database security test checks a fixed set of 15 core tables and several cross-user access boundaries.
- The trusted-contact outbox and provider callback event tables explicitly enable RLS and revoke direct client access.
- The repository includes consent, channel verification, retention, account-erasure and dispatch eligibility controls.
- CI includes dependency audit, database migration/security tests, Edge Function type-checks and shared security-related unit tests.

### New regression guard in this phase

The database RLS test now also checks dynamically that every non-partition child table and partitioned table in the exposed `public` schema has RLS enabled. This prevents a newly added public table from silently escaping the fixed-table RLS assertions.

RLS being enabled is not, by itself, proof that policies are correct. Ownership, role boundaries, function grants, view behavior, data minimisation, retention and abuse controls still require review and test evidence.

### Current security/privacy acceptance gap

- No Zenca hosted staging database is available for Supabase Security Advisor/health findings or live policy inspection.
- No independent security/privacy reviewer sign-off is recorded.
- No external penetration test or abuse-case review is evidenced.
- No legal/privacy owner has approved the final location/contact-data retention policy and public-facing disclosures.
- CI and source inspection cannot prove that deployed secrets, Auth settings, Storage policies, provider callbacks or live project configuration match the repository.

### Remaining acceptance actions

1. Run the database suite against the migration-built disposable local database and resolve every failure.
2. Review all exposed tables, RLS policies, grants, views and `SECURITY DEFINER` functions; verify that no authorization decision relies on user-editable metadata.
3. Exercise cross-user and unauthenticated access for device tokens, precise location, alerts, trusted contacts, consent records, verification state, delivery state and staff/admin functions.
4. Verify account deletion, retention cleanup, consent withdrawal, stale-location removal, rate limits and safe error/log redaction.
5. Run dependency and secret scanning; investigate high/critical findings rather than merely recording them.
6. After staging exists, run Supabase security and health checks against the correct Zenca project and remediate all critical/high findings.
7. Obtain independent security and privacy/legal review and record named sign-offs in the protected evidence packet.

**Exit evidence:** passing database/Edge Function tests, staging security findings with remediation, redacted abuse-case results, dependency/secret scan results and recorded reviewer sign-offs.

## Safe execution boundaries

- Do not deploy to a project merely because it is the only project visible in an account.
- Do not create a Supabase branch or additional project if it may incur charges without explicit cost approval.
- Do not send test SMS/WhatsApp messages without the account owner's approval; messaging may incur charges.
- Use only synthetic user data and test contacts who have explicitly agreed to receive tests.
- Never include service-role keys, provider credentials, phone numbers, push tokens, message bodies or precise coordinates in repository evidence.
- Never use a real emergency to test the product.
- Zenca must not be presented as a replacement for local emergency services.

## Phase 36 status ledger

| Track | Repository preparation | External proof | Release state |
|---|---|---|---|
| Dedicated staging | Deployment workflow and fail-closed target checks exist | Dedicated project and hosted acceptance unavailable | Blocked |
| Backup/recovery | Runbook, safeguards and CI guard exist | Backup verification, restore rehearsal and approved RPO/RTO unavailable | Blocked |
| Security/privacy | Migration review, security tests and dynamic public-table RLS guard | Hosted advisor review and independent sign-offs unavailable | Blocked |

## Final release rule

Keep the release decision at **NO-GO** until all critical checks in `docs/staging/acceptance-evidence.template.json` have safe evidence references, all defects are resolved or formally accepted, and operations, security and privacy/legal sign-offs are recorded. Do not downgrade a blocked or unverified item to passed because its source code or CI test exists.
