# Zenca Phase 6 — Push and Private Notification Delivery

**Status:** CI-verified on `feat/phase-6-notification-delivery`; [all GitHub Actions jobs passed](https://github.com/babzin/zenca/actions/runs/51395339281). [PR #13](https://github.com/babzin/zenca/pull/13) is ready for merge.  
**Scope:** FCM web token registration, secure token lifecycle, nearby/guardian/private notification enqueueing, durable delivery attempts, retry handling, background/foreground web push and chat notifications.

## 1. Durable outbox

`notification_deliveries` is now a private outbox rather than a thin send log. Each delivery stores:
- A recipient user and device-token record (never the raw token in client-readable data).
- An event type, bounded title/body and small string payload.
- A unique idempotency key.
- Queue status, attempt count, next attempt time, lease/worker identity and expiry.
- Provider message ID, sent time and bounded error code/message.

The queue supports `queued`, `sending`, `accepted`, `failed`, `cancelled` and `dead` states. Claiming uses row locks with `SKIP LOCKED`; workers cannot claim the same delivery concurrently. Stale worker leases are recovered. A delivery gets at most five attempts, with bounded backoff, and expires after 24 hours. A repeated enqueue uses the idempotency key and does not create another delivery.

## 2. FCM worker

`process-notification-queue` accepts only a timestamped HMAC-signed internal request. JWT verification is disabled for this one worker endpoint, but each request must carry a valid signature over its timestamp and exact body; signatures older than 60 seconds are rejected. The HMAC secret is held in Edge Function secrets and Supabase Vault, not in request headers. The worker itself uses the server-side service-role key for database access. It:
1. Validates the FCM project and service-account configuration before claiming jobs.
2. Claims a bounded batch and rechecks that each device token is still active immediately before sending.
3. Sends data-only FCM HTTP v1 messages through a shared OAuth/WebCrypto helper.
4. Marks provider-accepted deliveries with the provider message ID.
5. Retries transient provider/network failures with backoff.
6. Retires tokens only for explicit unregistered-token responses; payload/configuration errors do not deactivate a user's token.
7. Never logs registration tokens or service-account material.

The worker processes at most 100 jobs per invocation and uses bounded concurrency. The alert and chat workflows also attempt an immediate worker invocation after enqueueing. A scheduled worker is still required to process retries when no new app event occurs.

## 3. Token ownership and lifecycle

- The browser never writes to `device_tokens` directly.
- `register-device` verifies the JWT, derives the account from it, verifies active device ownership and calls the service-only `register_device_token` RPC.
- A token cannot be claimed by a second active installation. It can move only after the previous installation has been explicitly revoked.
- `unregister-device` supports disabling push while keeping the device active, or revoking the installation on logout.
- Logout revokes the current installation before signing out. The new guest session can safely re-register the browser's existing token after the old installation is revoked.
- Invalid/unregistered FCM tokens are deactivated and their stored location is cleared.
- Location refresh is accepted only for the current authenticated owner and an active registered push token. Nearby broadcasts use locations refreshed within ten minutes.

## 4. Recipient selection and event types

Alert recipients are resolved server-side from canonical database records:
- Nearby broadcast notices: active devices with a fresh location within five kilometres, excluding the alert owner.
- Guardian assignment notices: active device tokens belonging to guardians assigned to that alert.
- Alert update/cancel/resolve notices: the devices previously queued for the original alert event.
- Guardian status notices: the alert owner and other active assigned guardians, excluding the actor.
- Private chat notices: the alert owner, assigned guardians and assigned agency staff, excluding the sender.

The client never supplies an FCM token or chooses an arbitrary push destination. Private push bodies are generic and do not include chat-message contents.

## 5. Private chat and legacy endpoint hardening

The new `chat-messages` Edge Function:
- Reads history through the caller's authenticated Supabase session and existing RLS.
- Creates messages through a service-only RPC that verifies alert participation.
- Derives `sender_type` from the verified user and database relationships.
- Applies a 20-message-per-minute per-user/per-alert rate limit.
- Enqueues private notifications for other participants.

The frontend chat service now uses this authenticated endpoint. The old `send-private` endpoint no longer accepts raw FCM tokens or arbitrary recipient/title/body data; it accepts only a message ID authored by the authenticated caller and queues notifications for that existing message. `broadcast-alert` now queues canonical alert events and is restricted to active platform administrators.

## 6. Browser push experience

- A versioned Firebase Web Messaging SDK is loaded from Google's official CDN only when push is enabled or an existing opt-in is refreshed.
- Push is opt-in from Settings; no permission prompt appears on initial app load.
- The service worker is now served from Vite's `public` directory and handles data-only background push events and same-origin notification clicks.
- Foreground messages are saved to the encrypted local notification history and surfaced as in-app toasts.
- Location access is optional. If granted, the app refreshes the device location while open; without it, direct guardian/private notifications still work, but nearby broadcast targeting is unavailable.
- Disabling push first deactivates the server token, then attempts to delete the Firebase token locally.

## 7. Tests and validation

The branch adds `notification_pipeline.test.sql` with 42 pgTAP assertions covering:
- Private token/outbox permissions and service-role-only function grants.
- Token registration, location refresh, device ownership and safe token transfer after revocation.
- Nearby recipient selection and guardian assignment notifications.
- Idempotent enqueue, worker claiming, delivery acceptance, retry scheduling and invalid-token retirement.
- Server-derived chat sender types, participant checks and private notification payload minimization.
- Push disable/re-enable behaviour.

CI also type-checks the new worker, FCM helper, device token endpoints, chat endpoint and updated alert/guardian workflows, runs five HMAC authentication unit tests, and builds the frontend. The full database suite passed all 191 assertions across five pgTAP files, including the 42 new notification assertions. No live FCM service account, Firebase web app configuration, production Supabase project or production secrets were available for a live delivery test.

## 8. Required deployment configuration

### Supabase Edge Function secrets

Set these secrets in the Supabase project:
- `FCM_PROJECT_ID`
- `FCM_SERVICE_ACCOUNT_JSON` (service-account JSON with Firebase Cloud Messaging send permission)
- `NOTIFICATION_WORKER_SECRET` (at least 32 random characters; shared with the Vault-backed Cron script)

Do not put service-account JSON or private keys in frontend environment variables or Git.

### Frontend build environment

Copy `frontend/zenca-web/.env.example` to the hosting provider's environment settings and provide the Firebase Web App values:
- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN`
- `VITE_FIREBASE_PROJECT_ID`
- `VITE_FIREBASE_STORAGE_BUCKET`
- `VITE_FIREBASE_MESSAGING_SENDER_ID`
- `VITE_FIREBASE_APP_ID`
- `VITE_FIREBASE_VAPID_KEY`

These identify the public Firebase web app; they are not a substitute for the server-side service account. Enable Firebase Cloud Messaging, configure the Web Push certificate/VAPID key and authorize the deployed site domain.

### Scheduled retry worker

After enabling Supabase `pg_cron`, `pg_net` and Vault, run `backend/supabase/setup/notification_worker_cron.sql` once in the Supabase SQL Editor. It stores the worker URL, HMAC secret and anon/publishable key in Vault, then schedules the worker every minute. The scheduled request contains only a timestamped signature, not the HMAC secret or service-role key. Replace the placeholders in the SQL Editor only; never commit real values.

The alert/chat workflows also use the same HMAC helper for immediate worker invocation. Until the Firebase secrets, NOTIFICATION_WORKER_SECRET, Vault values and scheduled worker are configured in the target Supabase/hosting environments, the code can queue notifications but real delivery and automatic retry operation are not verified.

## 9. Known limitations

- No live FCM delivery was performed; CI validates database behaviour, frontend build and Edge Function types, not Google's production service.
- The one-time Firebase/Supabase secret setup and Vault-backed Cron schedule require the target project owner to supply/configure credentials.
- Background push notifications are displayed by the service worker; foreground notifications are stored in the app's encrypted local history. A cross-device server-side notification inbox is not part of this phase.
- Browser push depends on HTTPS, a supported browser and the user's explicit permission. Location is optional and must not be described as guaranteed when the browser is closed or location permission is unavailable.
