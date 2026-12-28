# Zenca Phase 19 — Native Android SOS Workflow

**Status:** Source implementation and automated checks prepared in PR. Physical-device and live staging acceptance remain outstanding. This phase does not claim emergency-service integration or dependable background hardware-key activation.

## Goal

Connect an explicit, user-confirmed SOS action in the native Android shell to Zenca's existing server-authoritative emergency alert workflow. Keep alert creation, authorization, guardian matching and notification dispatch on the backend.

## Implemented

- Added **Send emergency SOS** to the Android app menu.
- The action first displays a confirmation dialog. Cancelling it performs no location request and creates no alert.
- After confirmation, the app requests foreground location permission only when needed and obtains a fresh high-accuracy location fix.
- The native layer rejects missing, invalid, stale or excessively inaccurate fixes before handing a request to the bundled first-party WebView.
- A random UUID request identifier is generated natively and preserved through the frontend request, allowing the backend's existing idempotency mechanism to safely recognize retries.
- The WebView passes the request to the existing alert-workflow function using the authenticated session and registered device identity. No service-role key or privileged backend logic is moved into Android.
- The existing alert UI reports the actual server result, including duplicate detection and guardian-matching status. It does not claim that a push notification was delivered.
- Added shared frontend validation for fresh alert coordinates and native SOS payloads, with automated tests for invalid IDs, coordinate bounds, accuracy, stale timestamps and future timestamps.
- The browser SOS action now also requires a fresh location fix instead of silently relying on an old geolocation reading.

## User and privacy boundaries

- The native SOS action is foreground-only and requires an explicit user confirmation.
- Location is requested for the SOS action; this phase does not add background location permission, continuous tracking or a location foreground service.
- The captured fix is sent to the existing alert creation workflow. It is not written into the separate persistent device-location field by this trigger.
- The native event is delivered only to the trusted bundled WebView origin. No general-purpose JavaScript-to-native bridge is introduced.
- A failed location read, denied permission, invalid payload or backend error must be surfaced as a failure. No successful alert is claimed without the backend response.
- The Android screen and confirmation text explicitly state that Zenca does not contact emergency services directly.

## Validation

- Frontend Node tests cover native SOS payload validation and location freshness.
- CI runs the new native SOS tests alongside the frontend build and existing Android tests/APK assembly.
- Existing database idempotency, alert ownership, alert transition, guardian assignment and notification pipeline tests remain in the full CI gate.
- Physical Android devices and a dedicated staging Supabase/Firebase environment are required to validate permission UX, location capture, WebView handoff, account state and actual push delivery.

## Explicit limitations

- This does not implement reliable background or lock-screen volume-key detection. The existing volume-key screen remains a foreground-only feasibility test.
- It does not implement SMS, WhatsApp or emergency-service dispatch.
- It does not guarantee mobile-network availability, GPS availability, guardian availability or recipient notification delivery.
- The existing server stores the alert's coordinates; this phase validates native accuracy and freshness before submission but does not add separate accuracy metadata columns to the alert record.
- Do not represent this build as a certified or dependable emergency response service. Complete physical-device and staging acceptance before any public emergency-readiness claim.

## Exit criteria

- CI passes frontend build/audit, native SOS validation tests, database migration/pgTAP tests, Edge Function checks, release preflight, Android unit tests and debug APK assembly.
- The Android confirmation/cancel flow, foreground permission flow, fresh location handling, authenticated alert creation and duplicate retry behaviour are verified on physical test devices against non-production services.
- A staging operator records the resulting alert status and notification delivery evidence without involving real emergency contacts.
