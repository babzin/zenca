# Zenca Phase 10 — Security, Privacy and Abuse Protection

**Status:** Merged to `master` in PR #19 (commit `19316f0`); all Phase 10 CI checks passed.  
**Scope:** Core Supabase backend, citizen/guardian PWA, standalone tracker CORS, public privacy notice.  
**Related repositories:** `babzin/zenca`, `babzin/zenca-website`.

## Delivered in this phase

### 1. Authenticated and minimized error intake
- Replaced the legacy `log-error` endpoint that accepted unauthenticated arbitrary payloads, persisted caller-provided stack traces and forwarded data to an arbitrary webhook.
- Error reports now require a valid Supabase JWT and are limited to 4 KB.
- The endpoint stores a bounded message after redacting bearer tokens, JWT-shaped values, email addresses and phone numbers.
- Metadata is restricted to a small operational allowlist (`code`, `operation`, `component`, `route`, `status`, `build`, `environment`) and primitive values only.
- Caller-supplied alert IDs, device IDs and stack traces are not persisted. The arbitrary `ERROR_WEBHOOK_URL` forwarding path was removed to eliminate an SSRF/data-exfiltration risk.
- Error reports are limited to 30 per authenticated user per minute.

### 2. Server-side account deletion and personal-data erasure
- Added `delete-account`, which verifies the caller's JWT and requires an explicit typed confirmation.
- Permanent accounts must reauthenticate by supplying their password; the Edge Function verifies that password through Supabase Auth and confirms the reauthenticated user ID matches the caller.
- The server-side erasure routine removes owned alerts, chat messages, trusted contacts, guardian applications/profiles, device tokens, device registrations, notification records and device-linked error records.
- Audit actor/subject references and associated metadata are anonymized before the Auth account is deleted.
- Deletion is blocked while the user has an active alert, active guardian assignment or active staff role. These safety/operational constraints must be resolved first.
- If Auth account deletion fails after personal-data erasure, the endpoint returns a retryable error; the erasure routine is safe to call again.
- Settings now exposes a destructive-action flow with password reauthentication for permanent accounts and a typed confirmation phrase.

### 3. Abuse controls
A private fixed-window rate-limit table and atomic service-only `consume_rate_limit` routine were added. Counters are keyed by authenticated user, action and time window; they are not readable by browser roles.

| Action | Limit |
|---|---:|
| New alert creation | Existing database rule: 5 per user per hour |
| Alert cancellation/resolution | 20 per user per minute |
| Device registration | 10 per user per hour |
| Device location updates | 60 per user per minute |
| Guardian location updates | 60 per user per minute |
| Guardian availability changes | 20 per user per minute |
| Guardian application submissions | 3 per user per day |
| Other guardian workflow actions | 30 per user per minute |
| Guardian administrator actions | 120 per administrator per minute |
| Guardian invitation creation | 10 per administrator per day |
| Alert notification broadcast | 60 per administrator per minute |
| Authorized alert-tracking reads | 120 per user per minute |
| Private notification requests | 30 per user per minute |
| Error reports | 30 per user per minute |
| Account deletion attempts | 2 per user per day |
| Chat message creation | Existing database rule: 20 per user per alert per minute |

These are per-account controls, not a complete IP-level DDoS or Sybil-abuse solution. Anonymous sign-up can create fresh identities; before public launch, enable Supabase Auth CAPTCHA/bot protection and appropriate provider-level abuse controls. No CAPTCHA secret or third-party account was created in this phase.

### 4. Location and operational-data retention
The new service-only `purge_expired_data()` routine applies these defaults:

| Data | Retention |
|---|---|
| Precise device/guardian location | Clear after 24 hours without a fresh update; stale guardian availability is disabled |
| Operational error reports | 30 days |
| Terminal notification delivery records | 90 days after creation |
| Chat messages on resolved/cancelled/expired alerts | 180 days after alert closure |
| Expired, used or revoked guardian invitations | 90 days after expiry/use/revocation |
| Rejected/withdrawn guardian applications | 365 days after last update |
| Security audit records | 365 days |
| Incident/alert records | Not automatically purged; a jurisdiction-specific incident retention schedule is still required |

