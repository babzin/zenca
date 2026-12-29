# Zenca Phase 26 — Safety bulletin analytics

**Status:** Implemented in repository source and CI. Metrics are aggregate-only and available only to active platform administrators.

## Goal

Give platform administrators a bounded operational view of the source-backed safety bulletin workflow without exposing citizen location histories, recipient identities or bulletin content through analytics.

## Included

- A database-owned, security-definer analytics function that independently checks the authenticated user against the active platform-admin role.
- Rolling 30-day totals and counts by bulletin status, category and severity.
- A complete 30-day daily creation series, including zero-activity days.
- Notification delivery outcomes for safety-bulletin events over the same period.
- A small analytics panel on the Safety Alerts page, visible only after the server confirms publisher eligibility.
- Explicit refresh and safe empty/error states.

## Privacy and security

- Anonymous users cannot execute the function.
- Authenticated non-admin users receive a permission error even if they call the RPC directly.
- The response contains only counts and date buckets. It excludes precise coordinates, device identifiers, recipient user IDs, source URLs, source names, titles and summaries.
- The UI is not treated as an authorization boundary; database authorization is authoritative.
- No individual recipient, route, movement or response-time tracking is added.

## Validation

CI applies the migration and runs pgTAP assertions for function grants, non-admin denial, admin aggregate access, category totals, fixed 30-day series and omission of location/recipient fields. Frontend production build remains part of the repository CI workflow.

## Not included

- Public-facing incident analytics or maps.
- AI classification, automated source ingestion or automatic publication.
- Delivery guarantees or claims that a queued push was received or read.
- Historical retention beyond the 30-day reporting window.
