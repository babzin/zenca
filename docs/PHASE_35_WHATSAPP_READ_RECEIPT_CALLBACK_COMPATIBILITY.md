# Phase 35: WhatsApp read-receipt callback compatibility

## Change

Twilio can report a WhatsApp message status of `read` after delivery. The existing callback accepted only the common queue/send/deliver/fail statuses, so a valid WhatsApp read receipt was rejected with HTTP 400 instead of being recorded as delivery confirmation.

The callback now normalizes `read` to the existing `delivered` state before calling the private status-recording RPC. This deliberately reuses the database's established delivery state and avoids a schema migration or introducing a new state that older dashboards and queries may not understand.

## Safety and correctness

- Twilio signature validation, exact configured callback URL, account SID check and message-SID hashing remain required.
- Only the known provider status set is accepted; unknown values fail closed.
- `read` is treated as delivery confirmation, not as proof that the recipient understood or acted on the message.
- No message content, raw provider SID or phone number is added to callback logs.
- Existing monotonic terminal-state handling in the database remains unchanged.

## Verification

CI runs the shared messaging tests and Edge Function type-check. A new unit test covers read-to-delivered normalization, preserves all previously supported statuses and rejects unsupported values.

## Limitations

This is code-level compatibility only. No Twilio credentials, live WhatsApp template, dedicated Zenca staging project, real recipient or handset delivery was available for an end-to-end test. Provider acceptance and handset receipt must not be claimed until a controlled staging test is completed.
