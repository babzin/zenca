# Zenca Phase 32 — Staging readiness and controlled delivery acceptance

**Status:** Repository-side staging checks and acceptance runbook are implemented. No hosted Zenca staging project was available to this work, so no remote migration, function deployment, secret write, cron installation or provider message was attempted.

## Goal

Move the trusted-contact SMS/WhatsApp path from source-level confidence toward a controlled, observable staging acceptance. This phase deliberately separates configuration correctness from live provider delivery and keeps production out of scope.

## Changes

- Adds `scripts/zenca-staging-config-check.mjs`, an offline, fail-closed validator for the staging project ref, Supabase URL/key separation, Twilio identifiers, channel sender formats, worker secret length and exact status callback URL.
- The validator requires `ZENCA_DEPLOY_TARGET=staging`, makes no network calls and never prints secret values.
- Extends release preflight to include all trusted-contact Edge Functions and their expected JWT-verification settings.
- Extends release preflight to check the trusted-contact cron setup script and required server-side environment variable names.
- Adds read-only SQL checks for enabled extensions, the scheduled job, Vault secret names, aggregate delivery states, worker runs and cron execution history.
- Adds automated tests for valid configuration, production-target rejection, project-ref mismatch, callback mismatch, malformed provider values, placeholders and secret redaction.

## Offline checks

Run from the repository root:

```sh
node scripts/zenca-staging-config-check.mjs
node --test scripts/zenca-staging-config-check.test.mjs
node scripts/zenca-release-preflight.mjs
node --test scripts/zenca-release-preflight.test.mjs
```

The staging configuration checker reads environment variables only. It does not authenticate to Supabase or Twilio, deploy code, write secrets, install cron or send messages.

## Controlled staging sequence

1. Create or identify a **dedicated Zenca staging Supabase project**. Do not use the production project, a different application project, or a personal project with unrelated data. Record its project ref and URL in the restricted staging record.
2. Use the current Supabase CLI help/documentation for the installed CLI major version. Supabase CLI v3 is local-first; remote database operations must explicitly target the linked remote project. Confirm the project ref before every remote operation.
3. Apply the repository migrations to the staging database only. Review migration status before and after applying them. Do not run a database reset against a hosted project.
4. Deploy the required trusted-contact functions to that staging project: `trusted-contact-consent`, `trusted-contact-channel-verification`, `process-trusted-contact-dispatch` and `trusted-contact-message-status`. Keep JWT verification disabled only for the endpoints whose handlers perform their own bearer-token, signed-worker or Twilio-signature verification.
5. Add the required server-side secrets through the Supabase project secret manager. Never place service-role keys, Twilio API secrets, the Twilio Auth Token or the worker HMAC secret in frontend variables, Git, screenshots or evidence.
6. Configure Twilio senders and an approved WhatsApp Content Template for the staging account. Provider account status, sender registration and template approval must be checked in the provider console; the offline validator cannot establish these facts.
7. Set the environment values listed below in a secure local shell or secret manager and run the offline staging configuration check. Do not paste secret values into ChatGPT, GitHub issues or logs.
8. Enable the required pg_cron, pg_net and Vault extensions in the staging project. Populate the three Vault entries using the existing `backend/supabase/setup/trusted_contact_dispatch_cron.sql` with staging-only values, then install the one-minute schedule.
9. Run `backend/supabase/setup/trusted_contact_dispatch_staging_verify.sql` in the staging SQL editor. Confirm the schedule is active, the expected Vault secret **names** exist, worker runs are recent and the aggregate queue behaves as expected. The SQL never selects Vault secret values or recipient records.
10. Use synthetic accounts and controlled test numbers. Verify SMS and WhatsApp separately, including current channel-specific consent, unexpired channel verification, alert cancellation, consent withdrawal, signed callbacks, transient retry, permanent rejection, ambiguous provider outcome and duplicate prevention.
11. Verify a message on the controlled receiving handset. A Twilio API acceptance response is not proof of delivery to a handset. Check the provider callback and the Zenca delivery state independently.
12. Record only redacted evidence references and the exact release commit in `docs/staging/acceptance-evidence.template.json`. Keep the public-launch decision at `no-go` until every critical gate and required sign-off is complete.

## Required staging environment names

The offline checker expects these names and validates formats without returning values:

- `ZENCA_DEPLOY_TARGET=staging`
- `ZENCA_STAGING_PROJECT_REF`
- `ZENCA_STAGING_SUPABASE_URL`
- `ZENCA_STAGING_PUBLISHABLE_KEY`
- `SUPABASE_URL` (must equal the staging URL)
- `SUPABASE_SERVICE_ROLE_KEY` (server-side only)
- `TRUSTED_CONTACT_WORKER_SECRET`
- `TWILIO_ACCOUNT_SID`
- `TWILIO_API_KEY_SID`
- `TWILIO_API_KEY_SECRET`
- `TWILIO_SMS_FROM`
- `TWILIO_WHATSAPP_FROM`
- `TWILIO_WHATSAPP_CONTENT_SID`
- `TWILIO_STATUS_CALLBACK_URL` (must point to the staging project's callback)
- `TWILIO_AUTH_TOKEN`

The publishable key is used only for the scheduled request's API-key header. The service-role key is used only by server-side Edge Functions. The worker secret is separate from both. Do not expose any of them to the browser.

## Acceptance boundaries

- The project ref and callback must refer to the same dedicated staging project.
- Do not test with a real emergency or an unsuspecting contact.
- Use only synthetic user data and test contacts who have explicitly agreed to receive test messages.
- A controlled live-provider test may incur messaging charges. Obtain the account owner's approval before sending.
- WhatsApp template approval and provider account capability require manual provider-side confirmation.
- A passing offline checker, GitHub CI, provider API acceptance or an aggregate dashboard status is not end-to-end delivery evidence.
- Do not represent Zenca as a dependable emergency-response service or as a replacement for local emergency services.

## External blocker

At the time of this phase, the connected Supabase integration did not expose a project identified as Zenca. No unrelated project was changed. Hosted staging acceptance remains blocked until a dedicated Zenca staging project and authorized provider configuration are available.
