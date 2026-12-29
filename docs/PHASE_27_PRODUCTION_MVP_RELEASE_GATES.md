# Zenca Phase 27 — Production MVP release gates

**Status:** Implemented in repository source and CI. No live staging rehearsal or production launch is claimed.

## Goal

Make the staging evidence validator reflect the actual minimum release proof required for a safety-critical MVP. Passing source-level CI must not be mistaken for proof that an Android SOS works on a physical device, that a person receives a push, that trusted-contact messaging is operational, or that the service can recover from an outage.

## Changes

The evidence packet now requires six additional critical checks:

- `android-physical-device-sos`: verify installation, permission handling, foreground location, confirmation-first SOS, cancellation/resolution and the documented limitations on physical Android devices.
- `push-delivery-on-device`: use controlled test accounts and devices to prove the FCM provider accepted a message and the intended test device received/displayed it. Keep provider acceptance distinct from device receipt.
- `trusted-contact-sms-whatsapp-dispatch`: verify the complete dispatch path using test numbers, current channel-specific consent, unexpired provider verification, revocation handling, provider delivery status and safe retry behaviour. This is a **release blocker** while dispatch is not implemented or provider configuration is absent.
- `safety-bulletin-lifecycle`: verify admin-only draft, publish, expiry and withdrawal in staging, including suppression/cancellation of queued notices after withdrawal.
- `backup-restore-and-rollback`: rehearse a database backup restore and application/Edge Function rollback using a disposable staging environment.
- `monitoring-and-incident-response`: verify actionable worker/database failure alerts, log redaction, an assigned operator and a documented response/escalation procedure.

All six checks are critical. The existing degraded-state check remains non-critical. The validator still requires complete release SHAs, staging project identifiers, evidence references and sign-offs for a public-launch decision.

The evidence reference validator also rejects HTTPS links containing credential-like query parameters, reducing the chance that access tokens or secrets are pasted into an evidence packet.

## Required operational proof

For provider and device checks, evidence must identify the test case, release candidate and result without embedding phone numbers, push tokens, precise locations, OTPs, bearer tokens, raw provider payloads or private keys. Store detailed evidence in an approved restricted location and reference it with a safe URL or short identifier.

A passing check must represent an observed staging result. A source-code test, mock provider response, CI build or provider API acceptance alone cannot be used as proof of end-device receipt or end-to-end emergency workflow success.

## Validation

CI runs:

```sh
node --test scripts/zenca-staging-evidence-check.test.mjs
```

The tests cover the expanded required-check inventory, critical classification, missing physical/provider/recovery evidence, public-launch decision rules and rejection of credential-bearing evidence URLs.

The template at `docs/staging/acceptance-evidence.template.json` intentionally remains incomplete and returns a no-go decision until an operator records real staging evidence.

## Explicit limitations and launch blockers

- Phase 27 originally introduced this gate before a delivery worker existed. Phase 29 now adds the Twilio SMS/WhatsApp worker and signed delivery-status callback in source, but live provider configuration, approved WhatsApp template, the Phase 30 scheduled retry script and aggregate health metrics are now in source, but the cron schedule must be installed in staging, operational alert routing must be tested, and end-to-end staging evidence remains outstanding. The gate remains a public-launch blocker until observed staging delivery and required sign-offs are recorded.
- Physical Android acceptance, real FCM device receipt, live Supabase/Firebase staging, backup restoration and operational monitoring have not been performed by CI.
- This phase does not provision provider accounts, incur messaging costs, access production credentials, deploy services or certify legal/privacy compliance.
- Do not use real emergencies or public users during acceptance. Use a disposable staging project, synthetic accounts and controlled test numbers/devices.

Zenca must not be represented as a dependable emergency-response service until all critical gates have real evidence, required sign-offs are complete and remaining defects are resolved or formally accepted.
