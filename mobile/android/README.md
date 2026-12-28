# Zenca Android feasibility app

This is a deliberately small native Android proof of concept for foreground volume-key event handling.

## Scope

- Native Android Activity and a pure Java four-press sequence detector.
- Volume Down is observed only while this Activity is visible.
- The operating system retains normal volume control.
- The detector requires four non-repeated key-down events within three seconds.
- A completed sequence only changes local test text.

## Safety and limitations

This is **not** the Zenca emergency app and is not connected to Supabase, location services, FCM, SMS, WhatsApp or trusted contacts. It does not create or transmit an alert. Do not rely on it for personal safety or emergency response.

Android does not guarantee that ordinary apps receive volume-key events while backgrounded, locked, force-stopped or restricted by an OEM. This proof of concept intentionally makes no such claim. A real-device test matrix is required before any background shortcut is considered.

## Build and test

Requirements: JDK 17, Android SDK Platform 35, Android Build Tools 35.0.0 and Gradle 8.9.

From this directory:

```sh
gradle :app:testDebugUnitTest
gradle :app:assembleDebug
```

The CI workflow installs the required Gradle and Android SDK versions. No signing key or production credential belongs in this repository.
