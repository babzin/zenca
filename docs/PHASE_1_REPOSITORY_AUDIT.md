# Zenca Phase 1 — Repository Audit and Baseline

**Audit date:** 2026-12-23  
**Scope:** `babzin/zenca`, `babzin/zenca-tracker`, `babzin/zenca-website`, `babzin/zenca-admin`  
**Audit type:** source, repository structure, GitHub history and available CI evidence.  
**Status:** Phase 1 audit deliverable. No application code or production configuration was changed in this phase.

## 1. Executive assessment

Zenca is a multi-repository emergency-alert and guardian-coordination product, but its repositories do not yet form a complete, verifiably integrated production system.

The core repository contains a React/Vite PWA, Supabase client integration and four Supabase Edge Functions. The checked-in database schema is empty, there are no checked-in migrations or backend test suites, and several frontend-called Edge Function routes/RPCs have no corresponding implementation in the repository. The tracker is a separate static HTML page whose Supabase URL and anon key are still placeholders. The public website describes privacy and product behaviour that is not consistent with the actual client/backend code. The admin application is a collection of static HTML pages that use direct Supabase client queries; current source does not demonstrate server-enforced admin-role authorization.

**Production-readiness conclusion:** not production-ready. The main blockers are backend/data foundation, authorization and identity binding, alert/notification integrity, guardian review access, and cross-repository integration. A successful frontend build is useful but does not establish that the product workflows or backend are operational.

## 2. Repository and architecture inventory

| Repository | Default branch | Observed contents | Audit conclusion |
|---|---|---|---|
| `babzin/zenca` | `master` | React 19 + Vite PWA under `frontend/zenca-web`; Supabase client services/hooks; four Edge Functions; CI; security review document | Main product implementation; backend schema and several API contracts are missing |
| `babzin/zenca-tracker` | `main` | One standalone `track.html` file | Separate tracking page; configuration is placeholder and deployment/integration is not established |
| `babzin/zenca-website` | `main` | Static `index.html`, favicon/logo and minimal README | Marketing site exists, but several product/privacy claims are unsupported or conflict with implementation |
| `babzin/zenca-admin` | `main` | Static HTML admin pages and `config.js` | Admin UI exists, but server-enforced staff roles and safe review workflows are not demonstrated |

### Current logical architecture (intended)

```text
Public website
    └── product information and install/onboarding entry point

Citizen / guardian PWA (core repository)
    ├── guest-first Supabase Auth session
    ├── citizen dashboard, alerts, location and trusted contacts
    ├── guardian application, availability and alert response
    └── admin/agency screens also present in the PWA

Supabase
    ├── Auth
    ├── database tables and geospatial RPCs (referenced by code; schema absent)
    └── Edge Functions (4 checked in; additional routes called but absent)

Firebase Cloud Messaging
    └── push delivery (implementation present in Edge Functions; live delivery unverified)

Standalone tracker
    └── reads alert and guardian assignment/location data from Supabase

Standalone admin site
    └── reads and writes guardian applications, guardian profiles and analytics
```

The diagram represents the intended/code-referenced design, not a verified live deployment. No live Supabase or Firebase project was accessed in this audit.

## 3. Core application inventory

### Frontend

- React 19, Vite 8, React Router 7, Supabase JS, Leaflet/React-Leaflet and Recharts.
- Main application entry and routes are under `frontend/zenca-web/src`.
- Main areas include citizen dashboard, alert detail, guardian dashboard/application, trusted contacts, admin dashboard/analytics, subscription screen, login/signup and settings.
- Service modules cover alerts, guardians, trusted contacts, chat, payments, admin analytics/export, device identity and Supabase.
- The frontend package defines `dev`, `build` and `preview`; it does not define lint, type-check or test scripts.
- Root `frontend/package.json` contains dependency declarations but no scripts; the actual buildable app is nested in `frontend/zenca-web`.

### Backend

Checked-in Edge Functions:
- `register-device`
- `broadcast-alert`
- `send-private`
- `log-error`

The checked-in `backend/supabase/schema.sql` is zero bytes. No migration directory, Supabase project configuration, seed data or automated backend test suite appears in the recursive repository tree.

Frontend code references tables including `alerts`, `device_tokens`, `trusted_contacts`, `guardians`, `guardian_applications`, `guardian_alerts`, `agencies`, `chat_messages` and `error_logs`. It also references RPCs `nearby_alerts` and `devices_within_radius`. The exact schema, constraints, indexes, RLS policies, grants and RPC definitions cannot be verified from this repository.

Frontend-called Edge Function routes not present in the checked-in function tree:
- `find-guardians`
- `notify-guardians`
- `validate-invite`
- `mark-invite-used`
- `accept-guardian`
- `update-guardian-status`
- `initialize-payment`
- `check-subscription`
- `chat-messages`

These routes may exist in an external Supabase project, but that cannot be inferred or treated as verified from repository source.

## 4. Other repository findings

### Tracker

