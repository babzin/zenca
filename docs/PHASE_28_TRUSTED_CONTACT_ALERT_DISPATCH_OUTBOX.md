# Zenca Phase 28 — Trusted-contact emergency dispatch outbox

**Status:** Durable server-only dispatch queue and eligibility checks implemented in source and CI. This phase does not send SMS/WhatsApp messages and does not claim delivery.

## Goal

Create the secure boundary between an accepted SOS alert and a future SMS/WhatsApp provider worker. The device push pipeline remains separate.

## Implemented

- Adds a private, service-role-only outbox with one row per alert, trusted contact and channel.
- Enqueue selects only the alert owner's contacts whose exact channel has current, evidenced consent and unexpired provider-confirmed verification.
- Stores the phone-number snapshot used at enqueue, but never stores message content, precise coordinates, OTPs, provider credentials or raw provider message identifiers.
- Worker claim rechecks the alert is still open, the contact still exists, the phone number is unchanged, consent remains active and verification remains current.
- Claims use row locks and worker ownership to prevent concurrent workers from claiming the same pending row.
- Provider completion stores only a SHA-256 digest of the provider message identifier and marks the row **accepted**, not delivered.
- Retry/failure updates use bounded attempts, exponential backoff and machine-readable error codes only.
- Closing/cancelling/resolving an alert cancels pending or in-flight outbox rows.
- Outbox tables and all mutation RPCs are unavailable to browser roles.

## Delivery lifecycle

`pending → sending → accepted` is the only path implemented here. A later provider worker must record delivery receipts separately before using the `delivered` state. Failed/cancelled states are terminal unless a new alert creates a new outbox record.

## Validation

Database pgTAP tests cover privilege boundaries, no enqueue for unconsented/unverified contacts, per-channel eligibility, claim ownership, acceptance semantics and alert-close cancellation.

## Not yet live

- No Twilio Messages API SMS/WhatsApp dispatch worker is included in this phase.
- No provider credentials, account, sender, template, paid messaging request or real contact was used.
- The outbox remains pending until a separately reviewed provider worker is deployed and configured.
- CI validates the local schema and code only; it does not prove a contact receives a message.

Do not represent Zenca as an emergency-response guarantee or as a replacement for local emergency services. Physical Android, live provider and staging acceptance remain required.
