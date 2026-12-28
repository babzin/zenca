# Zenca Phase 16 — Android Device Registration and CORS

**Status:** Native Android platform identification and authenticated device registration are implemented in source. Native FCM delivery and live hosted configuration remain separate prerequisites.

## Goal

Make the bundled Android app identify itself as Android to the existing authenticated device-registration workflow, without attempting unsupported browser push APIs.

## Implemented

- The native WebView appends a versioned first-party user-agent marker: `ZencaAndroid/0.2`.
- The frontend detects that marker and reports the platform as `android`; ordinary Android Chrome remains `web`.
- Auth initialization and retry register the authenticated installation with the existing `register-device` Edge Function using platform `android`.
- Android WebView deliberately skips Firebase Web Messaging's browser service-worker/token flow.
- The Settings page explains that native push and native location permissions are not yet available in this build.
- Added Node tests for native marker detection and Android-browser distinction.
- Added a shared exact-origin CORS helper supporting the existing `APP_ORIGIN` plus a comma-separated `APP_ORIGINS` allowlist.
- Updated all user-facing Edge Functions to use the request origin only when it exactly matches the configured allowlist. Function-specific admin/tracker origins remain supported.
- Added Deno tests proving exact-origin allowlisting, multi-origin support, rejection of wildcard/malformed origins and no-origin behaviour.

## Required hosted configuration

The source change does not modify Supabase project secrets. Before the Android shell can call user-facing Edge Functions from its local HTTPS origin, configure the Supabase Edge Function secret:

```text
APP_ORIGIN=https://<existing-web-app-origin>
APP_ORIGINS=https://appassets.androidplatform.net
```

Keep `APP_ORIGIN` set to the existing deployed web origin. Add the Android WebView origin to `APP_ORIGINS`; do not replace the web origin, use a wildcard, or include paths in either value. The same exact-origin helper is used by device registration, auth/account workflows, alerts, guardian workflows, chat, tracking, location and error intake. The internal HMAC-authenticated notification worker intentionally remains without browser CORS access.

The hosted secret must be set by an authorized Supabase project operator. It is not committed to this repository and was not changed by this phase.

## Security boundaries

- CORS is not authentication. Edge Functions still verify the Supabase JWT and enforce ownership/role checks.
- The Android platform marker is metadata, not a security credential; the server must never trust it to establish identity or privileges.
- The device UUID remains generated and stored by the existing per-user frontend device service.
- No Firebase service-account key or native FCM token is added to the web bundle.
- Web push is disabled in the native wrapper until native FCM integration exists.

## Validation and limits

- CI must pass frontend production build and dependency audit, Node platform tests, Supabase migration/security tests, Edge Function type checks/privacy/CORS tests, release preflight and Android build.
- This phase does not prove live Supabase CORS secrets are configured, successful native login on a physical device, FCM delivery, background location or emergency notification behaviour.
- Native FCM registration and message presentation remain the next implementation phase.
