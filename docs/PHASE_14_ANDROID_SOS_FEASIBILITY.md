# Zenca Phase 14 — Android SOS Feasibility Prototype

**Status:** Native foreground-only proof of concept and CI build gate. This phase does not implement production SOS delivery or background hardware-key monitoring.

## Goal

Start the Android-native work with a small, testable feasibility app before introducing platform permissions, backend integration or real-contact messaging.

## Implemented

- Added a standalone Android application module under `mobile/android`.
- Added a pure Java four-press sequence detector with a three-second window.
- The Activity observes non-repeated Volume Down key-down events only while it is visible.
- The operating system retains its normal volume-control behaviour.
- A completed sequence only changes local test text. It does not create an alert, request location, call Supabase, register FCM, or contact anyone.
- Added unit tests for successful detection, expiry, exact window boundary, timestamp rollback and single-completion behaviour.
- Added a CI job to run unit tests and assemble a debug APK using JDK 17, Gradle 8.9 and Android SDK 35.

## Explicit limitations

- No Android hardware has been tested by CI.
- This prototype does not establish volume-key delivery while backgrounded, locked, force-stopped or under OEM battery restrictions.
- It is not an emergency app and must not be relied on for personal safety.
- There is no native authentication, device registration, location service, push registration, alert workflow, SMS or WhatsApp integration.
- There is no release signing configuration or production APK.

## Validation

The Phase 14 pull request must pass:
- Existing frontend production build and high-severity dependency audit.
- Supabase migration and database security tests.
- Edge Function type-checks and privacy tests.
- Release-preflight checks.
- Android unit tests and debug APK assembly.

Physical-device validation remains a separate acceptance requirement. Test at least two Android versions and multiple manufacturers, and record whether the key event is received in foreground, background and locked-screen states. Do not represent unsupported states as dependable.

## Next work

After this feasibility prototype is merged, continue with the native mobile shell and platform integration in small phases. Keep the existing web client operational and the Supabase backend authoritative. Native installation identity, push and location must be added with explicit user permission and separate native platform metadata before any production SOS flow is enabled.
