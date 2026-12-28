# Zenca Phase 12 — Staging Acceptance Evidence and Go/No-Go

**Status:** Repository tooling and evidence protocol proposed in this phase. Live staging execution is still an operator task and is not claimed as complete.

## Purpose

Phase 11 defines deployment steps and functional acceptance checks. Phase 12 makes the results auditable: tests must be tied to an exact release candidate, each acceptance item must carry a result and evidence reference, and launch blockers must be explicit. This phase does not deploy or contact live Supabase/Firebase services.

## Evidence packet

For each staging rehearsal, create a copy of `docs/staging/acceptance-evidence.template.json` and record:

- release candidate commit SHAs for core, web, admin, tracker and Android where applicable;
- staging project identifiers only (never secrets, service-role keys, FCM tokens, personal data or precise user coordinates);
- UTC run timestamp and tester/role;
- every acceptance check as `pass`, `fail`, or `blocked`, with a short evidence reference and sanitized note;
- incident/defect references, remediation owner and retest status;
- final decision: `no-go`, `closed-staging`, or `public-launch`.

Evidence should be screenshots with sensitive fields redacted, sanitized logs, CI run URLs, migration summaries, and test IDs. Do not include raw request/response payloads containing PII or credentials.

## Decision rules

- **No-go:** any critical identity isolation, authorization, alert integrity, privacy, consent, token handling, retention or notification-worker authentication check fails or is blocked.
- **Closed staging only:** all critical checks pass; non-critical issues are recorded with owners and do not expose data or compromise emergency workflow integrity.
- **Public launch:** closed-staging checks pass, all required checks are complete, the legal/privacy and operational prerequisites from Phase 11 are signed off, provider configuration and abuse controls are verified, and support/security ownership is documented.

A blank, missing, malformed or incomplete evidence packet is not a pass. CI/source checks are not substitutes for live staging evidence.

## Validation

Run:

```sh
node scripts/zenca-staging-evidence-check.mjs docs/staging/acceptance-evidence.template.json
node --test scripts/zenca-staging-evidence-check.test.mjs
```

The checker validates structure, required release identifiers, check statuses and decision consistency. It does not validate whether referenced evidence is genuine or prove that a live system behaved correctly. A template intentionally fails the completion gate until an operator fills it.

## Safety and operational limits

Use synthetic accounts/devices and a dedicated disposable staging environment. Never test with real emergencies or public users. Do not store secrets in the evidence packet. A passing packet is a documented rehearsal result, not legal certification, penetration testing, production deployment or a guarantee of emergency response.
