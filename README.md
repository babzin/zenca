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

The repository includes an experimental Android shell under `mobile/android`. It packages the React/Vite client into a native WebView using AndroidX WebViewAssetLoader. The current implementation includes authenticated device registration, opt-in native FCM, explicit foreground location sharing, a confirmation-first SOS action and an optional foreground-only Volume Down shortcut.

The shortcut is disabled by default, requires explicit opt-in and only opens the SOS confirmation while Zenca is visible. It is not a background, lock-screen or force-stopped trigger. The separate **Volume-key test** screen remains local-only and never sends an alert.

Trusted contacts can be managed in the app. Owners can create private, channel-specific consent links for contacts to accept, decline or later withdraw. The link proves possession, not independent phone ownership. Channel ownership verification is a separate provider-backed requirement. Phase 28 added a private outbox; Phase 29 adds a Twilio SMS/WhatsApp delivery worker and signed delivery-status callbacks. A contact is messaged only on channels with current explicit consent and provider-confirmed verification. SMS includes the alert category, time and a map link; WhatsApp uses an approved Content Template. Live provider configuration, WhatsApp template approval and physical-device/staging acceptance are still required. Phase 30 adds a one-minute scheduled worker setup script and private aggregate health metrics; the schedule must still be installed in each Supabase project. Phase 31 adds a platform-admin-only operations dashboard for aggregate queue health and worker-run telemetry; it does not prove live provider connectivity or handset delivery. Phase 32 adds offline, fail-closed staging configuration checks and a controlled acceptance runbook; hosted staging deployment and real provider delivery still require a dedicated Zenca staging project and authorized test configuration. Phase 33 adds a manual-only GitHub Actions staging deployment workflow with an exact project-name/ref/health guard; it will refuse to deploy to another application or a production-named project. The connected Supabase account did not expose a dedicated Zenca staging project during Phase 33, so no hosted changes or provider messages were made. Do not treat Zenca as a replacement for local emergency services or as a dependable emergency response service until all critical release gates have real staging evidence.

See:
- [Phase 13 mobile and SOS architecture](docs/PHASE_13_NATIVE_MOBILE_SOS_ARCHITECTURE.md)
- [Phase 14 Android key feasibility](docs/PHASE_14_ANDROID_SOS_FEASIBILITY.md)
- [Phase 15 native Android shell](docs/PHASE_15_NATIVE_ANDROID_SHELL.md)
- [Android build instructions](mobile/android/README.md)
- [Phase 16 Android device registration and CORS](docs/PHASE_16_ANDROID_DEVICE_REGISTRATION.md)
- [Phase 17 native FCM delivery](docs/PHASE_17_NATIVE_FCM_DELIVERY.md)
- [Phase 18 native foreground location](docs/PHASE_18_NATIVE_FOREGROUND_LOCATION.md)
- [Phase 19 native Android SOS workflow](docs/PHASE_19_NATIVE_ANDROID_SOS_WORKFLOW.md)
- [Phase 20 foreground SOS shortcut](docs/PHASE_20_FOREGROUND_SOS_SHORTCUT.md)
- [Phase 21 trusted-contact consent foundation](docs/PHASE_21_TRUSTED_CONTACT_CONSENT_FOUNDATION.md)
- [Phase 22 contact-controlled consent](docs/PHASE_22_CONTACT_CONTROLLED_CONSENT.md)
- [Phase 23 contact channel verification gate](docs/PHASE_23_CONTACT_CHANNEL_VERIFICATION_GATE.md)
- [Phase 24 provider-backed contact verification](docs/PHASE_24_PROVIDER_BACKED_CONTACT_VERIFICATION.md)
- [Phase 25 intelligent emergency alerts](docs/PHASE_25_INTELLIGENT_EMERGENCY_ALERTS.md)
- [Phase 26 safety bulletin analytics](docs/PHASE_26_SAFETY_BULLETIN_ANALYTICS.md)
- [Phase 27 production MVP release gates](docs/PHASE_27_PRODUCTION_MVP_RELEASE_GATES.md)
- [Phase 28 trusted-contact dispatch outbox](docs/PHASE_28_TRUSTED_CONTACT_ALERT_DISPATCH_OUTBOX.md)
- [Phase 29 trusted-contact SMS/WhatsApp delivery](docs/PHASE_29_TRUSTED_CONTACT_SMS_WHATSAPP_DELIVERY.md)
- [Phase 30 dispatch reliability and monitoring](docs/PHASE_30_TRUSTED_CONTACT_DISPATCH_RELIABILITY.md)
- [Phase 31 trusted-contact operations dashboard](docs/PHASE_31_TRUSTED_CONTACT_OPERATIONS_DASHBOARD.md)\n- [Phase 32 staging readiness and controlled delivery acceptance](docs/PHASE_32_STAGING_READINESS_AND_DELIVERY_ACCEPTANCE.md)
- [Phase 33 staging deployment automation and target isolation](docs/PHASE_33_STAGING_DEPLOYMENT_AND_TARGET_ISOLATION.md)
- [Phase 34 backup, restore, rollback and incident readiness](docs/PHASE_34_BACKUP_RESTORE_ROLLBACK_AND_INCIDENT_READINESS.md)
- [Phase 35 WhatsApp read-receipt callback compatibility](docs/PHASE_35_WHATSAPP_READ_RECEIPT_CALLBACK_COMPATIBILITY.md)
- [Phase 36 production-readiness audit](docs/PHASE_36_PRODUCTION_READINESS_AUDIT.md)
- [Phase 37 live Supabase security containment](docs/PHASE_37_LIVE_SUPABASE_SECURITY_CONTAINMENT.md)
- [Phase 38 live schema and backend compatibility audit](docs/PHASE_38_LIVE_SCHEMA_AND_BACKEND_COMPATIBILITY.md)
- [Phase 39 local synthetic legacy-schema rehearsal](docs/PHASE_39_LOCAL_LEGACY_SCHEMA_REHEARSAL.md)
- [Phase 40 migration reconciliation strategy](docs/PHASE_40_MIGRATION_RECONCILIATION_STRATEGY.md)
