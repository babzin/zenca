# Zenca

**A proximity-aware alert and emergency communication platform concept.**

Zenca explores how device registration, location-aware queries and push notifications can work together to deliver relevant alerts to registered devices.

## Core workflow

1. A client registers a device identifier, push token and location.
2. Device registration data is stored for later targeting.
3. An alert is created by an authorised workflow.
4. A geospatial database query identifies registered devices within the configured radius.
5. The notification service sends push notifications through Firebase Cloud Messaging.

## Architecture

```text
Client application
   │
   ├── Device identifier
   ├── FCM registration token
   └── Location
          │
          ▼
   Supabase backend
          │
          ├── Device registration
          ├── Geospatial lookup
          └── Alert processing
                    │
                    ▼
          Firebase Cloud Messaging
                    │
                    ▼
            Registered devices
```

## Technology areas

- Progressive web application architecture
- Supabase Edge Functions and database RPC
- Geospatial device lookup
- Firebase Cloud Messaging
- Device registration and location data

## Engineering focus

Zenca is an exploration of the relationship between location data, device identity and notification delivery. Important engineering considerations include location freshness, permission boundaries, notification reliability, rate limiting, data minimisation and protecting device tokens.

## Configuration and security

- Keep service credentials outside source control.
- Treat device tokens and location data as sensitive operational data.
- Validate and authorise alert creation on the server.
- Apply appropriate access controls to device registration and alert workflows.
- Review retention and deletion policies for location information.

## Project status

This repository represents an evolving project. Code-level integrations do not by themselves establish production deployment, delivery guarantees, public-sector adoption or measured performance. The effective notification radius should be confirmed from the active configuration before quoting it.

## Author

**Babs Ahmed** · [GitHub](https://github.com/babzin) · [LinkedIn](https://www.linkedin.com/in/babs-ahmed-581b5a270) · [X](https://x.com/Saintbabz)

## Native Android (experimental)

The repository includes an experimental Android shell under `mobile/android`. It packages the existing React/Vite client into a native WebView using AndroidX WebViewAssetLoader. The current implementation includes authenticated device registration, opt-in native FCM, one-shot foreground location sharing and an opt-in foreground Volume Down shortcut that opens a confirmation before creating an SOS alert. It is not a complete emergency client: background behaviour, reliable lock-screen triggers, SMS/WhatsApp delivery and trusted-contact delivery remain unimplemented or unverified.

The separate **Volume-key test** screen remains local-only and does not send SOS alerts or contact anyone. The shortcut itself is foreground-only and sends nothing without explicit confirmation. Do not treat this prototype as a dependable emergency service.

See:
- [Phase 13 mobile and SOS architecture](docs/PHASE_13_NATIVE_MOBILE_SOS_ARCHITECTURE.md)
- [Phase 14 Android key feasibility](docs/PHASE_14_ANDROID_SOS_FEASIBILITY.md)
- [Phase 15 native Android shell](docs/PHASE_15_NATIVE_ANDROID_SHELL.md)
- [Android build instructions](mobile/android/README.md)
- [Phase 16 Android device registration and CORS](docs/PHASE_16_ANDROID_DEVICE_REGISTRATION.md)
- [Phase 17 native FCM delivery](docs/PHASE_17_NATIVE_FCM_DELIVERY.md)
- [Phase 18 native foreground location](docs/PHASE_18_NATIVE_FOREGROUND_LOCATION.md)
- [Phase 19 native SOS confirmation](docs/PHASE_19_NATIVE_SOS_CONFIRMATION.md)
