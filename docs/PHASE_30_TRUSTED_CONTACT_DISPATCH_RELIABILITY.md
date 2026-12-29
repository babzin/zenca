# Zenca Phase 30 — Trusted-contact dispatch reliability and monitoring

**Status:** Scheduled worker configuration, aggregate run telemetry and service-only health reporting are implemented in source and CI. The cron job is not installed in any hosted Supabase project by this change.

## What changed

- Adds a one-minute pg_cron schedule that invokes the signed trusted-contact worker with a bounded batch size of 50.
- Uses Supabase Vault to hold the worker URL, worker HMAC secret and publishable/anon API key. Cron sends a timestamped HMAC-SHA256 signature over the exact request body; it never sends the worker secret itself.
- The worker records aggregate run counts: claimed, accepted, retried, failed, cancelled and state-update failures. No phone numbers, contact identifiers, message text, raw provider IDs or coordinates enter this telemetry.
- Adds a service-role-only health RPC reporting due queue depth, items pending over five minutes, failures in the last 24 hours, accepted messages without a final receipt after 30 minutes, stale sending leases and the last worker run.
- The worker emits a structured warning when permanent failures or delivery-state update failures occur.
- Adds database tests for telemetry access boundaries and health summary output.

## Install scheduled draining in a Supabase project

1. Deploy the latest migrations and the process-trusted-contact-dispatch Edge Function.
2. Set TRUSTED_CONTACT_WORKER_SECRET in the Supabase Edge Function secret store (at least 32 random characters).
3. In Supabase Dashboard, enable pg_cron, pg_net and Vault.
4. Open the SQL Editor and run backend/supabase/setup/trusted_contact_dispatch_cron.sql after replacing the three placeholders: project URL, the exact same worker secret configured for the Edge Function, and the project's anon/publishable API key.
5. Verify the job is active:

```sql
select jobname, schedule, active
from cron.job
where jobname = 'zenca-trusted-contact-dispatch-worker';
```

6. Inspect cron invocation outcomes in cron.job_run_details. Inspect Edge Function logs for worker summaries and warnings. Do not paste secrets or recipient data into tickets or evidence.

The job runs every minute. Each invocation claims at most 50 due rows, while the worker processes at bounded concurrency. Retryable provider rejections use the existing capped exponential backoff; the scheduler drains them when due. Ambiguous network outcomes remain terminal to avoid duplicate SOS messages.

## Health checks

Call public.get_trusted_contact_dispatch_health() from a trusted server-side service-role context only. It returns aggregate operational signals and needs_attention when:
- a pending delivery has been due for more than five minutes,
- an accepted provider message has no final delivery receipt after 30 minutes,
- a worker lease is stale by more than five minutes,
- the latest worker run recorded an execution error, or
- no worker run has been recorded within three minutes.

The health RPC is not exposed to authenticated or anonymous clients. The database metrics are a diagnostic signal, not a paging system. Configure Supabase log/monitor alerts or an external on-call destination in the target project and verify alert receipt during staging; no alert destination or external monitoring account is provisioned by this repository change.

## Operational runbook

- **Pending queue grows:** check the cron job is active, inspect cron.job_run_details, then inspect Edge Function logs. Confirm Vault values exist and the worker's HMAC configuration matches.
- **Failed count rises:** inspect machine-readable error codes in restricted database/admin tooling and Twilio console. Do not requeue ambiguous provider outcomes automatically.
- **Accepted but no receipt:** verify the registered Twilio status callback URL, webhook signature validation, provider callback delivery and Twilio service health.
- **Stale leases:** confirm worker invocations are finishing; the claim RPC recovers expired leases and stops after the bounded attempt count.
- **Consent withdrawn or alert closed:** do not manually force delivery. The worker's eligibility checks and cancellation lifecycle remain authoritative.
- **Incident:** suspend the cron job with cron.unschedule if duplicate or unsafe delivery is suspected, preserve redacted operational evidence, and follow the incident response owner/escalation policy.

## Staging acceptance required

Use synthetic accounts, controlled test phone numbers and a disposable Supabase project:
- Verify the cron job invokes the worker each minute and due retries are drained after backoff.
- Cause a controlled temporary provider rejection and verify bounded retry timing and no duplicate message.
- Verify permanent failure and ambiguous network outcome do not loop.
- Verify consent withdrawal and alert cancellation suppress later retries.
- Verify signed Twilio callbacks update final status and the accepted-without-receipt metric clears.
- Trigger each health threshold and verify the configured operator alert is received.
- Record staging project identifier, commit SHA, test case and redacted evidence reference in the Phase 27 acceptance packet.

CI validates SQL migrations and logic only. It does not install hosted cron jobs, configure Vault, send provider messages, page an operator or prove delivery on real devices. Zenca remains not approved for public launch until all Phase 27 critical gates and sign-offs have real staging evidence.