Added `backend/supabase/setup/privacy_retention_cron.sql` to schedule the cleanup daily at 03:17 UTC after `pg_cron` is enabled in the target Supabase project. The cleanup routine can also be invoked by a trusted service-role process. Merely merging this file does not schedule a production job.

### 5. CORS and request boundaries
- Removed wildcard CORS fallbacks from authenticated browser endpoints; core endpoints require the exact configured `APP_ORIGIN`.
- The admin endpoint supports a separate exact `ADMIN_APP_ORIGIN`.
- The tracker endpoint now fails closed when no configured origin matches; it does not treat an empty allowlist as permission for every origin.
- The signed notification worker does not advertise browser cross-origin access.
- All changes preserve JWT/server-side authorization; CORS is not treated as an authorization boundary.

### 6. Public privacy notice
The website repository adds `privacy.html`, linked from the public homepage. It explains categories of data, location/notification choices, Supabase and Firebase processing, the current retention defaults, account deletion, product limitations and the remaining pre-launch configuration requirements. Static CI checks the presence of the policy and its retention disclosures.

## Validation added

- Database pgTAP coverage for private rate-limit storage, service-only execution, fixed-window limits, per-user isolation, invalid arguments, account-erasure preconditions, data removal, anonymized audit event and retention cleanup.
- Deno tests for token/PII redaction and strict error-metadata allowlisting.
- CI now type-checks `log-error` and `delete-account`, and runs the privacy-helper tests.
- Existing frontend production build and complete migration/pgTAP suite remain in the CI gate.
- The frontend dependency audit identified six advisories (one moderate, four high and one critical). Direct dependencies and the lockfile were updated to patched releases: Axios 1.23.0, React Router 7.18.8, Vite 8.4.5, plus patched `follow-redirects`, `source-map-js`, Rolldown and PostCSS transitive packages. The audit-fix validation reported zero vulnerabilities; CI now runs `npm audit --audit-level=high` against the committed lockfile.
- Website CI checks local privacy-policy links, provider disclosures, account-deletion wording and all published retention periods. The public privacy notice and invitation-retention clarification are merged to `babzin/zenca-website`.
- GitHub Actions run `51404879726` completed successfully: 222 database tests across six pgTAP files; five notification-worker auth tests; three privacy-sanitization tests; Edge Function type checks; production frontend build; and `npm audit` reported zero vulnerabilities.

## Deployment prerequisites and limits

This phase is source-level implementation, not a claim that production controls are live. Before public launch:

1. Apply the new migration to a disposable Supabase project first, then to the intended project after reviewing its current state.
2. Deploy the updated Edge Functions, including `log-error` and `delete-account`.
3. Configure exact HTTPS origins in `APP_ORIGIN`, `ADMIN_APP_ORIGIN` and `TRACKER_ALLOWED_ORIGINS`; do not use wildcard values.
4. Enable Supabase Auth CAPTCHA/bot protection for anonymous sign-ups and configure the provider secrets in Supabase, not in source control.
5. Enable `pg_cron` and run `backend/supabase/setup/privacy_retention_cron.sql`; verify the scheduled job and its execution history.
6. Test account deletion, active-alert/assignment blocking, password reauthentication, stale-location cleanup and rate limits in a non-production Supabase project.
7. Review retention windows with appropriate Nigerian data-protection/legal expertise before production. The current schedule is a product default, not a legal determination.
8. Publish the final operator identity and a private privacy-request/security contact channel before public launch.

No live Supabase project, production secrets, real user records, or production account deletion was accessed or changed. A passing CI run will validate the checked-in code and disposable local database tests; it will not certify production deployment, CAPTCHA configuration, scheduled cleanup or a penetration test.
