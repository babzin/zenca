# Zenca Phase 2 — Database and Backend Foundation

## Scope

This phase introduces the versioned database foundation for the four-repository Zenca product. It establishes the data model, ownership columns, geospatial types/indexes, explicit client grants, row-level security, staff-role lookup and private server-side recipient lookup.

The migration is in `backend/supabase/migrations/20261223000000_initial_secure_schema.sql`. The database test file is `backend/supabase/tests/database/rls_and_schema.test.sql`.

## Identity and ownership model

- Every citizen, guardian and staff actor is represented by a Supabase Auth user ID.
- Anonymous Supabase Auth sessions are valid citizen identities. A device UUID is a secondary installation identifier, never an authorization credential.
- `citizen_devices.user_id` binds a registered installation to its authenticated owner.
- User-owned records carry `user_id`; database policies compare it to `auth.uid()`.
- Guardian profiles and guardian assignments bind to authenticated guardian users, not only a client-supplied device identifier.
- Staff roles live in `staff_members`. The client cannot create or change staff roles.
- Service-only operational data (push tokens, delivery attempts, audit events and error logs) has no client-facing policy or grant.

## Tables

| Table | Purpose | Client access |
|---|---|---|
| `citizen_devices` | Device installation ownership and revocation | Owner read only |
| `device_tokens` | FCM token and last known device location | Service only |
| `alerts` | Citizen emergency alert records and geospatial location | Owner read/insert; limited owner update |
| `trusted_contacts` | Citizen-owned emergency contacts | Owner CRUD |
| `guardian_applications` | Guardian application metadata and review status | Applicant read/insert; staff operations later |
| `guardians` | Verified guardian profile, availability and location | Guardian read; service-controlled writes |
| `guardian_alerts` | Guardian-to-alert assignments and lifecycle timestamps | Assigned guardian / alert owner read |
| `agencies` | Participating agency directory | Authenticated read of active agencies |
| `agency_alerts` | Alert assignments to agencies | Assigned agency staff / platform administrator read |
| `staff_members` | Trusted staff role and agency membership | Staff member reads own role; service provisioning |
| `chat_messages` | Alert participant messages | Participants read; server writes |
| `notification_deliveries` | Durable push delivery lifecycle | Service only |
| `audit_logs` | Sensitive administrative/security audit events | Service only |
| `error_logs` | Restricted operational errors | Service only |

## Privacy and security decisions

1. RLS is enabled on every application and operational table.
2. Policies are deny-by-default. No broad authenticated-user read policy is created.
3. Client writes are limited to citizen alert creation/limited edits, trusted contacts and new guardian application metadata.
4. Guardian verification, guardian availability, assignment transitions, staff provisioning, push token management and chat writes are reserved for trusted backend operations. Agency staff can read only alert/chat records assigned to their own agency; platform administrators have broader staff access.
5. The general guardian application table intentionally has no plaintext NIN or BVN columns. The current client submission of these fields must be removed before the application is integrated with this schema. Any future identity check requires a separate purpose, provider, access boundary, retention schedule and deletion process.
6. Exact alert coordinates are not returned by the nearby-alert RPC. It snaps the returned map point to a coarse grid while using the true coordinates for radius matching.
7. The device-recipient RPC is executable only by the Supabase service role and returns FCM tokens only to trusted backend code.
8. No service-role secret is placed in frontend configuration.

## Migration and validation

From the Supabase project directory, apply migrations using the Supabase CLI against a disposable/non-production project first:

```sh
supabase --workdir backend db reset
supabase --workdir backend test db
```

The migration assumes Supabase Auth is enabled and PostGIS is available (the migration enables it in the `extensions` schema). Review extension availability and run the test suite on a disposable project before applying to production.

The pgTAP suite runs 45 checks covering all 15 application and operational tables, RLS enablement, grants, cross-user read isolation, device-ownership foreign keys, and the approximate-location behaviour of the nearby-alert RPC. It is a strong schema/security baseline, not a complete penetration test. Subsequent Phase 3 and Phase 4 work extended this baseline with anonymous-account ownership transfer, authenticated guardian workflows, staff authorization, invitation abuse controls and assignment lifecycle tests.

## Intentional integration boundary

This schema is deliberately stricter than the current frontend. The current client sends device UUIDs without binding them to authenticated ownership, directly updates guardian state, and submits NIN/BVN. Those paths must be migrated to authenticated, server-authoritative operations in the identity and guardian phases. Do not weaken these policies to make legacy client calls pass.


## Phase 2 verification record

The Phase 2 database foundation was implemented, merged into `master`, and re-verified against the complete current migration chain on 2026-12-23.

- The versioned migration chain defines the schema, ownership constraints, geospatial indexes/RPCs, explicit grants, RLS policies, and server-only operational tables.
- The current test suite includes schema/grant/RLS checks, cross-user isolation, guardian workflow/invite tests, anonymous account ownership-transfer tests, and emergency alert lifecycle/geospatial tests.
- GitHub Actions run [51391203818](https://github.com/babzin/zenca/actions/runs/51391203818) completed successfully on the current `master` commit `ec996d52541c051fb444a4cdc75b192cd4d22b18`. Its `database-migration-tests` job started a disposable local Supabase stack, applied the full migration chain with `supabase db reset`, and ran `supabase test db`.
- The same run passed the frontend production build and Deno type-checking for the Edge Functions covered by CI.
- A separate run [51386890166](https://github.com/babzin/zenca/actions/runs/51386890166) also passed database migration/security tests, frontend build and Edge Function type-checking earlier on the current development line.

This is repository CI evidence against disposable local Supabase stacks. It does not mean migrations have been applied to a production Supabase project, nor does it certify production secrets, live notification delivery, external integrations, or a penetration test. CI validates the database foundation and the listed test contracts; it is not a full production readiness certification.
