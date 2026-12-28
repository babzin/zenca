# Zenca Phase 17 — Native Firebase Cloud Messaging

**Status:** Native FCM opt-in, token handoff, authenticated token registration and Android data-message display are implemented in source. Live Firebase/Supabase configuration and physical-device delivery are not verified.

## Implemented

- Added Firebase Messaging SDK and a conditional Google Services Gradle plugin.
- The Android app does not auto-initialize FCM. The user must choose **Enable native notifications** from the Android app menu.
- On Android 13+, the app requests the runtime notification permission before requesting a token.
- The native FCM token is stored in private app preferences and passed one-way into the trusted local WebView page. No JavaScript-to-native interface is exposed.
- The existing authenticated frontend registers the token through `register-device` with `platform: android`.
- Token refresh is delivered to the active WebView and re-registered; stored tokens are injected again after app reload.
- **Disable native notifications** deletes the FCM token, disables auto-init and asks the authenticated frontend to call `unregister-device` with `disable_push`. Failed server revocation is retained as a retry flag in local storage.
- Added a native `FirebaseMessagingService` to receive data-only messages, check notification permission, and display a private Android notification.
- Notification taps open only a validated in-app relative route. External URLs, protocol-relative paths, traversal and encoded separators are rejected.
- Added unit tests for notification route validation.

## Firebase configuration required

1. Create/register the Android app in the same Firebase project used by Zenca's existing FCM backend.
2. The Android package name must be exactly `com.zenca.mobile`.
3. Download that Android app's `google-services.json` and place it at:

   `mobile/android/app/google-services.json`

4. Do not commit this file. It is ignored by the repository. The app still compiles in CI without it, but Firebase cannot initialize and native push remains unavailable.
5. Configure the Supabase Edge Function secrets:
   - `FCM_PROJECT_ID`: the same Firebase project ID.
   - `FCM_SERVICE_ACCOUNT_JSON`: the matching Firebase service-account JSON with FCM send permission.
   - Preserve the current `APP_ORIGIN` and set `APP_ORIGINS=https://appassets.androidplatform.net` as described in Phase 16.

The backend service-account JSON is a secret and must never be placed in the Android app or web bundle. The Android `google-services.json` identifies the public Firebase client app; it is not a substitute for the backend service account.

## User controls and lifecycle

- Native FCM auto-init is disabled by default in the Android manifest.
- The user explicitly enables notifications from the app menu and grants Android notification permission where required.
- The app menu exposes a disable action after a token is stored.
- If Android notifications are later disabled in system settings, the app revokes the token the next time it resumes.
- The frontend continues to use the authenticated Supabase session and existing per-user device UUID. A native FCM token alone does not establish identity or authorization.

## Validation and limits

- CI must pass the frontend build/audit and platform tests, database migration/security tests, Edge Function type checks and CORS tests, release preflight, Android unit tests and debug APK assembly.
- CI intentionally has no Firebase project credentials or `google-services.json`; it proves compilation and unit logic, not live token issuance.
- No real Android device, Firebase project, hosted Supabase secret or live push delivery was available for this phase.
- This phase does not implement native location permissions/background location, reliable background volume-key SOS, SMS/WhatsApp delivery, or production emergency-response certification.
- Do not rely on the prototype as an emergency service until the live configuration and device acceptance checklist pass.
