# Zenca Phase 21 — Trusted-Contact Manual SMS and WhatsApp Fallback

**Status:** User-mediated compose links are implemented. Automated SMS/WhatsApp delivery is not implemented.

## Implemented

- The post-alert Share dialog loads trusted contacts for the signed-in account.
- Each contact with a valid E.164 phone number gets **SMS** and **WhatsApp** actions.
- SMS opens the device's messaging composer with the alert message prefilled. The Android WebView routes only `sms:` and `smsto:` schemes to the native `ACTION_SENDTO` handler.
- WhatsApp opens a contact-specific `wa.me` compose link with the message prefilled.
- The message includes the alert category, user-provided details, timestamp, alert reference, map link and accuracy radius when available.
- Missing coordinates are disclosed as unavailable. No address is fabricated.
- Trusted-contact phone numbers are normalized/validated as E.164 before being saved or used for contact-specific compose actions.
- Tests cover phone normalization, invalid local numbers, SMS URI generation, WhatsApp URL generation, location inclusion and missing-location handling.

## Consent and delivery boundaries

- The UI tells the account holder to use these actions only for contacts who agreed to receive emergency messages.
- This phase does not collect or verify contact-side consent, phone ownership or WhatsApp opt-in. It does not send any message automatically.
- The user must review and tap Send in the SMS or WhatsApp app.
- Opening a composer is not proof that a message was sent, accepted or delivered. Zenca does not receive delivery receipts from these compose links.
- No SMS permission, direct-device SMS send, SMS provider credentials or WhatsApp Business API credentials are used.

## Deferred work

Automated server-initiated delivery still requires a separate phase for verified contact consent, per-channel preferences, provider selection, server-side secrets, rate limits, retry/deduplication, delivery callbacks, test mode and provider acceptance testing. WhatsApp Business Platform setup and any required billing are not included.

## Validation and limitations

- CI must pass frontend build/audit, platform tests, trusted-contact compose tests, database migration/security tests, Edge Function checks, release preflight, Android unit tests and debug APK assembly.
- CI verifies generated compose links and Android URI allowlisting. It does not prove that a specific device has an SMS app or WhatsApp installed, that the user sends the message, or that the recipient receives it.
- No automated delivery or emergency-response readiness is claimed.
