# Zenca Phase 23 — Contact Channel Ownership Verification Gate

**Status:** The private verification ledger, service-role recording RPC, owner-safe status RPC, UI status display and delivery eligibility gate are implemented. No OTP is generated or sent and no provider has been configured.

## Goal

Separate a trusted contact's permission to receive a channel's future emergency messages from evidence that the saved phone number actually controls that channel. Phase 22's invitation link proves possession of a bearer URL only; it is not phone/SIM/WhatsApp account verification.

## Implemented

- Added a private per-contact, per-channel verification evidence table for SMS and WhatsApp.
- Store only a phone-number snapshot, channel-specific verification method, one-way provider evidence hash, verified timestamp and expiry. No OTP or raw provider message reference is stored.
- Verification is channel-specific: SMS verification does not verify WhatsApp, and vice versa.
- Added a service-role-only recording RPC. It rejects invalid channel/method combinations, malformed evidence hashes and phone snapshots that no longer match the contact's saved E.164 number.
- Added an authenticated owner status RPC that returns only status, method and timestamps for the owner's contact. It does not reveal evidence hashes or another user's verification records.
- Strengthened the service-only delivery eligibility guard: current explicit consent is necessary but no longer sufficient; the same channel must also have unexpired provider-confirmed verification matching the current phone snapshot.
- Changed phone numbers immediately make existing verification ineligible without deleting audit evidence.
- Trusted Contacts now displays consent and channel ownership verification separately, including the distinction between “consented, verification pending” and “consented, phone verified.”
- Added pgTAP coverage for RLS/privileges, service-only writes, safe owner status, consent without verification, channel mismatch, bad evidence, stale number snapshots and immediate ineligibility after number changes.
- Added frontend tests for default, pending, expired, changed-number and verified status presentation.

## Critical security boundary

The database RPC is a trusted recording mechanism, not an OTP verifier. Its caller must only record a successful verification after a real configured SMS or WhatsApp provider has confirmed the one-time challenge. A service-role credential can bypass ordinary client permissions, so it must remain server-side and be used only by the reviewed provider callback/verification workflow.

This phase deliberately does not:
- Generate or send OTP codes.
- Claim that a contact's number or account has been verified.
- Connect Twilio, WhatsApp Business Platform or another provider.
- Enable SMS/WhatsApp delivery or send test messages.
- Store raw OTP codes, bearer secrets or provider credentials.

Until a provider-backed challenge flow exists, the verification status stays **Not verified** and the server delivery guard returns false even if the contact accepted the Phase 22 consent link.

## Deployment and acceptance

- Apply migration `20261229000000_trusted_contact_channel_verification_gate.sql` before deploying the updated Trusted Contacts frontend.
- Run all database pgTAP tests, frontend build/audit and helper tests, Edge Function type checks, release preflight, Android unit tests and debug APK assembly.
- For the future provider phase, add short-lived hashed challenge storage, one-time code validation, strict attempt limits, resend throttling, anti-enumeration responses, provider delivery receipts, webhook authentication/replay protection, contact-controlled opt-out and provider/country policy review.
- Provider-backed verification must be tested in a dedicated staging environment before enabling any real dispatch.

## Exit criteria

- CI passes all required jobs.
- Consent without current channel ownership verification is ineligible for SMS/WhatsApp dispatch.
- No live provider, hosted Supabase project or real contact is touched by repository CI.
- Provider integration remains a separate later phase; this gate does not make Zenca a dependable emergency-response service.
