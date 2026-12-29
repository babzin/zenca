# Zenca Phase 22 — Contact-Controlled SMS and WhatsApp Consent

**Status:** Invitation creation, contact decision page, token verification and consent withdrawal are implemented in source. No messaging provider is enabled. Phone-number ownership is not independently verified by this phase.

## Goal

Allow a trusted contact, not the account owner, to decide whether they agree to receive future emergency-only notifications through SMS or WhatsApp. Keep the choice per-channel, auditable and revocable.

## Implemented

- Added a private invitation table with a random 256-bit bearer token represented in the database only by its SHA-256 hash.
- An authenticated contact owner can create a channel-specific invite only for a contact they own and only when the saved phone number is valid E.164.
- Creating a new pending invite revokes older pending links for the same contact/channel. Active consent cannot be overwritten by creating another invite.
- The invitation link is built against the configured public website origin. Android WebView asset origins are rejected as public link hosts; native builds need VITE_PUBLIC_APP_URL set to the public Zenca HTTPS origin.
- The token is placed in the URL fragment, not the query string. The public page removes the fragment from the address bar immediately after reading it.
- Added a public contact page with separate accept and decline actions. It shows the channel, masked phone number and clear emergency-only consent wording.
- The public Edge Function is token-authenticated, not JWT-authenticated. It validates the 256-bit token, uses exact configured CORS origins, limits request size, never logs request bodies or tokens, and delegates all decisions to service-role-only database functions.
- The contact can withdraw accepted consent later using the original invitation link, even after the initial seven-day decision window expires.
- Accept, decline and withdrawal decisions are idempotent and are recorded with a versioned evidence hash. The consent ledger continues to require active, evidenced, current-version consent and an unchanged E.164 phone snapshot.
- The owner can create a link and copy it for private manual sharing. Zenca does not send the link or any SMS/WhatsApp message automatically.
- Added pgTAP coverage for invitation ownership, token hashing, RLS, expiry, acceptance, decline, withdrawal, idempotency, changed numbers and E.164 requirements, plus Deno and frontend helper tests.

## Consent and privacy boundaries

- The link is a bearer credential. Anyone who obtains or is forwarded the link can accept, decline or withdraw that channel's consent. Owners should share it privately.
- The link proves possession of the invitation, not independent ownership of the phone number. This phase does not send an OTP or verify the SIM/WhatsApp account. Do not describe the phone number as independently verified.
- The public preview exposes only the channel and final four digits of the saved number.
- The raw token is returned once to the owner, is not stored in the database, is not placed in a URL query string and is not logged by the Edge Function.
- The public consent page skips anonymous account creation, device registration, push setup and location synchronization; a contact can record a choice without creating a Zenca account.
- The initial accept/decline window is seven days. Once consent is accepted, the original link remains usable for withdrawal even after that window.
- Consent is separate for SMS and WhatsApp. One channel's decision never grants permission for the other.
- A phone-number change invalidates the outstanding invitation and any prior consent snapshot.
- Accepting records a future preference only. It does not activate a provider or send a test message. Dispatch also requires current, provider-confirmed channel ownership verification under Phase 23.

## Configuration required for deployment

- Set VITE_PUBLIC_APP_URL to the public HTTPS website origin for native Android builds. Browser builds may use their own origin when this variable is omitted.
- Configure Supabase APP_ORIGIN (or APP_ORIGINS) to include the public website origin so the consent Edge Function CORS policy accepts the page.
- Deploy the trusted-contact-consent Edge Function. Its JWT verification is disabled intentionally because contact access is granted by the high-entropy bearer token in the POST body.
- Keep SUPABASE_SERVICE_ROLE_KEY available only to the Edge Function runtime. Never expose it in frontend variables or native app assets.

## Explicit non-goals

- No SMS provider, WhatsApp Business Platform provider, OTP provider or external delivery account is connected.
- No automated invite delivery, SMS, WhatsApp, push or emergency-service message is sent by this phase.
- No phone ownership verification is claimed by Phase 22. Phase 23 adds a fail-closed verification ledger and eligibility gate, but no provider-backed OTP challenge is active; provider integration must confirm channel ownership before any real delivery.
- No marketing messages are covered by this consent.
- FCM push remains separate from SMS and WhatsApp consent.

## Validation

- The invitation pgTAP suite contains 35 assertions and exercises privilege boundaries, owner/contact separation, hash-only token storage, independent channel decisions, expiry, idempotency, withdrawal, replacement-link revocation, phone-number invalidation and E.164 enforcement.
- Frontend CI covers E.164 validation, consent-state display and safe invite URL construction.
- Deno CI checks the public Edge Function and tests token/evidence hashing.
- Database CI applies the invitation migration and runs pgTAP tests for owner authorization, token hash storage, invitation expiry, acceptance, decline, withdrawal, idempotency and number-change invalidation.
- Existing frontend build/audit, database security tests, Edge Function checks, release preflight, Android unit tests and debug APK assembly remain in the CI gate.
- Passing CI does not establish provider connectivity, phone ownership verification or real-world message delivery.

## Exit criteria

- All CI jobs pass.
- Before enabling an SMS or WhatsApp provider, add phone ownership verification, opt-out handling required by the provider/country, provider-specific consent wording, rate limits, delivery receipts, retry controls and an auditable provider dispatch path that checks the service-only eligibility guard immediately before send.
