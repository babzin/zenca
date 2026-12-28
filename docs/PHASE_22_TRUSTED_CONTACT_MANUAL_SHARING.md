# Zenca Phase 22 — Consent-Gated Manual Contact Sharing

**Status:** Per-contact SMS/WhatsApp compose actions, E.164 validation and server-side consent eligibility checks are implemented in source. No provider delivery or contact invitation flow is enabled.

## Implemented

- The post-alert Share dialog loads the signed-in user's trusted contacts and per-channel consent records.
- Before enabling contact-specific actions, the frontend calls an authenticated Edge Function that verifies contact ownership and asks the service-only database eligibility guard about SMS and WhatsApp independently.
- A contact-specific SMS action is enabled only when the server confirms valid, evidenced, unrevoked SMS consent that matches the current E.164 phone number.
- A contact-specific WhatsApp action has the same independent check for WhatsApp consent.
- Missing, pending, declined, withdrawn, unsupported-version, mismatched-phone or unverifiable consent keeps the relevant action disabled.
- The SMS action opens the device messaging composer with a prefilled message. Android routes only `sms:` and `smsto:` schemes to `ACTION_SENDTO`; no SMS permission or direct-send API is used.
- The WhatsApp action opens a contact-specific `wa.me` compose link.
- The alert message includes category, details, time, alert reference, captured map coordinates and accuracy when available. Missing coordinates are disclosed instead of fabricated.
- Contact phone numbers must already be valid E.164 values; the UI does not guess or silently rewrite a country code.
- Added frontend tests for phone validation, compose URLs, map coordinates and missing-location handling, plus Android URI allowlist tests.

## Consent and delivery boundaries

- The Phase 21 consent ledger remains authoritative. The browser cannot create or modify consent records.
- The eligibility Edge Function authenticates the caller, verifies each contact belongs to that account, rate-limits checks and calls the service-only eligibility RPC.
- Contact-specific actions are user-mediated. The user reviews and sends the prefilled message in the SMS or WhatsApp app.
- Opening a composer is not proof of sending, provider acceptance or recipient delivery.
- The separate general share controls are user-directed sharing tools and do not represent private-contact consent.
- The contact-controlled invitation/verification flow has not been implemented. Until a contact has a valid consent record, the per-contact buttons remain disabled.

## Explicit non-goals

- No automatic SMS or WhatsApp send.
- No SMS provider or WhatsApp Business Platform adapter.
- No provider credentials, billing or delivery callbacks.
- This phase does not independently verify phone ownership or create consent evidence; it trusts the existing ledger's recorded source, evidence hash and exact phone snapshot. The contact-controlled invitation/verification flow remains deferred.
- No test message to real contacts.

## Validation

- CI runs the new contact-share tests and Deno type-checks the consent eligibility Edge Function.
- Android unit tests verify that only `sms:` and `smsto:` schemes can open the native messaging composer.
- CI must also pass the existing frontend build/audit, database migration/security tests, Edge Function checks, release preflight, Android unit tests and debug APK assembly.
- CI does not prove a device has an SMS app or WhatsApp installed, that the user sends the message, or that a recipient receives it.
