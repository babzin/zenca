# Zenca Phase 9 — Secure Administrator Console and Monitoring

**Status:** Implemented across the core backend and standalone admin repository; merged 2026-12-23.  
**Core backend PR:** [#16](https://github.com/babzin/zenca/pull/16)  
**Admin UI PR:** [zenca-admin #2](https://github.com/babzin/zenca-admin/pull/2)  
**Core post-merge CI:** [run 51399281401](https://github.com/babzin/zenca/actions/runs/51399281401) passed.  
**Admin static CI:** [run 51399076631](https://github.com/babzin/zenca-admin/actions/runs/51399076631) passed before merge; post-merge static CI [run 51399359421](https://github.com/babzin/zenca-admin/actions/runs/51399359421) passed.

## Backend operations

The core `guardian-admin` Edge Function independently verifies the bearer JWT, permanent account and verified email, then checks an active `platform_admin` staff record before using the service-role client. Added bounded actions for:
- Dashboard summary metrics.
- Alert and device installation monitoring.
- Notification delivery status and retry monitoring.
- Restricted audit event and operational error summaries.
- Bounded aggregate analytics for alert categories/status and guardian assignment state/acceptance time.

The server responses intentionally omit raw FCM tokens, precise device location, notification payloads, full stack traces and arbitrary audit/error metadata. Lists are capped; analytics samples are capped at 1,000 rows per source.

## Admin console

The separate `babzin/zenca-admin` repo now uses a responsive consolidated console with:
- Overview.
- Guardian application review and notes.
- Guardian profile list and revocation.
- Email-bound one-time guardian invitation issuance/revocation and eligibility verification record.
- Alert monitoring.
- Device installation monitoring.
- Push delivery pipeline monitoring.
- Audit and operational error views.
- Bounded analytics.

All privileged data and mutations call the authenticated `guardian-admin` Edge Function. The previous standalone pages no longer query private tables directly; legacy URLs route to the protected console. Public administrator self-signup remains disabled. Browser configuration contains only the public Supabase anon key, never a service-role key.

## Validation

- Core CI passed Deno type-checking, frontend production build, full local Supabase migration application and database security/pgTAP suites on the merged Phase 9 backend commit.
- Admin CI passed syntax checks, role guard verification, expected server-action coverage, no-direct-private-query/no-unsafe-DOM checks, no service-role secret in browser config, and no public admin registration.
- The admin UI uses DOM text rendering for database values rather than `innerHTML`.

## Limits and deployment prerequisites

No production Supabase project, live admin account, deployed origin, or real guardian review/revocation operation was used for browser end-to-end verification. The admin function must be deployed from the core repo, Supabase Auth and CORS `APP_ORIGIN` must be configured, and staff roles must be provisioned by a trusted operator. The static admin CI is not a live API security certification.

**Phase 9 exit assessment:** the UI and server-side operations are now integrated in source, privileged data access is routed through verified admin authorization, monitoring views are available, and all configured CI checks pass. Live staging verification remains in later reliability and launch phases.
