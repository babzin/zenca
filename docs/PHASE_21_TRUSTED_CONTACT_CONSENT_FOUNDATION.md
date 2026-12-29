# Zenca Phase 21 — Trusted-Contact Channel Consent Foundation

**Status:** Consent ledger, backend delivery guard and UI status display are implemented in source. No SMS or WhatsApp provider is configured or enabled in this phase.

## Goal

Prepare the trusted-contact model for future emergency SMS and WhatsApp delivery without treating a saved phone number, primary-contact flag or account-owner action as the contact's consent.

## Implemented

- Added a private per-contact, per-channel consent ledger for SMS and WhatsApp.
- Consent states are explicit: not requested, pending, consented, declined and withdrawn.
- The ledger records the phone-number snapshot, consent timestamp, source, consent-text version and a one-way evidence hash for final decisions.
- Direct client insert, update and delete permissions are revoked. Authenticated owners can read only their own contacts' consent status; only trusted backend code can write the ledger.
- Added a service-role-only eligibility function. It returns true only when consent is explicitly recorded, evidenced, unrevoked and still matches the contact's current E.164 phone number.
- Changing a contact's phone number invalidates the previous channel consent automatically at eligibility-check time.
- Updated the Trusted Contacts screen to display SMS and WhatsApp consent states separately and to explain that adding a number does not grant permission to message it.
- Added E.164 presentation validation. The UI does not silently guess a country code or rewrite a saved number.
- Added automated frontend tests and pgTAP coverage for RLS, privilege boundaries, consent evidence, per-channel isolation, phone changes and withdrawal.
- Updated the root README to describe the current Android and trusted-contact delivery limitations accurately.

## Consent and delivery rules

- A contact is not opted in merely because the account owner adds their phone number or selects them as primary.
- Consent is per channel. SMS consent does not imply WhatsApp consent, and vice versa.
- A consent record is not considered valid if its phone-number snapshot differs from the current contact number.
- Withdrawn, declined, pending, missing or invalid evidence always results in delivery ineligibility.
- The frontend cannot set a contact's consent status. A future contact-controlled confirmation flow must verify the invitation token, record the exact consent wording/version and write evidence through a trusted Edge Function.
- The eligibility guard is server-only and is not exposed to browser clients. Phase 23 strengthens it to require current provider-confirmed channel ownership verification in addition to consent.

## Explicit non-goals

- No SMS provider adapter or WhatsApp Business Platform adapter is enabled.
- No SMS or WhatsApp messages are sent by this phase.
- No test message is sent to real contacts.
- No provider credentials, business account, paid service or external delivery dependency is assumed.
- The consent ledger does not itself verify ownership of a phone number. Phase 22 adds contact-controlled consent links, while Phase 23 adds a separate provider-verification gate. Neither link possession nor consent alone verifies the phone/SIM/WhatsApp account or enables dispatch.
- FCM push delivery remains a separate existing channel and is not represented as SMS or WhatsApp consent.

## Validation

- Frontend CI runs E.164 and consent-status presentation tests.
- Database CI applies the new migration and runs pgTAP tests for table privileges, RLS isolation, service-only eligibility checks, per-channel status, evidence requirements, phone-change invalidation and withdrawal.
- Existing frontend build/audit, Edge Function type checks, release preflight, native Android unit tests and debug APK assembly remain in the CI gate.
- Passing CI does not establish a live SMS/WhatsApp provider connection, phone ownership verification or production contact consent.

## Exit criteria

- All CI jobs pass.
- A later contact-controlled invitation flow must create consent only after the contact's explicit action, preserve auditable evidence and provide a revocation path.
- Provider dispatch must call the service-only eligibility guard immediately before enqueue/send and must distinguish queued, provider-accepted and delivered states.
