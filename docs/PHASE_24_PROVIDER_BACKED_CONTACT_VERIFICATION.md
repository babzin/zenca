# Zenca Phase 24 — Provider-backed trusted-contact channel verification

**Status:** Implemented in source and CI. Provider-backed OTP requests and checks are wired to Twilio Verify. No Twilio account, production secret, live contact or live message was used by repository CI.

## Flow

- A contact opens the high-entropy invitation link from Phase 22. The token remains in the URL fragment and is removed from the address bar by the public page.
- The contact can accept/decline consent separately from channel verification. Pending or accepted, unexpired invitations tied to the current saved number can request verification.
- The public Edge Function validates the bearer token through a service-role-only target RPC. Only trusted server code receives the full E.164 phone number; the public UI receives a masked value.
- The function asks Twilio Verify to send a one-time code over the invitation's exact SMS or WhatsApp channel.
- The contact submits the code through the same invitation-token endpoint. Twilio Verify checks the code, expiry and its configured attempt limits.
- Only an approved provider response is converted to a SHA-256 evidence digest and recorded through Phase 23's service-role RPC.
- SMS and WhatsApp remain independently verified. Consent remains independent too. The existing server-side eligibility guard requires both current consent and current provider-backed verification before any later dispatch integration.

## Configuration

Set these secrets in the Supabase Edge Function environment, never in frontend variables or source control. Prefer scoped API key credentials over the account-wide auth token:

- `TWILIO_API_KEY_SID` — Twilio API key SID (`SK...`), provisioned with the least privileges available for Verify.
- `TWILIO_API_KEY_SECRET` — corresponding API key secret.
- `TWILIO_VERIFY_SERVICE_SID` — Twilio Verify service SID.
- Existing `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` — server-side Supabase values.

Configure Twilio Verify for SMS and WhatsApp templates/channels, allowed countries, spend controls and provider-side rate/attempt limits before use. Costs, sender approval, WhatsApp template requirements and country availability are provider/account dependent. If the credentials or service configuration are absent, the function returns a safe unavailable response and does not simulate verification.

## Security and privacy

- Only a 256-bit invite token is accepted; it is sent in the POST body, never query parameters.
- The full phone number is loaded server-side and is not returned in the endpoint response.
- Request size and OTP format are bounded. Provider calls have a 10-second timeout.
- Provider response bodies, OTPs, bearer tokens and full phone numbers are never logged.
- Twilio Verify owns code generation, sending, expiry and code attempt enforcement. Zenca accepts only a provider response with approved status and a well-formed verification SID.
- The stored evidence is a hash of provider verification SID, invitation-token hash and channel. No OTP, provider secret or raw SID is persisted.
- Public invitation endpoints require an allowlisted web origin and no-store response headers.
- This does not turn Zenca into a dependable emergency-response service. SMS/WhatsApp emergency alert delivery is still not implemented; physical-device, live staging, provider-account and legal/privacy acceptance are separate release gates.

## Validation

CI checks the new Edge Function and helper types, helper request validation tests, frontend production build and database migration/pgTAP tests for the service-only target lookup. Tests use fake invitation rows and never contact Twilio or a hosted Supabase project.