- `track.html` is a standalone page that extracts an alert ID from the URL, queries alert and guardian assignment data, and displays a map/status.
- The file still contains `YOUR_PROJECT_REF` and `YOUR_ANON_KEY` placeholders. It cannot connect to the intended Supabase project as committed.
- It queries alerts, guardian alerts and guardian location/profile data directly from the browser. This makes restrictive, tested RLS and a deliberate location-disclosure policy essential.
- No automated build/test workflow or deployment configuration is present in the repository tree.

### Public website

- The site is a single large static HTML page. No build/test workflow is present.
- The page advertises a 5 km instant broadcast, photo evidence and one-hour deletion, live threat map, retraction behaviour, and other features. These claims need to be checked against implemented, tested backend behaviour before launch.
- Privacy copy says location is never stored and trusted contacts remain only on-device. The core app code writes location to backend alert/device flows and has a trusted-contact service that reads/writes a Supabase table. The public claims therefore do not currently match the source-level implementation.
- The page describes the product as requiring no account and using only a random device ID. The current core frontend initializes an anonymous Supabase Auth session; this is a guest-first experience, but it is not the same technical model as having no server-side identity.
- The page contains placeholder contact details and a download CTA with a placeholder destination. Testimonials and adoption claims require substantiation before public use.

### Admin application

- The admin repository consists of static HTML pages and a shared Supabase browser client configuration; there is no build/test pipeline.
- Pages check whether a Supabase session exists, but the inspected client code does not establish a staff-role/permission check before granting access to admin screens or data. Authentication alone is not proof of administrator authorization.
- A public-facing signup page is linked from login. A safe staff invitation/provisioning policy and server-side role assignment are not demonstrated.
- Guardian application detail code reads NIN/BVN and writes review decisions directly from the browser. It uses the literal string `admin` for `reviewed_by` rather than deriving an authenticated staff identity from a trusted server context.
- The application approval flow performs a separate browser-side insert into `guardians` after changing application status. This is not an atomic, server-authoritative review transaction.
- Several pages interpolate database values into `innerHTML`. Treat this as a potential stored/reflected DOM-XSS risk until values are safely rendered/escaped and tested.
- The admin client configuration contains a Supabase anon/public client key. A public anon key is not itself a service-role secret; security must come from correct RLS and server-side authorization. No service-role key was observed in the inspected client config.

## 5. Prioritised issue register

Priority meanings: **P0** = must be resolved before any public production launch; **P1** = major functional/security blocker for the MVP; **P2** = important reliability, quality or launch-readiness work.

| ID | Priority | Area | Finding / risk | Required outcome |
|---|---|---|---|---|
| ZEN-001 | P0 | Database | Core schema is empty; tables, constraints, indexes, RLS and RPCs are not defined in source | Versioned migrations, explicit grants/RLS and tested RPC contracts |
| ZEN-002 | P0 | Authorization | Device registration uses service-role access and trusts caller-supplied device identity; ownership is not bound to authenticated user | Authenticate requests, bind records to `auth.uid()`, validate ownership and payloads |
| ZEN-003 | P0 | Alerts | Broadcast function accepts caller-provided alert details and does not establish canonical record authorization before targeting | Load canonical alert server-side, authorize state transition and derive recipients/content from trusted records |
| ZEN-004 | P0 | Notifications | Private send endpoint accepts raw FCM destination token and arbitrary content | Resolve recipient tokens server-side after relationship/permission checks; rate-limit and audit |
| ZEN-005 | P0 | Admin access | Admin screens demonstrate session checks but not staff-role authorization; public signup is linked | Restrict provisioning, define staff roles and enforce authorization in database/functions |
| ZEN-006 | P0 | Privacy/location | Tracker and client query location/guardian data; no checked-in RLS or disclosure policy exists | Minimize location exposure, enforce least privilege, define freshness/retention and test cross-user denial |
| ZEN-007 | P0 | Sensitive data | Guardian application includes NIN/BVN; access, purpose, retention and deletion controls are unverified | Reassess necessity; minimize collection and isolate any required identity data behind strict staff-only access |
| ZEN-008 | P1 | API completeness | Frontend calls nine Edge Function routes not present in the checked-in function tree | Implement and contract-test required routes, or remove unsupported UI/workflows |
| ZEN-009 | P1 | Geospatial | Frontend and broadcast function depend on `nearby_alerts` and `devices_within_radius`; definitions are absent | Define PostGIS schema, units, coordinate validation, indexes and boundary tests |
| ZEN-010 | P1 | Tracker | Supabase URL/key are placeholders | Integrate with the canonical environment/configuration and test access policies |
| ZEN-011 | P1 | Admin review | Approval is split across direct client writes and uses a hardcoded reviewer label | Server-side atomic review operation with authenticated reviewer identity and audit trail |
| ZEN-012 | P1 | Admin UI | Database values are interpolated into `innerHTML` | Safe DOM rendering, output encoding and XSS regression tests |
| ZEN-013 | P1 | Website accuracy | Marketing privacy and feature claims conflict with current source behaviour or lack implementation evidence | Reconcile copy with implemented, verified behaviour; remove unsupported claims and placeholders |
| ZEN-014 | P1 | Identity/recovery | Guest-first anonymous identity can be lost with browser storage/device replacement; recovery/transfer is undefined | Secure recovery/transfer design that cannot be used to take over another device/account |
| ZEN-015 | P1 | Abuse prevention | Anonymous alert, registration, guardian and notification flows have no verified rate-limit/CAPTCHA controls | Abuse model, per-principal/IP/device limits, idempotency and operational throttles |
| ZEN-016 | P1 | Error handling | Error logger accepts stack/metadata through privileged backend access and can forward to a webhook | Authenticate trusted sources, cap payload sizes, redact secrets/PII and constrain forwarding |
| ZEN-017 | P1 | Delivery reliability | FCM implementation exists, but retry, deduplication, invalid-token cleanup and delivery state are not established end-to-end | Durable delivery lifecycle, retries/backoff, idempotency and dead-token handling |
| ZEN-018 | P1 | CI/testing | Only core frontend build is in CI; no lint, unit, integration, E2E, RLS, Edge Function or other-repository checks | Add test suites and CI gates across all maintained repositories |
| ZEN-019 | P2 | Maintainability | Core frontend is nested under `frontend/zenca-web`; root package manifest is not a runnable app | Document and standardize repository commands/workspace boundaries |
| ZEN-020 | P2 | Deployment | No checked-in deployment manifests, environment templates or verified release process across all four repos | Document environments, hosting, secrets, migrations, rollback and release ownership |
| ZEN-021 | P2 | Product trust | Public site contains placeholder contact/download destinations and unverified testimonials/adoption statements | Replace with verified information or remove before public launch |
| ZEN-022 | P2 | Accessibility/quality | Static admin and website pages have no automated accessibility/responsive regression checks | Add accessibility, keyboard, mobile and browser regression coverage |

