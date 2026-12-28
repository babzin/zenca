# Zenca Android app

The Android project hosts the existing React/Vite client in a native WebView shell. The web client remains the source of truth for the shared interface.

## Build and test

Requirements: JDK 17, Gradle 8.9, Android SDK Platform 35 and Build Tools 35.0.0, plus Node.js 22.

From the repository root:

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

The debug APK is created at:

`mobile/android/app/build/outputs/apk/debug/app-debug.apk`

CI performs the same web-build, asset-copy, unit-test and APK-assembly sequence. Generated assets and build output are not committed.

## WebView security

- The React bundle is served from AndroidX WebViewAssetLoader on its secure local HTTPS origin.
- File and content access are disabled.
- Mixed content is blocked and Safe Browsing is enabled.
- Only the local app-assets origin remains inside the WebView.
- External HTTP(S) links open in the system browser.
- No JavaScript interface exposes native methods to web content.

## Included test screen

Use the native overflow menu's **Volume-key test** entry to open the Phase 14 local test. It observes four Volume Down presses within three seconds only while that screen is visible. Normal system volume control remains active.

## Not yet implemented

This shell is not a complete native emergency client. Native Supabase identity/device registration, OAuth/deep-link callback handling, FCM registration, native location permissions, background execution and trusted-contact SMS/WhatsApp delivery remain separate phases. Web push inside Android WebView is not assumed to work.

The volume-key screen is test-only. It does not create alerts, access location or contact anyone, and it does not prove background or lock-screen detection. Do not rely on this prototype for personal safety or emergency response. A release-signed APK and physical-device acceptance are still required.
