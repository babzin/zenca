# Zenca Phase 12 — Deployment Surface Completeness

**Status:** Source-level hardening prepared in PR; CI validation is required before sign-off. Live staging remains a separate prerequisite and is not claimed by this phase.

## Why this phase exists

Phase 11's release preflight checked the configured Edge Functions, JWT settings, migration naming, cron setup and browser environment template. A source audit against the actual function directory and CI type-check list found that three authenticated Edge Functions were not included in that preflight inventory and had no explicit function-level JWT configuration:

- `register-device`
- `merge-anonymous-account`
- `send-private`

This meant the release preflight could pass while these deployed endpoints were not represented in the explicit JWT configuration gate.

## Changes

- Added all three endpoints to `backend/supabase/config.toml` with `verify_jwt = true`.
- Added all three to the required release-preflight inventory.
- Updated the preflight test fixture to model the complete function inventory and keep the expected count in sync.
- Preserved the sole intentional JWT-verification exception: `process-notification-queue`, which uses the separately tested timestamped HMAC request authentication.

## Security reasoning

These three endpoints are user-facing authenticated operations. Supabase gateway JWT verification must be explicitly enabled, while each function continues to perform its own user/session and authorization checks. JWT gateway verification is an additional boundary, not a replacement for application-level authorization.

The notification worker remains the only function configured with gateway JWT verification disabled because it authenticates its requests using the signed worker protocol.

## Validation and limits

- The existing Phase 11 post-merge CI run passed all four jobs: [run 51427628605](https://github.com/babzin/zenca/actions/runs/51427628605).
- The changes in this phase require a fresh CI run on the PR branch; no new test result is claimed until that run completes.
- This is a source-configuration correction. It does not deploy Edge Functions, prove the hosted project's deployed JWT settings, or exercise live Supabase authentication.
- Live staging verification, Firebase delivery and browser/device end-to-end tests remain outstanding until a dedicated non-production environment is available.

## Exit criteria

- [ ] CI release preflight and its negative tests pass with all 16 Edge Functions represented.
- [ ] Database migration/security tests, Edge Function type checks and frontend build pass.
- [ ] A staging operator later verifies the deployed function configuration and executes the Phase 11 acceptance checklist.
