# Zenca Phase 13 — Native Mobile App and Emergency SOS Architecture

**Status:** Architecture audit and implementation specification. This phase does not claim a native app, volume-key trigger, SMS delivery or WhatsApp delivery has been implemented.

## 1. Repository audit

The current repository contains a React 19 + Vite browser application under `frontend/zenca-web`. It uses browser APIs, a web manifest and a service worker. Its push implementation registers devices with `platform: 'web'`, uses Firebase Web Messaging, requests browser geolocation and periodically refreshes location while the page is active.

There is no Android Gradle project, Kotlin/Java application module, iOS/Xcode project, Capacitor configuration, React Native/Expo project or native hardware-button bridge in the current repository. Therefore the current PWA cannot promise to monitor physical volume keys while backgrounded or while the phone is locked.

The backend is more mature than the mobile client:
- Supabase Auth and device registration workflows exist.
- `alert-workflow` creates, cancels and resolves server-authoritative emergency alerts.
- Alert creation performs nearby guardian matching and enqueues notification work.
- Trusted contacts can be managed by the signed-in account; the current UI stores name, phone, relationship and primary-contact status.
- Guardian assignments and authorized alert tracking are implemented in the backend.
- Firebase Cloud Messaging is currently wired through the web client. Native FCM registration and platform-specific delivery still need implementation and live verification.

Relevant current implementation:
- `frontend/zenca-web/src/App.jsx`
- `frontend/zenca-web/src/pages/CitizenDashboard.jsx`
- `frontend/zenca-web/src/pages/TrustedContacts.jsx`
- `frontend/zenca-web/src/services/notifications.js`
- `frontend/zenca-web/src/hooks/useLocation.js`
- `backend/supabase/functions/alert-workflow/index.ts`
- `backend/supabase/functions/guardian-workflow/index.ts`

## 2. Recommended product architecture

Build Zenca as an Android-first native-capable mobile application while retaining the existing web app for browser access and administration.

Recommended first implementation path: evaluate a Capacitor Android host around the existing React application, with a narrowly scoped native Kotlin plugin for platform capabilities. This reuses the existing UI and Supabase client while allowing native permissions, FCM registration, location services and a device-specific hardware-key experiment. Do not move privileged backend logic or service-role credentials into the app.

Before committing to the full mobile architecture, build a small Android feasibility spike for volume-key detection. If Capacitor cannot meet the tested requirements, use a dedicated Kotlin Android client for the safety-critical shell rather than adding fragile browser workarounds.

Keep the backend authoritative:
1. The native client authenticates with Supabase Auth.
2. It registers a distinct native installation and FCM token with an explicit platform value such as `android`.
3. The native location layer obtains a fresh location only under clear user permission and policy-compliant foreground/background execution.
4. The client submits SOS through the existing authenticated `alert-workflow` operation with a unique idempotency request ID and the installation UUID.
5. The backend validates identity, installation ownership, coordinates and rate limits; creates or reuses the alert; matches guardians; and queues configured notifications.
6. The app displays the backend's actual result. Alert creation, provider acceptance and recipient delivery must be represented as different states.

Do not duplicate emergency-alert authorization, guardian matching or notification secrets in the mobile client.

## 3. Four-press SOS trigger

### Desired interaction

A user can opt in to a configurable four-press volume-button shortcut. The initial product target is four deliberate presses within a short configurable window, followed by an unmistakable local countdown/cancel opportunity where the operating system permits it. A confirmed trigger creates one SOS request with a unique idempotency key.

The shortcut must be off until explicitly enabled and explained during setup. Users must be able to disable it, test it without contacting anyone, and choose whether both volume keys or one specified key are used if the Android implementation supports that choice.

### Platform reality and release gate

Android does not provide ordinary apps with a universal, guaranteed API to capture volume-key presses in every state. Media-session/audio handling, foreground execution, lock-screen behaviour, OEM customizations and Android versions can affect detection. A normal PWA cannot solve this limitation. Do not claim the trigger works when the app is force-stopped, the device is rebooting, permissions are revoked, or the OS/OEM blocks the mechanism.

A native Android proof of concept must test:
- App visible and in foreground.
- App backgrounded with screen on.
- Screen locked/off.
- Battery saver and common OEM battery restrictions.
- App process killed by the OS versus explicitly force-stopped.
- Incoming calls, media playback and accessibility/audio interactions.
- At least two Android versions and multiple device manufacturers.

Record detection rate, missed triggers, false activations and effect on normal volume behaviour. Do not ship the shortcut as a dependable emergency feature unless it passes a documented device/OS support matrix. Provide an obvious in-app SOS control and a lock-screen-accessible alternative where platform APIs permit.

iOS must be treated separately. Do not promise equivalent physical volume-button detection on iPhone; use a supported in-app or system-supported emergency shortcut instead.

