# Zenca Phase 31 — Trusted-contact operations and delivery dashboard

## Scope

Phase 31 adds a platform-administrator-only dashboard for operational visibility into the trusted-contact SMS/WhatsApp dispatch worker. It uses the Phase 30 aggregate health RPC and worker-run ledger.

## Access and data boundaries

- The UI is shown inside the existing `/admin` route, protected by the existing platform-admin route guard.
- The browser invokes the existing `guardian-admin` Edge Function.
- The Edge Function independently verifies a permanent authenticated account, confirmed email, active `platform_admin` staff record and existing administrator rate limit before using the service-role client.
- The new action returns only the aggregate health summary and the latest 20 aggregate worker runs.
- It does not return delivery rows, recipient identifiers, phone numbers, message content, map links, provider message IDs or coordinates.
- The health RPC and worker-run table remain inaccessible to authenticated and anonymous clients directly.

## Dashboard behaviour

- Displays queue depth, pending deliveries older than five minutes, terminal failures in the last 24 hours, accepted messages without a final receipt after 30 minutes and stale worker leases.
- Shows the last worker heartbeat and last health-check time.
- Lists the latest 20 worker runs with aggregate counts and machine-readable error codes.
- Refreshes every 60 seconds while the operations tab is open and supports manual refresh.
- Handles missing migrations, unavailable monitoring, empty history and malformed timestamps without presenting unknown state as healthy.

## Important limitations

This dashboard is an operational view of stored telemetry, not a live Twilio connectivity test, a WhatsApp template approval check, or proof that a message appeared on a recipient's handset. It does not install pg_cron, configure Vault, deploy Edge Functions, provision alert routing or run live provider tests. Those actions remain staging setup and acceptance tasks under Phases 27 and 30.

No contact data or message content is exposed through this dashboard. Do not use it as a substitute for the controlled end-to-end SMS/WhatsApp acceptance tests or local emergency services.
