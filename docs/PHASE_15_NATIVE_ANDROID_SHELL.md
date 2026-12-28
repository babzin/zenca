# Zenca Phase 15 — Native Android Web Shell

**Status:** Native Android shell and bundled React client. Backend-native identity, FCM and location integration remain separate work.

## Goal

Package the existing React/Vite client inside a native Android application without duplicating the existing product UI or moving privileged logic into the device.

## Implemented

- Native Android launcher Activity hosts the bundled React build in Android WebView.
- The web client is served from AndroidX WebViewAssetLoader over its secure local HTTPS origin.
- A small SPA asset handler serves static files and falls back to `index.html` for React Router paths.
- WebView file/content access, mixed content and zoom are disabled; Safe Browsing is enabled.
- Only the local app-assets origin remains inside the WebView. External HTTP(S) navigation is handed to the device browser.
- The previous foreground-only Volume Down test remains accessible from the native overflow menu.
- CI builds the web client, copies its production bundle into generated Android assets, runs native unit tests and assembles the Android debug APK.

## Security and integration boundaries

- The shell uses no JavaScript bridge and exposes no Android native methods to web content.
- The native app requires internet access for Supabase-backed features.
- The web bundle is packaged locally, but authenticated backend operations still require network access.
- Native FCM registration, native location permissions, native device identity, OAuth/deep-link return handling and trusted-contact messaging are not implemented in this phase.
- Web push support inside Android WebView is not assumed. Native push must be integrated and verified separately.
- The volume-key experiment remains foreground-only and test-only.

## Build pipeline

CI builds `frontend/zenca-web`, copies the contents of its `dist` directory into `mobile/android/app/src/main/assets`, then runs Android tests and assembles a debug APK. Generated web assets are ignored by Git so that the source remains the single source of truth.

For a local build, install JDK 17, Gradle 8.9 and Android SDK 35, then run:

```sh
cd frontend/zenca-web
npm ci
npm run build
cd ../..
mkdir -p mobile/android/app/src/main/assets
cp -R frontend/zenca-web/dist/. mobile/android/app/src/main/assets/
cd mobile/android
gradle :app:testDebugUnitTest
gradle :app:assembleDebug
```

## Validation and limits

- Unit tests cover the volume-key sequence detector and local/external navigation policy.
- CI must pass the existing frontend build/audit, database migration/security tests, Edge Function checks, release preflight, Android unit tests and debug APK assembly.
- This phase does not claim physical-device UI acceptance, successful login inside the shell, OAuth callback handling, native notifications, native background location or emergency alert delivery.
- A release-signed APK and physical Android acceptance remain separate requirements.