## 4. Trusted-contact alert channels

The current trusted-contact record contains a phone number but no explicit per-channel consent or delivery preference. Extend the model and UI before enabling automated outbound messages:
- E.164-normalized phone number and verified ownership where feasible.
- Explicit opt-in for emergency SMS and WhatsApp messages.
- Per-channel preference and consent timestamp/source.
- Contact can revoke consent or be deleted.
- Avoid sending test messages to real contacts without explicit test consent.

### SMS

For dependable server-initiated SMS, integrate a configured SMS provider behind a server-side adapter. Keep provider credentials in Supabase secrets, never in the app or public Vite environment. Store provider message IDs and delivery callbacks/status separately from alert creation.

If no provider is configured, the Android app may offer a user-mediated SMS compose fallback. Opening a compose screen is not proof that a message was sent.

Do not assume unrestricted direct SMS permission is suitable for Play distribution. Review current Google Play SMS/Call Log policy and Android permission requirements before selecting a direct-device SMS implementation.

### WhatsApp

For automated server-initiated WhatsApp delivery, use the official WhatsApp Business Platform/Cloud API with the required business setup, approved message templates where applicable, recipient opt-in and any required billing. Keep credentials server-side.

A `wa.me` link or Android share intent may open a prefilled message for the user to send; it does not send automatically and must never be shown as a completed delivery.

### Message contents

A consented emergency message should contain:
- A clear Zenca SOS notice.
- The alert time.
- A map link based on the captured coordinates.
- A readable address only when a reverse-geocoding result is available and sufficiently reliable.
- A note that location accuracy may vary and that the recipient should contact the sender or local emergency services as appropriate.

Prefer sending coordinates/map link immediately rather than delaying an alert while reverse geocoding. Never fabricate a street address.

## 5. Location and privacy requirements

- Ask for foreground location first; request background location only if a clearly explained feature genuinely requires it and the platform policy permits it.
- Show a persistent, understandable indication when background location is active.
- Include the GPS accuracy radius and capture timestamp in the SOS record/message where possible.
- Do not silently track trusted contacts.
- Minimize retention of precise location and restrict access to the alert owner and authorized participants.
- A stale or unavailable GPS fix must be disclosed. Do not represent a stale last-known point as the user's current location.
- If GPS is unavailable, allow the user to send an SOS with an explicit location-unavailable state and offer a manual location entry path rather than silently blocking all emergency communication.

## 6. Native mobile work breakdown

1. **Phase 13A — Mobile shell and build pipeline:** choose Capacitor or Kotlin after the feasibility spike; add Android project, signing/build documentation, app identifiers, environment separation and CI build checks. Keep signing keys out of Git.
2. **Phase 13B — Native identity and push:** native installation UUID, FCM token registration/refresh/revocation, platform metadata, permission UX and authenticated backend calls.
3. **Phase 13C — Native location:** permission-aware foreground location and a separately reviewed background-location design; accurate freshness/accuracy metadata.
4. **Phase 13D — SOS workflow:** connect the native SOS screen to `alert-workflow`, idempotency, cancellation, status display, offline/error handling and safe test mode.
5. **Phase 13E — Four-press Android feasibility and integration:** build and measure the native trigger proof of concept; integrate only if the support matrix is acceptable; retain fallback controls.
6. **Phase 13F — SMS and WhatsApp delivery:** contact consent/preferences, provider adapters, secrets, retry/deduplication, delivery receipts and user-mediated fallbacks.
7. **Phase 13G — Device and staging acceptance:** test on physical Android devices, staging Supabase, FCM and provider test credentials. Do not use real emergency contacts for tests.

## 7. Acceptance criteria

- Existing web application continues to build and function.
- Android app installs and authenticates independently of the browser PWA.
- Native device registration is distinguishable from web registration and can be revoked.
- SOS requests use the existing server-authoritative workflow and are idempotent.
- Location permission denial, stale GPS, network loss and provider failure have explicit user-visible states.
- Volume-key behaviour is documented per tested device/OS state; unsupported states are not advertised.
- SMS/WhatsApp consent is recorded; credentials remain server-side; delivery is not claimed without provider evidence.
- Test mode cannot contact real trusted contacts.
- Automated tests cover trigger state logic, duplicate requests, cancellation, consent enforcement, provider errors and location freshness.
- Live staging acceptance is completed before any production emergency-readiness claim.

## 8. Explicit non-goals and safety constraints

This architecture does not promise guaranteed emergency response, guaranteed hardware-key detection, silent WhatsApp delivery from a personal account, or successful SMS delivery without a configured provider. Zenca must never present itself as a replacement for local emergency services. The app must clearly state when an alert was created, queued, accepted by a provider or confirmed delivered; these are not interchangeable.
