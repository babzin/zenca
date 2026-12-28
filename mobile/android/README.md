# Zenca Android app

The Android project hosts the existing React/Vite client in a native WebView shell and uses native Firebase Cloud Messaging for Android push delivery. The web client remains the source of truth for the shared interface and authenticated device registration.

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

CI performs the same web-build, asset-copy, unit-test and APK-assembly sequence. Generated web assets and build output are not committed.

## Enable Firebase for a local/device build

1. Register an Android app in the Zenca Firebase project with package name `com.zenca.mobile`.
2. Download its `google-services.json` into `mobile/android/app/google-services.json`.
3. Keep that file out of Git. It is ignored by the repository.
4. Configure the Supabase Edge Function secrets `FCM_PROJECT_ID` and `FCM_SERVICE_ACCOUNT_JSON` with the matching Firebase project and server-side service account.
5. Preserve `APP_ORIGIN` and add `APP_ORIGINS=https://appassets.androidplatform.net` in Supabase Edge Function secrets.

Without the local Firebase config file, the app still compiles, but Firebase cannot initialize and native notifications remain unavailable.

## Native notification controls

- Open the Android app menu and choose **Enable native notifications**.
- On Android 13 and later, grant the notification permission when prompted.
- The app then obtains an FCM token and registers it through the authenticated Supabase device-registration flow.
- Use **Disable native notifications** in the same menu to delete the FCM token and request server-side token revocation.
- If notification permission is later disabled in Android settings, the app revokes the token when it next resumes.

FCM auto-init is disabled by default. No token is requested until the user explicitly enables native notifications.

## WebView security

- The React bundle is served from AndroidX WebViewAssetLoader on its secure local HTTPS origin.
- File and content access are disabled.
- Mixed content is blocked and Safe Browsing is enabled.
- Only the local app-assets origin remains inside the WebView.
- External HTTP(S) links open in the system browser.
- No JavaScript interface exposes Android native methods to web content. Native FCM token updates are passed one-way to the trusted local page.

## Optional foreground SOS shortcut

- The shortcut is off by default and must be explicitly enabled from the Android app menu.
- While Zenca is open and visible, four non-repeated Volume Down presses within three seconds open the same SOS confirmation dialog as the menu action.
- Confirming continues through the Phase 19 foreground location and authenticated alert workflow. Dismissing the dialog sends nothing.
- Volume Down continues to control system volume.
- The shortcut resets when the Activity pauses and does not monitor keys in the background, on the lock screen, after force-stop or during reboot.
- Android/OEM behaviour can prevent key events from reaching an ordinary app. Physical-device testing is required; this is not a guaranteed emergency trigger.

## Included test screen

Use the native overflow menu's **Volume-key test** entry to open the Phase 14 local test. It observes four Volume Down presses within three seconds only while that screen is visible. Normal system volume control remains active. It does not send an SOS.

## Not yet implemented

Background location, OAuth/deep-link return handling, reliable background volume-key SOS, automated SMS/WhatsApp provider delivery, contact-controlled consent invitations and production emergency-response certification remain separate work. Physical-device and live Firebase/Supabase delivery tests are required before release.

## Foreground location sharing

- Choose **Share current location** from the Android app menu to request coarse/fine location permission and share one current fix.
- Android may provide approximate location. Zenca records the accuracy radius and capture time with the fix.
- Choose **Clear shared location** to remove the stored coordinates and accuracy metadata.
- The app does not request background location permission, run a location foreground service, or poll location in the background.
- A one-shot fix can be used locally by the SOS workflow without native push. Persisting it for nearby-alert matching requires an active native push registration.

## Trusted-contact manual message composition

- Contact-specific SMS and WhatsApp buttons appear after an SOS only when the server confirms valid, current consent for that exact channel and E.164 phone number.
- SMS opens the native message composer through the allowlisted `sms:` / `smsto:` URI handler. WhatsApp opens a contact-specific `wa.me` compose link.
- The user reviews and sends each message manually. No SMS permission, direct send, provider API or delivery receipt is used.
- Contacts without eligible consent remain disabled. The contact-controlled invitation flow is not implemented yet.