## 6. Existing changes and repository history

The core repository has three merged pull requests:
- PR #1 — device identity and alert status handling.
- PR #2 — frontend build configuration.
- PR #3 — CI hardening, security review and guest-first authentication foundation.

The latest observed core CI run on `master` completed successfully. Its job installed dependencies with `npm ci` and ran `npm run build`. This is evidence of a successful frontend production build at that commit only; it does not validate backend functions, schema, RLS, external services, tracker, website or admin.

The current CI workflow is read-only (`contents: read`) and does not mutate/push lockfiles. This is a positive improvement. No GitHub Actions runs were found for the tracker, website or admin repositories.

The repositories' observed default branches were `master` for core and `main` for the other three. The core branch metadata reports `master` as unprotected. The branch-protection API could not be inspected with the available GitHub integration permissions, so branch rules are not certified.

## 7. Baseline validation matrix

| Check | Result | Evidence / limitation |
|---|---|---|
| Core frontend dependency install | Pass in GitHub Actions | Latest observed `Zenca CI` run |
| Core frontend production build | Pass in GitHub Actions | `npm run build` completed successfully |
| Core lint/type-check/unit tests | Not configured/verified | No corresponding package scripts or test tree found |
| Database schema/migration application | Blocked / not present | Schema file is empty; no migrations found |
| RLS and cross-user authorization tests | Not run | No policies/migrations or disposable Supabase credentials available |
| Edge Function tests | Not configured/verified | No test suite found |
| Supabase live integration | Not verified | No live project access used |
| Firebase/FCM delivery | Not verified | No live credentials/device delivery test used |
| Tracker build/integration | Fails readiness inspection | Placeholder Supabase project settings; no test workflow |
| Website build/link/claim validation | Not configured/verified | Static HTML only; no test workflow |
| Admin build/authz/review validation | Not configured/verified | Static HTML only; no test workflow; role enforcement not demonstrated |
| Cross-repository end-to-end journey | Not run | No shared test environment or complete backend contracts |

## 8. Phase 2 implementation order

Phase 2 should begin with a deliberate domain model and migration plan, not a guessed schema generated mechanically from frontend queries.

Recommended order:
1. Establish a canonical data dictionary and relationship diagram for citizens, device installations, device tokens, alerts, trusted contacts, guardian applications, verified guardians, guardian assignments, agencies/staff, chat, notification attempts and audit events.
2. Define ownership and actor classes: anonymous citizen, verified guardian, agency staff, platform administrator and service worker.
3. Define which fields are personal/sensitive, who can read/write each field, and retention/deletion rules.
4. Build versioned migrations, constraints, indexes and geospatial types/functions.
5. Implement RLS and explicit grants with deny-by-default policies.
6. Add SQL tests for anonymous/authenticated/staff/service contexts, cross-user reads/writes, escalation attempts and location visibility.
7. Only then update application services to the authoritative contracts.

## 9. Audit limitations and sign-off criteria

This phase is a repository/source audit, not a penetration test, legal privacy assessment, live infrastructure audit or production certification. It does not prove that the external Supabase project is absent or that its live schema differs from source; it establishes only that the required schema/policies/functions are not represented in the checked-in repositories inspected here. No production data, secrets endpoints or live services were accessed.

**Phase 1 exit assessment:** the four-repository inventory, intended architecture, verified source-level blockers, prioritised issue register and available CI baseline are now documented. Phase 1 is complete when this report is reviewed as the working baseline. Phase 2 can proceed against these findings without assuming that a successful frontend build means the product is operational.
