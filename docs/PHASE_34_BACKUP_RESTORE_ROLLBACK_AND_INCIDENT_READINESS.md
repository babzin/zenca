# Zenca Phase 34 — Backup, restore, rollback and incident readiness

**Status:** Repository runbook and documentation guard tests are implemented. No backup, restore, rollback or live incident drill has been performed. Hosted recovery readiness remains unverified until the runbook is rehearsed in a dedicated Zenca staging project.

## Goal

Define a safe, repeatable recovery procedure for the Zenca MVP before any public launch. This phase closes a documentation and operational-readiness gap in the Phase 27 release gates. It does not claim that backups are enabled, recoverable or sufficient.

## Non-negotiable safety boundaries

- Never rehearse recovery against production. Use a dedicated, disposable Zenca staging project and synthetic accounts.
- Never run `db reset`, destructive SQL, or an unreviewed restore against a hosted project.
- Confirm the exact project name and ref independently before every remote operation. Stop if either is missing or inconsistent.
- Do not copy production personal data into staging. Use synthetic data and test contacts who have explicitly agreed to receive test messages.
- Keep service-role keys, database passwords, provider credentials, worker secrets, push tokens, phone numbers and precise location data out of Git, logs, screenshots and evidence notes.
- A green CI run, a backup job's success status or a provider API acceptance response is not proof of recoverability or end-to-end delivery.

## Recovery objectives must be approved

Before launch, the service owner and operations owner must explicitly set and document:

- Recovery point objective (RPO): the maximum acceptable amount of data loss.
- Recovery time objective (RTO): the maximum acceptable service restoration time.
- Backup frequency and retention period.
- Who can approve a restore, who performs it, and who validates the restored service.
- The escalation path if a restore misses the approved RPO or RTO.

Do not invent or infer these values from the platform plan. Confirm the actual Supabase plan, backup schedule, retention, restore options and any point-in-time recovery entitlement in the project dashboard. If the required capability is unavailable, record the gap and keep the release decision at no-go until an approved alternative exists.

## Backup coverage inventory

Maintain a restricted inventory for each environment. Verify coverage rather than assuming that one database backup captures every dependency.

| Area | Required verification |
|---|---|
| Supabase Postgres | Backup schedule, latest successful backup, retention, restore method and project identity |
| Supabase Storage | Whether object contents are separately protected; verify object recovery independently |
| Edge Functions | Exact source commit, deployment configuration and function inventory |
| Database migrations | Ordered migration files and applied migration history |
| Secrets and provider configuration | Secure inventory of required secret names, ownership and rotation procedure; never put values in the evidence packet |
| Firebase / push configuration | Project identity, access ownership and recovery/rotation process |
| Twilio SMS / WhatsApp | Account and sender ownership, template approval state, callback configuration and credential rotation procedure |
| GitHub deployment controls | Environment protection reviewers, scoped secrets and staging project variables |

A database backup does not automatically prove that external objects, provider configuration, secrets, scheduled jobs or third-party services can be restored.

## Controlled staging restore rehearsal

Run this only after a dedicated Zenca staging project is available and the project owner has approved the exercise.

1. Record the release commit, staging project name/ref, current migration version and approved RPO/RTO. Do not include secrets or personal data.
2. Verify the selected backup exists, its timestamp and retention, and that its restore method is supported by the active plan.
3. Restore into a separate disposable recovery project where possible. Do not overwrite the source project as the first rehearsal.
4. Confirm the recovery project's identity and health before applying any migrations or configuring services.
5. Restore or recreate required Storage objects and external configuration using the approved procedures. Provision secrets through the secret manager; never copy them into source control.
6. Apply only reviewed forward migrations needed to bring the restored environment to the intended release. Do not run a hosted database reset.
7. Deploy the exact reviewed Edge Function source revision and verify the expected function inventory.
8. Reconfigure cron jobs, Vault secret names and worker schedules using staging-only values. Confirm schedules are active and recent worker runs are visible.
9. Run read-only database and application smoke checks. Verify authentication, authorization boundaries, device registration, location permission handling, alert cancellation, contact consent/withdrawal, queue idempotency and aggregate dispatch health with synthetic records.
10. Use controlled test devices and test numbers only. Confirm push receipt and SMS/WhatsApp delivery separately; provider acceptance is not handset receipt.
11. Measure actual recovery time and data-loss window against the approved RTO/RPO. Record gaps and defects.
12. Tear down the disposable recovery environment only after evidence has been safely recorded and the owner has approved cleanup.

