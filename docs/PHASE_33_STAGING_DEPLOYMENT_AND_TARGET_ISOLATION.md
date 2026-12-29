# Zenca Phase 33 — Staging deployment automation and target isolation

**Status:** Deployment automation and target-identity checks are implemented in the repository. No hosted deployment was run in this phase because the connected Supabase account did not contain a dedicated Zenca staging project. The only accessible project was for a different application and was deliberately left untouched.

## What changed

- Adds `.github/workflows/deploy-staging.yml`, a manual-only deployment workflow restricted to the `master` branch and the GitHub environment named `zenca-staging`.
- Requires an explicit boolean confirmation before a run can deploy.
- Uses Supabase CLI v3.0.0 and the v3 explicit remote-target syntax.
- Requires environment-scoped Supabase credentials and staging project metadata.
- Queries the authenticated Supabase account's project list before any write.
- Adds `scripts/zenca-staging-target-check.mjs`, which permits deployment only when the expected ref matches exactly one accessible project named `zenca-staging` and that project is `ACTIVE_HEALTHY`.
- Previews database changes with `db push --dry-run` before applying migrations.
- Applies migrations and deploys configured Edge Functions only to the verified staging project.
- Adds automated tests for wrong project names, production targets, unhealthy projects, duplicate/missing refs, malformed identities and output redaction.

## Required GitHub environment configuration

Before the workflow can run, configure the repository's GitHub environment:

1. Create an environment named `zenca-staging`.
2. Configure at least one required reviewer so a deployment waits for explicit human approval.
3. Add these environment-scoped variables:
   - `ZENCA_STAGING_PROJECT_NAME` = `zenca-staging`
   - `ZENCA_STAGING_PROJECT_REF` = the dedicated staging project's 20-character ref
4. Add these environment-scoped secrets:
   - `SUPABASE_ACCESS_TOKEN`
   - `SUPABASE_DB_PASSWORD`

Use an access token with the minimum project permissions that support migration and function deployment. Do not add these values to repository-wide secrets, source files, issue comments or chat messages.

## How to run after the dedicated project exists

1. Confirm the project is dedicated to Zenca staging, not production or another app.
2. Confirm the GitHub environment variables match the Supabase project name and ref.
3. Confirm server-side Twilio and worker secrets have been provisioned in that staging Supabase project. This workflow does not copy provider secrets.
4. Confirm the staging WhatsApp sender and approved content template are configured in the provider account.
5. Open GitHub Actions, choose **Zenca staging deployment**, select the `master` branch and explicitly confirm the staging deployment.
6. Review the migration dry-run output and approve the GitHub environment deployment gate.
7. Confirm the workflow completed successfully before starting controlled acceptance tests.

## CLI v3 safety

Supabase CLI v3 runs local database commands by default. Hosted database changes require an explicit `--remote=<project-ref>` target and non-interactive writes require `--yes`. The workflow uses both flags for the migration write and Edge Function deployment. It never uses a linked/default project as an implicit deployment target.

Official reference: https://supabase.com/docs/guides/local-development/cli/migrating-to-v3

## What this phase does not claim

- No Supabase project was created, selected by guess, or modified.
- No migration or Edge Function was deployed to a hosted project.
- No Supabase, Twilio, Firebase or WhatsApp secrets were added.
- No SMS or WhatsApp message was sent.
- No provider delivery callback or receiving handset was tested.
- A successful deployment is not proof of delivery. Controlled acceptance must separately test channel-specific consent and verification, revocation, provider callbacks, retries, duplicate prevention and actual handset receipt.
- Public launch remains `no-go` until all critical evidence and operational sign-offs in the Phase 27 acceptance packet are complete.

Zenca is not a replacement for local emergency services. Do not use a real emergency to test message delivery.
