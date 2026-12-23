# Zenca Phase 7 — Secure Tracker Application

**Status:** Source implementation and CI validation complete; live staging verification remains an external deployment prerequisite.

**Core implementation:** [PR #15](https://github.com/babzin/zenca/pull/15) merged.  
**Tracker implementation:** [PR #7](https://github.com/babzin/zenca-tracker/pull/7) merged.  
**Core CI:** [PR validation run](https://github.com/babzin/zenca/actions/runs/51398125463).  
**Tracker CI:** [Static/security validation run](https://github.com/babzin/zenca-tracker/actions/runs/51399216040).  
**Related repository:** `babzin/zenca-tracker`  
**Scope:** Standalone tracker authorization, data minimization, CORS, live status refresh and secure integration with the core alert backend.

## 1. Tracker architecture

The standalone tracker is a static PWA. It does not query alert, guardian, assignment, device-token or location tables directly from the browser. It signs in through Supabase Auth and calls only the `track-alert` Edge Function with an alert ID.

The Edge Function derives the viewer from the verified bearer session and authorizes one of:
- The alert owner.
- A guardian assigned to that alert.
- Agency staff assigned to that alert.
- An active platform administrator.

An alert ID is a lookup reference, not an access credential. The tracker does not provide anonymous/public access to private tracking data.

## 2. Privacy and location controls

- The alert response is minimized to status, category, alert location, timestamps and authorized responder information.
- Evidence URLs and unused alert description fields are not returned by the tracker endpoint.
- A guardian sees only their own assignment. The alert owner and authorized staff can see the assignments associated with their alert/agency permissions.
- A responder's location is returned only for an active assignment and only when the server timestamp is no more than five minutes old and is not in the future.
- The response includes the actual location-update timestamp; the browser does not invent a location freshness time.
- The tracker never requests the viewer's geolocation.
- All responses use `Cache-Control: no-store`.
- The Edge Function supports exact-origin allowlisting through `APP_ORIGIN` and comma-separated `TRACKER_ALLOWED_ORIGINS`.
- The static tracker uses a restrictive CSP, noindex metadata and safe DOM text rendering; the service worker revalidates `config.js` and serves an offline shell without caching private API data.
- Polling is non-overlapping, pauses while hidden, backs off on transient failures, discards responses for a previous authenticated user, and handles sign-out failures visibly.

## 3. Client reliability and usability

The tracker PWA now includes:
- Responsive, keyboard-accessible sign-in and tracking layouts.
- A valid alert-ID input for installed-app launches that do not contain a tracking URL.
- Manual refresh and non-overlapping automatic polling.
- Polling pause when the page is hidden.
- Exponential retry backoff on transient/network errors.
- Visible offline/degraded connection state.
- Automatic polling stop on unauthorized or not-found responses.
- Safe DOM text rendering; no database values are inserted through `innerHTML`.
- A service worker that caches only the static app shell. Supabase/auth/function responses are never cached.
- A restrictive CSP and browser security headers in the tracker repository.

## 4. Deployment requirements

### Core Supabase project

- Deploy `track-alert` from the core repository.
- Keep JWT verification enabled for this function.
- Set `APP_ORIGIN` to the main application origin.
- Set `TRACKER_ALLOWED_ORIGINS` to the tracker site's exact HTTPS origin (comma-separated if needed).
- Ensure the Edge Function's standard Supabase URL, anon key and service-role key are configured by the Supabase project.

### Static tracker site

- Set `supabaseUrl`, `supabaseAnonKey` and optional `appUrl` in the public `config.js`.
- The anon key is public; never place a service-role key in this repository.
- Deploy the tracker over HTTPS.
- Apply the `_headers` policy or equivalent security headers in the selected static host.
- Configure Supabase Auth so the intended guardians and staff can sign in.

## 5. Validation and limitations

The tracker repository's CI checks:
- JavaScript syntax for the tracker client and service worker.
- Use of the authorized `track-alert` Edge Function.
- Absence of direct private-table queries and unsafe `innerHTML` rendering.
- Absence of service-role credentials in browser configuration.
- PWA metadata, service-worker cache boundaries and restrictive security headers.

Core CI type-checks the updated `track-alert` Edge Function. Live authorization/CORS behaviour still needs a non-production Supabase project with the deployed tracker origin and real test accounts; no production credentials or live user location data were used in this phase.

Guest-only sessions are origin-bound and cannot be transferred automatically to this separate static site. Users must open the alert in the original app/browser or sign in with an account authorized for that alert. A future public share link would require a separate, expiring, revocable token design; the alert ID must never be treated as sufficient authorization.

The tracker origin must be added to `TRACKER_ALLOWED_ORIGINS` in the core Supabase project, and the tracker deployment must supply its public Supabase URL/anon key in `config.js`. These are deployment settings, not source-code secrets.
