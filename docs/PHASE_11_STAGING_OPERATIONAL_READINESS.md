# Zenca Phase 11 — Staging and Operational Readiness

**Status:** Source implementation and automated validation complete in [PR #21](https://github.com/babzin/zenca/pull/21). Live staging rehearsal remains a deployment prerequisite. This phase does not deploy or mutate a live Supabase/Firebase project.

## Why this phase exists

Phases 1–10 establish the main identity, device, guardian, alert, notification, tracker, admin, privacy and abuse-control source foundations. The remaining risk is operational: a correct repository can still be deployed with missing secrets, an incorrect function JWT setting, incomplete cron setup, or mismatched browser origins.

Phase 11 makes those prerequisites explicit and adds a deterministic CI gate before a staging operator performs live integration checks.

## 1. Automated release preflight

Run from the repository root:

```sh
node scripts/zenca-release-preflight.mjs
node --test scripts/zenca-release-preflight.test.mjs
```

The preflight checks:

- Every required Edge Function has a source entrypoint and an explicit `verify_jwt` setting in `backend/supabase/config.toml`.
- All browser-facing functions require JWT verification. The signed `process-notification-queue` worker is the sole configured exception and must remain `verify_jwt = false`; its request authentication is the timestamped HMAC protocol tested by the existing Deno suite.
- Migration filenames use the timestamp convention, have unique timestamps and sort deterministically.
- The notification-worker and privacy-retention cron setup files exist, retain safe placeholders and preserve their intended schedules.
- The frontend environment template contains all required public Supabase/Firebase web-app keys and no private-key marker.

The checks deliberately inspect source configuration only. They do not print environment values, contact external services, run migrations against a hosted project, or prove that remote secrets and cron jobs are configured.

## 2. Staging environment inventory

Create a dedicated non-production Supabase project and Firebase web app. Do not use production users, real emergency incidents or real location data for this rehearsal.

### Supabase project configuration

- Enable Anonymous Sign-Ins for the guest-first citizen experience.
- Configure Auth CAPTCHA/bot protection before any public-facing anonymous sign-up.
- Configure exact HTTPS origins: `APP_ORIGIN`, `ADMIN_APP_ORIGIN` and `TRACKER_ALLOWED_ORIGINS`. Do not use wildcard origins.
- Confirm the project has the required database extensions available: PostGIS, `pg_cron`, `pg_net`, Vault and `pgcrypto` where required by the setup scripts.
- Configure the standard Supabase Edge Function runtime values through the Supabase project; never copy a service-role key into browser configuration.
- Set server-side `FCM_PROJECT_ID`, `FCM_SERVICE_ACCOUNT_JSON` and a strong `NOTIFICATION_WORKER_SECRET` (at least 32 random characters). Keep service-account JSON and HMAC secrets in Supabase secrets/Vault only.

### Browser hosting configuration

- Citizen PWA: use the public values listed in `frontend/zenca-web/.env.example`.
- Admin console: configure its public Supabase URL and anon key in the hosting provider's environment settings.
- Tracker PWA: configure its public Supabase URL and anon key in its `config.js`; set the app URL only if needed.
- Website: configure the public privacy notice and contact details before inviting external testers.
- Apply HTTPS and the repository's security headers at each host. Verify that the configured origin exactly matches the browser origin, including scheme and hostname.

Public anon/publishable keys are intended for browser use but still rely on the database RLS and server authorization model. Never expose service-role keys, Firebase service-account JSON or the notification-worker HMAC secret.

## 3. Controlled staging deployment order

1. **Freeze a release candidate.** Record the exact core, tracker, admin and website commit SHAs. Run the repository CI and release preflight against those commits.
2. **Back up and inspect staging.** Confirm the Supabase project is disposable/non-production. Capture its current migration state and database backup before applying changes.
3. **Apply database migrations.** Use the Supabase CLI against staging only. Review migration output and confirm the complete migration history.
4. **Deploy Edge Functions.** Deploy the functions from the same core commit. Confirm JWT verification remains enabled for every user-facing function and disabled only for the signed notification worker.
5. **Configure secrets and origins.** Add provider secrets and exact origins through Supabase project settings; do not commit them or put them in a browser build.
6. **Configure notification delivery.** Enable the required extensions, create the Vault secrets and install `backend/supabase/setup/notification_worker_cron.sql`. Verify the cron job exists and inspect recent `pg_net` responses. Use a test Firebase project and test devices only.
7. **Configure retention.** Install `backend/supabase/setup/privacy_retention_cron.sql`. Verify the scheduled job exists and confirm a controlled test record is purged according to policy.
8. **Deploy static applications.** Publish the citizen PWA, tracker, admin console and website using their matching public environment values and exact origins.
9. **Run the staging acceptance checklist below.** Record evidence and defects; do not invite public users until all critical checks pass.

## 4. Staging acceptance checklist

### Identity and permissions
- [ ] A fresh citizen browser obtains an anonymous Supabase session without exposing a login gate.
- [ ] Refresh restores the session; sign-out revokes the installation as designed.
- [ ] A second user cannot read or mutate the first user's device, alert, guardian or chat records.
- [ ] A guardian cannot access an alert without an active assignment.
- [ ] An unprivileged account cannot access admin operations.
- [ ] Staff authorization is verified server-side; browser role state alone grants no access.

### Alerts and location
- [ ] A test alert is created through the server workflow and receives a canonical database ID.
- [ ] Repeating the same idempotency request does not create a duplicate.
- [ ] Invalid coordinates, invalid categories and unauthorized state transitions are rejected.
- [ ] Guardian matching uses only verified, available and fresh test locations.
- [ ] Turning guardian availability off clears the stored location.
- [ ] Stale or future responder locations are not exposed in tracker responses.
- [ ] Tracker access fails for an unrelated signed-in account and succeeds only for an authorized participant.

### Notifications
- [ ] Push permission is not requested before the user opts in.
- [ ] A test device token is registered to the authenticated installation.
- [ ] A test alert queues one idempotent notification for each eligible recipient.
- [ ] The signed worker rejects missing, malformed, replayed and stale signatures.
- [ ] A valid worker request processes a bounded batch; transient failures retry and unregistered tokens are retired.
- [ ] Private push content does not include chat message text or raw location data.
- [ ] Disabling push revokes the server token.

### Privacy and operations
- [ ] Error intake rejects unauthenticated requests and redacts test secrets/PII.
- [ ] Account deletion requires the intended reauthentication and confirmation, and is blocked by active operational assignments.
- [ ] A test user can request deletion and their personal records are erased/anonymized as specified.
- [ ] Retention jobs run on schedule and have successful execution evidence.
- [ ] Admin monitoring never exposes raw FCM tokens, precise device coordinates or unrestricted error payloads.
- [ ] Privacy notice, support contact and retention explanations match the actual deployed configuration.

### Reliability and recovery
- [ ] The citizen app, admin console and tracker render usable offline/degraded states.
- [ ] Worker interruption does not lose queued notifications; retry leases recover.
- [ ] A failed deployment can be rolled back to the previously recorded application commit and Edge Function version.
- [ ] Database rollback is not improvised: use a reviewed forward-fix or restore the staging backup.
- [ ] A release operator records test time, commit SHAs, pass/fail evidence and outstanding defects.

## 5. Go/no-go rules

**No-go:** any cross-user data access, unauthenticated privileged action, incorrect worker signature handling, raw token/location exposure, broken account deletion/retention, or missing critical provider configuration.

**Conditional go for closed staging:** all critical identity, authorization, alert and privacy checks pass; non-critical UI defects are documented and assigned.

**Public launch remains blocked** until the Nigerian privacy/legal review, named data controller/operator and support/security contact are in place; CAPTCHA and provider abuse controls are enabled; the production retention policy is approved; and the full staging acceptance checklist has recorded evidence.

## 6. Evidence and limits

- GitHub Actions run [51426972152](https://github.com/babzin/zenca/actions/runs/51426972152) passed all four jobs: release preflight and negative tests, database migrations/pgTAP, Edge Function type checks and frontend build/dependency audit.
- The automated source preflight and its negative tests are part of core CI in this phase.
- The existing database migration/pgTAP, Deno type-check, privacy-helper, notification-auth, frontend build and dependency audit jobs remain in the CI gate.
- Passing CI is not a live staging rehearsal, Firebase delivery test, production deployment, penetration test or legal certification.
- No live Supabase or Firebase project, production secret, real user account, or production data is accessed or changed by this phase.
