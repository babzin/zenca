# Zenca Phase 20 — Optional Foreground Volume-Key SOS Shortcut

**Status:** Opt-in foreground shortcut and automated policy tests are implemented in source. Physical-device support remains unverified. This phase makes no background, lock-screen or force-stopped detection claim.

## Goal

Connect the existing four-press feasibility detector to the Phase 19 confirmed SOS workflow, but only while the Android Activity is visible and only after explicit user opt-in.

## Implemented

- Added a separate **Enable foreground SOS shortcut** menu setting. It is disabled by default and persists until the user turns it off.
- The enable action explains the exact limitations before the setting is saved.
- While the main Zenca Activity is visible, four non-repeated Volume Down key-down events within three seconds open the existing SOS confirmation dialog.
- The same confirmation, foreground location validation, authenticated alert creation and backend idempotency path from Phase 19 are reused.
- Dismissing the confirmation does not request location or create an alert.
- The key handler always delegates to Android's normal key handling so Volume Down retains its normal volume-control behaviour.
- The sequence detector resets when the Activity pauses or stops, preventing a partial sequence from carrying across background transitions.
- Added a pure-Java policy gate and unit tests proving the shortcut is ignored when disabled, for other keys and for repeated long-press events.
- Updated Android build documentation with the opt-in behaviour and support limitations.

## Safety and privacy boundaries

- No volume-key monitoring occurs until the user explicitly enables the shortcut.
- Detection is limited to the visible foreground Activity. It does not use an Accessibility Service, background service, overlay, device-admin privilege or hidden monitoring.
- Four presses only open a confirmation dialog. The alert is not created until the user confirms.
- No background location permission or continuous location tracking is introduced.
- Normal Android volume handling remains enabled.
- The setting can be disabled from the app menu at any time.

## Validation

- Android unit tests cover sequence timing and the opt-in/key/repeat policy.
- CI assembles the debug APK and runs all Android unit tests, frontend build/audit, database migrations/pgTAP, Edge Function checks, release preflight and native SOS validation tests.
- No physical Android device has been tested by CI. OEM key handling, lock-screen state, accessibility features, media sessions and battery-management behaviour remain unverified.

## Explicit limitations

- The shortcut is not expected to work when Zenca is backgrounded, the screen is locked, the process is killed or the app is force-stopped.
- Android and device manufacturers may intercept or alter volume-key events. The shortcut must not be described as reliable until a physical-device support matrix has been completed.
- It does not replace the visible in-app SOS action or local emergency services.
- This phase does not implement SMS, WhatsApp or emergency-service dispatch.

## Exit criteria

- CI passes the Android sequence/policy unit tests, debug APK build, frontend tests, database security tests, Edge Function checks and release preflight.
- Physical-device tests record foreground key-event detection, false activations, missed presses and normal volume behaviour across multiple Android versions and manufacturers.
- User documentation continues to describe the feature as foreground-only until the device/OS matrix supports any broader claim.
