# Zenca Phase 29 — Trusted-contact SMS and WhatsApp delivery

**Status:** Provider-backed delivery worker and signed status callback are implemented in source and CI. Live Twilio delivery remains unverified until the project's Twilio account, senders, WhatsApp template, secrets and controlled test recipients are configured.

## Goal

Send an emergency alert to every trusted contact whose selected channel is currently consented and provider-verified. SMS and WhatsApp are independent destinations: a contact may consent to either channel or both.

## Delivery flow

1. An authenticated SOS creates the alert.
2. The existing private outbox queues one delivery per eligible contact/channel.
3. The server-side worker claims rows and rechecks that the alert remains open, the phone number has not changed, and the exact channel's consent and provider verification remain current.
4. The worker sends SMS through Twilio Programmable Messaging or WhatsApp through an approved Twilio Content Template.
5. Only a Twilio Message SID hash is stored. The raw SID, phone number, message body, OTP, API credentials and provider response body are never logged or persisted.
6. A Twilio-signed status callback updates the delivery to delivered or failed. Provider acceptance is not described as delivery.

The worker processes both channel types independently and can dispatch to every eligible contact for an alert. It uses bounded concurrency. A provider request with an ambiguous network outcome is marked failed with `PROVIDER_OUTCOME_UNKNOWN` rather than retried automatically, because blindly retrying could send duplicate emergency messages.

## Message content and privacy

- SMS includes the alert category, alert time, owner display name (when available), and a Google Maps link to the coordinates supplied with the SOS.
- The message does not include the private free-text incident description.
- Precise location is shared only as part of an SOS with contacts who have opted into that exact delivery channel.
- WhatsApp template variables are restricted to owner name, category, map URL and alert time.
- Messages remind recipients to contact the sender and follow local emergency procedures; Zenca does not claim to be an emergency service.

## Twilio configuration

Set these values in the Supabase Edge Function secret store, never in frontend configuration or committed files:

- `TWILIO_ACCOUNT_SID`: Twilio account SID.
- `TWILIO_API_KEY_SID` and `TWILIO_API_KEY_SECRET`: server-side API key credentials for outbound Messages API requests.
- `TWILIO_SMS_FROM`: SMS-capable E.164 sender.
- `TWILIO_WHATSAPP_FROM`: WhatsApp-enabled sender in `whatsapp:+E164` format.
- `TWILIO_WHATSAPP_CONTENT_SID`: an approved WhatsApp Content Template SID beginning with `HX`.
- `TWILIO_STATUS_CALLBACK_URL`: exact public HTTPS URL of `/functions/v1/trusted-contact-message-status`.
- `TWILIO_AUTH_TOKEN`: Twilio account Auth Token used only for webhook signature validation.
- `TRUSTED_CONTACT_WORKER_SECRET`: random server-only secret of at least 32 characters.
- Existing Supabase URL and service-role secret.

### WhatsApp template requirement

Business-initiated WhatsApp messages outside the 24-hour user-initiated session must use a WhatsApp-approved template. Configure and obtain approval for a Utility template with this body and four placeholders:

`Zenca emergency alert: {{1}} has triggered a {{2}} alert. Last reported location: {{3}}. Alert time: {{4}}. Please contact them now and follow local emergency procedures. Zenca is not an emergency service.`

Set its resulting `HX...` SID as `TWILIO_WHATSAPP_CONTENT_SID`. The worker sends `ContentSid` and `ContentVariables`, not a free-form WhatsApp body. The contact must also have explicitly opted in to receive Zenca WhatsApp alerts.

## Deployment

Deploy these Edge Functions after configuring secrets:

- `process-trusted-contact-dispatch`
- `trusted-contact-message-status`
- Updated `alert-workflow`

The two worker/webhook endpoints have platform JWT verification disabled because they use a signed worker request or Twilio's signed webhook, respectively. Do not remove those application-level signature checks.

## Validation

CI includes:
- Deno type-checks for the dispatch worker and status callback.
- Unit tests for channel routing, E.164 destination validation, message composition, template variables, provider failure classification and webhook signatures.
- pgTAP tests for both channels, claim data, provider acceptance, delivery receipts, failed receipts and out-of-order callback protection.
- Existing database security, frontend, Android and release-preflight suites.

CI mocks provider behaviour. It does not contact Twilio or prove real delivery.

## Remaining real-world acceptance

Before public launch, configure a Twilio account and WhatsApp sender, get the template approved, configure secrets, deploy to a staging Supabase project, and test controlled SMS/WhatsApp test recipients in the countries Zenca intends to support. Confirm Twilio account restrictions, destination-country availability, sender registration, current pricing and message delivery receipts. Test consent withdrawal and alert cancellation during staging.

The Phase 27 `trusted-contact-sms-whatsapp-dispatch` release gate remains blocked until real staging evidence and required sign-offs are recorded. No production credentials or paid messages were used in CI.


## Retry operations limitation

The alert workflow invokes the worker immediately after enqueueing an SOS. Temporary, definite provider rejections return to the outbox with bounded backoff. A periodic scheduled invocation to drain due retries is not yet configured in this phase; until that operational schedule is deployed, pending retries may wait for another worker invocation. Phase 30 should add and verify scheduled queue draining, operational alerts and staging runbooks before public launch.
