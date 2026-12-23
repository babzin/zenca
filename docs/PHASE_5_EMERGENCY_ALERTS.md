# Zenca Phase 5 — Emergency Alert System

**Status:** CI-verified on `feat/phase-5-emergency-alert-system-v2`; [all GitHub Actions jobs passed](https://github.com/babzin/zenca/actions/runs/51390598105). [PR #12](https://github.com/babzin/zenca/pull/12) is ready for merge.  
**Scope:** Server-authoritative emergency alert creation, duplicate/abuse controls, lifecycle transitions, geospatial guardian matching, opt-in guardian location freshness, and secure alert broadcast authorization.

## 1. Alert creation and identity

The citizen client no longer inserts alert rows directly. It sends an `alert-workflow` request containing:
- The current installation UUID.
- A cryptographically generated per-request UUID for idempotency.
- Incident category and optional description.
- GPS latitude/longitude.
- A validated severity (defaults to `high`).

The Edge Function verifies the Supabase bearer token and derives the user ID from the verified session. The service-only `create_emergency_alert` database function verifies that the installation belongs to that account and is not revoked before inserting an alert.

Browser clients no longer have INSERT privileges on `alerts`, nor can they directly change the `deleted` flag. Owner text edits remain limited to open alerts. Alert state is changed only through the server-authoritative workflow.

## 2. Duplicate and abuse controls

- Same request ID for the same account returns the original alert (idempotent retry).
- Same account/device/category and incident location within 100 metres and 90 seconds returns the existing open alert rather than creating a duplicate.
- Creation is serialized per account to make duplicate detection and throttling race-safe.
- A maximum of five new alerts per account in a rolling ten-minute window is enforced by the database.
- Coordinates, category, severity, description length, device ownership and request identifiers are validated server-side.

The rate limit is a baseline abuse control. Phase 10 will add broader controls such as network/device abuse signals, operational monitoring and review procedures. Emergency users who hit the limit are explicitly told to contact local emergency services directly.

## 3. Alert lifecycle

Alerts start in `pending`. The owner can cancel or resolve an open alert. Platform administrators and staff from an agency assigned to that alert can also close it.

- `cancel` transitions an open alert to `cancelled`.
- `resolve` transitions an open alert to `resolved`.
- Repeating a terminal transition is idempotent.
- Related pending guardian assignments are cancelled when an alert closes.
- Accepted/en-route/arrived guardian assignments are completed on resolution or cancelled on cancellation.
- Active agency assignments are resolved or cancelled with the alert.
- Every creation, matching operation and lifecycle transition writes an audit event.

The alert detail screen now exposes owner-only Resolve and Cancel controls. Chat is hidden once an alert reaches a terminal state.

## 4. Geospatial guardian matching

The service-only `assign_nearby_guardians` function:
- Uses the canonical alert location stored in the database, never coordinates supplied by a matching request.
- Searches within a 5 km radius and selects at most 10 candidates, ordered by distance.
- Requires a verified, non-revoked, available guardian with a location updated within the last five minutes.
- Excludes the alert owner.
- Caps a guardian at three concurrent pending/active assignments.
- Uses row locks with `SKIP LOCKED` to reduce over-assignment during concurrent matching requests.
- Uses the unique alert/guardian constraint to prevent duplicate assignments.

The function returns assignment counts only; it does not expose guardian contact details or exact locations to the alert creator.

## 5. Guardian location privacy and availability

A guardian must explicitly switch availability on and grant GPS permission. Going available requires a current GPS fix. While available, the dashboard refreshes the location while the page is active.

Location updates are accepted only for the authenticated, verified and currently available guardian. When a guardian goes offline, the database clears the last-known location and its freshness timestamp. Matching ignores stale locations. The tracker exposes responder location only to authorized alert participants while an assignment is accepted, en route or arrived, and only when that location was refreshed within the last five minutes.

The guardian dashboard explains this location use before the availability controls.

## 6. Broadcast authorization

The legacy `broadcast-alert` endpoint no longer trusts a caller-supplied alert object, category, location, device UUID or message. It accepts an alert ID and event type, verifies the caller, loads the canonical alert, authorizes an active platform administrator, derives coordinates/content from the stored row, and resolves recipients server-side.

The endpoint is currently restricted to active platform administrators, performs direct FCM sends, and is not yet connected to the alert creation flow. Durable notification queues, deduplication, retries, dead-token cleanup and delivery reporting belong to Phase 6. A successful alert creation or guardian assignment must not be presented as proof that a push notification was delivered.

## 7. Client changes

- Citizen alert creation now uses `alert-workflow`; it no longer writes directly to the alerts table or calls missing `find-guardians` / `notify-guardians` endpoints.
- The dashboard distinguishes a created alert, an existing duplicate and guardian-matching failure. It does not claim push delivery.
- Unsupported photo/audio upload controls were removed rather than implying evidence uploads work when no storage integration exists.
- Alert details show severity and allow the owner to cancel or resolve an open alert.
- Guardian availability now requires a fresh GPS point, and location is refreshed only while the guardian is opted in.

## 8. Validation and limitations

The branch adds:
- `20261223030000_emergency_alert_workflows.sql`
- `emergency_alerts.test.sql` with 43 pgTAP assertions; the full database suite passed all 149 assertions across four test files.
- `alert-workflow` and `update-guardian-location` Edge Functions.
- Hardened `broadcast-alert` and `update-guardian-availability` functions.
- Frontend alert/guardian workflow updates and CI type-check coverage.

CI verified the complete ordered migration chain, all 149 database assertions, the frontend production build and Deno type-checks in run 51390598105. No live Supabase project, FCM service account, production secret or external delivery provider has been accessed or changed. Push delivery remains a Phase 6 integration, and photo/audio evidence storage remains unimplemented.