## Application and database rollback

Treat application rollback and database recovery as separate decisions.

- Preserve the exact last-known-good web, Android and Edge Function commit identifiers for every release candidate.
- Prefer a reviewed redeployment of the last-known-good application/function revision when the database schema remains backward compatible.
- Database migrations should be additive and backward compatible where practical. For a faulty migration, prefer a reviewed forward-fix migration over an improvised destructive down migration.
- Never delete user, alert, consent, delivery or audit data as a rollback shortcut.
- Before any database restore, assess the impact on alerts, consent withdrawals, message dispatch state, idempotency keys and audit history. A restore can reintroduce stale state or discard later legitimate changes.
- Stop automated dispatch while assessing a suspected duplicate-send or consent-integrity incident. Do not resume until queue state and provider outcomes have been reconciled.
- Require a second authorized reviewer for any production recovery action. Production recovery is outside the scope of this repository phase.

## Incident response checklist

1. **Triage:** Record the incident start time, affected environment, symptoms, severity and incident lead. Avoid collecting unnecessary personal data.
2. **Contain:** Disable or pause the affected worker, schedule or integration using the least disruptive approved control. For suspected credential exposure, revoke/rotate the affected credential through its provider console.
3. **Protect people:** If trusted-contact dispatch may be delayed, duplicated or unreliable, clearly communicate the degraded state through approved channels. Never imply that Zenca guarantees emergency response; users should contact local emergency services directly for urgent help.
4. **Preserve evidence:** Retain relevant redacted logs, deployment commit, worker-run identifiers and provider callback references in the restricted incident location. Do not copy message bodies, OTPs, phone numbers, precise locations or secrets into public issues.
5. **Assess scope:** Determine whether identity, location, consent, alert integrity, notification delivery or administrative access was affected. Check whether a consent withdrawal or cancellation raced with dispatch.
6. **Recover:** Follow the approved application rollback or staging-rehearsed restore procedure. Do not improvise destructive database changes.
7. **Validate:** Confirm authorization, consent state, idempotency, queue health, provider callbacks and controlled handset receipt before re-enabling affected workflows.
8. **Communicate and review:** Follow the organization's approved user, provider, regulator and legal notification obligations. Record a blameless post-incident review with causes, impact, remediation owners and due dates.

## Required evidence for the Phase 27 release gate

The `backup-restore-and-rollback` and `monitoring-and-incident-response` checks may be marked passed only after observed staging evidence exists. Evidence must identify:

- Release commit and staging project ref.
- Backup timestamp, restore target and verified backup coverage.
- Measured RPO and RTO against the approved objectives.
- Migration and Edge Function revisions after recovery.
- Smoke-test results and any unresolved defects.
- Incident alert delivery, operator acknowledgement and escalation drill results.
- Reviewer identities and approval timestamps.

Store detailed evidence in the approved restricted location. The public acceptance packet should contain only safe evidence references and concise redacted notes. Keep the decision at `no-go` while any critical check is blocked, missing, failed or unapproved.

## What this phase does not claim

- No backup schedule or point-in-time recovery entitlement was inspected or enabled.
- No backup was created, restored or validated.
- No database, Storage object, Edge Function, cron job or provider configuration was changed remotely.
- No production rollback or incident drill was performed.
- No RPO/RTO values have been approved.
- Public launch remains blocked until real staging rehearsal evidence and required sign-offs exist.

Zenca is not a replacement for local emergency services and must not be represented as a dependable emergency-response service until all critical release gates have been met.
