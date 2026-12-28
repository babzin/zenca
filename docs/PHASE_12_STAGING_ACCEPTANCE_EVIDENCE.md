# Zenca Phase 12 — Staging Acceptance Evidence and Go/No-Go

**Status:** Evidence protocol and repository validator are implemented. A real staging rehearsal remains an operator prerequisite and is not claimed as complete.

## Purpose

Phase 11 defines deployment steps and functional acceptance checks. Phase 12 makes the results auditable: every required check is tied to an exact release candidate, every pass carries a safe evidence reference, and launch blockers are explicit. This phase does not deploy or contact live Supabase/Firebase services.

## Evidence packet

For each staging rehearsal, copy `docs/staging/acceptance-evidence.template.json` and record:

- Full 40-character release commit SHAs for core, web, admin and tracker; add the Android SHA when that component is built separately.
- Non-secret staging Supabase and Firebase project identifiers.
- UTC ISO-8601 run timestamp and tester/role.
- Every required check as `pass`, `fail`, or `blocked`, with a safe evidence reference and sanitized note.
- Defect identifier, severity, remediation owner, status and retest reference when resolved.
- Final decision: `no-go`, `closed-staging`, or `public-launch`.

Evidence references may be HTTPS links or short references such as `CI#123`, `test:case-123` or `artifact:build-123`. Do not embed screenshots, raw logs, credentials, bearer tokens, personal data or precise coordinates in the packet. Keep evidence in the approved restricted staging evidence store and reference it.

## Decision rules

- **No-go:** any critical identity isolation, authorization, alert integrity, location permission/freshness, notification authentication/delivery, privacy/retention, contact consent/withdrawal or account deletion check fails or is blocked.
- **Closed staging only:** every critical check passes with evidence. Non-critical issues may remain only when documented with an owner and they do not expose data or compromise emergency workflow integrity.
- **Public launch:** every required check passes with evidence, all recorded defects are resolved or formally accepted, and operations, security and privacy/legal sign-offs are recorded. The Phase 11 legal/privacy, provider, abuse-control and support prerequisites still apply.

A blank, missing, malformed or incomplete evidence packet is not a pass. The validator enforces the required check inventory and critical classification, full release SHAs, staging identifiers, safe evidence references, and decision/sign-off consistency. A template intentionally fails until an operator completes it.

## Validation

Run from the repository root:

```sh
node scripts/zenca-staging-evidence-check.mjs docs/staging/acceptance-evidence.template.json
node --test scripts/zenca-staging-evidence-check.test.mjs
```

The template command is expected to return a non-zero exit because the template is deliberately incomplete. The test command must pass. The checker validates packet structure and decision consistency only; it cannot verify evidence authenticity or prove that a live system behaved correctly.

## Safety and operational limits

Use synthetic accounts/devices and a dedicated disposable staging environment. Never test with real emergencies or public users. Do not store secrets, raw FCM tokens, personal data or precise user coordinates in the evidence packet. A passing packet is a documented rehearsal result, not legal certification, penetration testing, production deployment or a guarantee of emergency response.
