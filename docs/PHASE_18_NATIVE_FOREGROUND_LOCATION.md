# Zenca Phase 18 — Native Foreground Location

**Status:** Explicit one-shot Android location capture, metadata validation, authenticated update and clear flows are implemented in source. Live device permissions and hosted Supabase configuration are not verified.

## Implemented

- Added Google Play Services Fused Location Provider.
- The Android manifest requests only coarse and fine foreground location permissions. No background location permission or background location service is added.
- The user must explicitly choose **Share current location** from the Android app menu.
- The app requests location permission at that point, supports Android's approximate-location choice, and obtains one current balanced-accuracy fix.
- Native fixes are rejected if coordinates are invalid, accuracy is missing/outside 0–10,000 metres, or the capture time is more than two minutes old or one minute in the future.
- The fix is handed one-way to the trusted local WebView. The authenticated frontend sends coordinates, accuracy radius and capture timestamp to the existing location Edge Function.
- The backend validates coordinate bounds, accuracy and freshness, applies the existing per-user rate limit, and stores accuracy alongside the location.
- Added **Clear shared location** to the Android menu. The authenticated frontend calls the same Edge Function's clear action, and a service-only RPC removes coordinates, timestamp and accuracy together.
- Clearing is idempotent and owner-bound. Disabling push and retention cleanup also clear accuracy metadata through a database trigger.
- Added Android unit tests for foreground fix validity and pgTAP tests for freshness, accuracy bounds, ownership and clearing.

## Privacy and permission model

- Location permission is not requested at app launch.
- No background location permission, continuous location listener, foreground service or periodic polling is present.
- A location is shared only after the user taps **Share current location**.
- A one-shot fix is available locally to the SOS workflow even if native push is not enabled. Persisting the fix for nearby-alert matching requires an active native push registration; without one, the fix is not stored in the notification-device table.
- The user can clear the previously shared location from the Android menu. Disabling push also clears the device location.
- No location fix is persisted in browser local storage by the native bridge. The backend stores only the latest shared fix and its accuracy metadata, subject to existing retention rules.

## Backend behaviour

The `update-device-location` Edge Function now supports:
- A normal location update with optional `accuracy_m` and `captured_at`.
- An explicit `clear: true` action.

The service-only `update_device_location_with_metadata` RPC enforces geographic bounds, accuracy bounds and a 15-minute freshness window. The service-only `clear_device_location` RPC removes location, timestamp and accuracy for an active device owned by the authenticated user. Browser clients cannot call either RPC directly.

## Validation and limits

- CI must pass database migration/security tests, Edge Function checks, frontend build/audit and platform tests, release preflight, Android unit tests and APK assembly.
- CI does not grant physical location permission or test GPS hardware.
- No real Android device, live Supabase secret or live alert recipient environment was available.
- This phase does not implement background tracking, background SOS, reliable lock-screen volume-key detection, SMS/WhatsApp delivery or emergency-service integration.
- Do not treat the prototype as an emergency service until physical-device permission, accuracy, clear-location and alert-delivery acceptance tests pass.
