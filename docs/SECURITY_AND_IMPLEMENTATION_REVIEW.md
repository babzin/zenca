# Zenca security and implementation review

**Review basis:** repository source on `master` as inspected before this branch was created.
**Purpose:** record verified code-level risks and define safe prerequisites for implementation.
**Status:** Historical Phase 1 baseline snapshot. Later implementation phases address several findings; see the phase-specific completion records. This document is not a current-state audit, penetration-test report or deployment certification.

## Confirmed repository observations

- `backend/supabase/schema.sql` is empty.
- The checked-in Supabase Edge Functions are `register-device`, `broadcast-alert`, `send-private` and `log-error`.
- The frontend calls additional function routes, including `find-guardians`, `notify-guardians`, `validate-invite`, `mark-invite-used`, `accept-guardian`, `update-guardian-status`, `initialize-payment`, `check-subscription` and `chat-messages`. Matching implementations were not present in the checked-in function tree at review time.
- Frontend code uses tables including `alerts`, `device_tokens`, `trusted_contacts`, `guardians`, `guardian_applications`, `guardian_alerts`, `agencies`, `chat_messages` and `error_logs`, plus RPC functions including `nearby_alerts` and `devices_within_radius`.
- The CI workflow previously requested `contents: write` and pushed generated lockfile changes from pull-request builds.

## Confirmed identity decision

Zenca will use a guest-first citizen experience:

- Citizens should open the app without a visible login or registration step.
- The frontend initializes a Supabase anonymous Auth session when no session exists. This gives each guest an authenticated Supabase user identity for ownership policies without asking the person to enter credentials.
- Guardians should not need a traditional password-based login. Their verified guardian profile must be explicitly linked to the authenticated Supabase user, and guardian permissions must be granted and checked server-side.
- Agency and platform staff retain normal authenticated staff accounts. Anonymous sessions must never receive staff privileges.

**Important deployment prerequisite:** enable Supabase Anonymous Sign-Ins for the target project before deploying this frontend change. If anonymous sign-in is disabled or Supabase is unreachable, session initialization will fail; the app currently exposes that failure through the Auth context but does not yet provide a dedicated recovery screen.

**Important security limitation:** this frontend change does not make the existing device-ID-based guardian lookup secure. The database schema is still empty and no ownership RLS policies are checked in. Do not treat a device UUID, local storage value, or frontend role state as proof of guardian identity or authorization.

## High-priority security findings

### 1. Device registration trusts caller-supplied identity

`register-device` accepts a caller-provided `device_uuid` and FCM token, then writes them using a service-role client. The function does not verify an authenticated user or prove ownership of the device identifier.

**Required remediation:** define the account/device ownership model first; authenticate callers; validate token and coordinates; constrain writes to the authenticated principal; never expose the service-role key to clients.

### 2. Alert broadcast trusts caller-supplied alert data

`broadcast-alert` accepts an alert object from the request and uses its location, category, text and device identifier to select recipients and construct notifications. It does not first load the canonical alert record and verify that the caller is permitted to broadcast it.

**Required remediation:** authenticate the caller, load the alert from the database by ID, verify server-side ownership/authorization and status, and derive all notification content and coordinates from the stored record. Add abuse controls and bounded recipient processing.

### 3. Private notification endpoint accepts arbitrary destination tokens

`send-private` accepts an FCM token, title and body from the request and sends to that token. No authorization or relationship check is visible in the function.

**Required remediation:** accept a recipient identifier rather than a raw token; resolve the token server-side only after verifying that the caller may contact that recipient. Validate message size and apply rate limits.

### 4. Sensitive guardian application data

The frontend submits NIN and BVN alongside guardian application information. No schema, RLS policies, retention rules or server-side access model are checked in, so protection of these fields cannot currently be verified.

**Required remediation:** reconsider whether both identifiers are necessary; avoid collecting them until there is a justified verification workflow; restrict access to specifically authorised reviewers; define retention/deletion and audit requirements; do not expose these fields to ordinary client queries.

### 5. Error logging may expose sensitive operational data

The error logging endpoint accepts caller-provided stack traces and metadata and stores them through a service-role client. It also supports forwarding error details to a configured webhook.

**Required remediation:** constrain accepted fields and sizes, redact tokens/PII, authenticate trusted callers, and avoid forwarding sensitive payloads to arbitrary destinations.

## CI changes in this branch

- Set workflow permissions to `contents: read`.
- Remove the pull-request branch push and lockfile mutation.
- Use the checked-in lockfile with `npm ci`.
- Keep CI limited to validation; code changes must be committed by a developer.

## Frontend guest-session change

- On application startup, restore an existing Supabase session.
- If no session exists, request a Supabase anonymous session automatically.
- Keep the existing email/password methods available for staff sign-in.
- A local encrypted-storage migration failure is logged but does not prevent session initialization.
- The frontend exposes an `authError` value for a future user-facing recovery state.

This is only the client-side guest-session foundation. It does not implement schema migrations, RLS, guardian verification, server-side role assignment, CAPTCHA, rate limiting, or emergency notification authorization.

## Implementation blockers

The schema cannot safely be inferred from frontend call sites alone. Before writing migrations and RLS policies, confirm and implement:

1. Bind each device record and citizen-owned record to `auth.uid()`; keep device UUID as a secondary device identifier only.
2. Bind guardian applications and verified guardian profiles to the same authenticated user identity.
3. Define which staff roles may review guardian applications and which fields they may access.
4. Make alert creation and notification processing server-authoritative; do not trust client-supplied recipients or alert payloads.
5. Define which users may read an alert's location, trusted contacts and chat history.
6. Add anonymous-user abuse controls, including rate limits and an appropriate CAPTCHA or equivalent challenge where practical.
7. Define a safe account/device recovery or transfer path. Anonymous identities can be lost when browser/app storage is cleared or a device is replaced.

Until these decisions are represented in the schema, policies and server functions, the existing service-role endpoints should not be considered safe for public deployment.

## Validation still required

- Enable Anonymous Sign-Ins in a disposable Supabase project and verify session creation, persistence, staff login and logout behavior.
- Apply migrations to a disposable Supabase project and verify RLS with anon, authenticated and privileged test users.
- Add Edge Function unit/integration tests for unauthenticated access, cross-user access, invalid payloads, abuse limits and notification targeting.
- Run frontend build, lint/type checks where configured, dependency audit and end-to-end tests.
- Perform a live integration test with non-production Supabase and Firebase credentials.
- Review deployment configuration and confirm no secrets or production identifiers are committed.

## Scope note

This is a source review based on repository contents. It does not establish that any Supabase project is deployed, that its live policies match the repository, or that notification delivery works in production.
