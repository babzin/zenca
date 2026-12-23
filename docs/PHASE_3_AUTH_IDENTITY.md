# Zenca Phase 3 — Authentication, Identity and Device Ownership

**Scope:** core PWA/backend, standalone tracker, and administrator interface.  
**Branch:** `feat/phase-3-auth-identity-device-ownership`  
**Status:** complete and merged into `master` on 2026-12-23. The core merge commit passed all CI jobs; the tracker and admin changes were also merged and their static CI checks passed.

## 1. Identity model

- Citizen sessions remain guest-first through Supabase anonymous authentication.
- A device installation UUID is scoped to the authenticated user in browser storage. It is an installation identifier, not an authentication credential.
- The backend derives the owner from a verified Supabase JWT. It never trusts a caller-supplied `user_id`.
- A device UUID already owned by another account cannot be re-registered or taken over.
- Staff and verified guardian roles are derived from RLS-protected `staff_members` and `guardians` records. Client role selection is presentation state only.

## 2. Guest account conversion and recovery

- The guest account is converted in place by linking an email to the existing anonymous user. This preserves the existing auth user ID and therefore its owned records.
- If the email already belongs to another account, the user can sign in. The client retains the original guest session and asks the server to verify both the guest token and the destination account token before transferring records.
- The service-only database function `merge_anonymous_account` moves the guest-owned data graph in one transaction. It rejects non-anonymous source accounts, anonymous destinations, staff memberships on the source, and conflicting guardian profiles.
- Device ownership constraints are deferred within the merge transaction so dependent rows move atomically.
- The merge is idempotent and writes an audit event. Original audit actor IDs are preserved.
- If the server rejects the transfer, the client restores the original guest session and its device key. It does not delete either account.
- Anonymous users cannot use the app's sign-out control because signing out would permanently lose access to an unlinked guest session.
- A password-reset flow and a Settings action for setting/changing a password are included.

Supabase documents that an anonymous user can become permanent by linking an email identity with `updateUser({ email })`, retaining the same user ID. <Cite refs={["turn955513search2","turn955513search9"]}/>

## 3. Device registration

The `register-device` Edge Function now:
- Requires a bearer token and verifies the user through Supabase Auth.
- Validates the UUID, optional FCM token, platform and coordinate ranges.
- Derives ownership exclusively from the verified user.
- Refuses cross-account device UUID reuse and revoked device re-registration.
- Creates or updates only the caller's `citizen_devices` row.
- Registers a push token only after device ownership is established.
- Separates device registration success from optional push-token registration errors.

The PWA registers its device after restoring or creating a session and exposes a retry action if registration fails.

## 4. Role and guardian identity enforcement

- The PWA's role provider queries `guardians.user_id` and `staff_members.user_id`; it no longer infers staff status from an email address or subscription record.
- Anonymous users receive only the citizen role.
- Protected routes wait for role resolution and check server-derived available roles, not the active role selector.
- Guardian profile and assignment queries use `user_id` / `guardian_user_id`, not device UUID as an identity check.
- Guardian availability updates go through a JWT-verified Edge Function that derives the guardian from the session.
- Guardian applications require a permanent account. NIN/BVN fields were removed from browser submissions; the current database model does not accept those identifiers.

## 5. Tracker security

The standalone tracker no longer queries private alert, guardian or location tables directly from the browser.

- It requires a permanent signed-in account.
- It sends only the alert ID to `track-alert`.
- The Edge Function verifies the user and checks alert ownership, guardian assignment, assigned-agency membership or platform administrator role.
- Only authorized participants receive alert and responder locations.
- The static tracker uses safe DOM text rendering and polls at a controlled interval.
- Guest-only sessions must use the original Zenca app/browser or be secured with an email before using the separate tracker origin.

The tracker repository's `config.js` intentionally contains empty public configuration fields. Its deployment must supply the correct Supabase URL and public anon key; no service-role key belongs in the tracker.

## 6. Administrator access

- Public administrator self-registration is disabled.
- Admin login verifies an active `staff_members` record with role `platform_admin`.
- Protected admin pages repeat this check through `admin-auth.js`.
- Staff accounts must be provisioned through a trusted administrative process; browser code cannot assign roles.
- The database remains the security boundary. Admin review/reporting pages still need staff-authorized Edge Functions in the dedicated admin implementation phase; current RLS intentionally prevents broad browser reads.

## 7. Code changes

Core repository:
- `backend/supabase/migrations/20261223010000_anonymous_account_merge.sql`
- `backend/supabase/functions/register-device/index.ts`
- `backend/supabase/functions/merge-anonymous-account/index.ts`
- `backend/supabase/functions/update-guardian-availability/index.ts`
- `backend/supabase/functions/track-alert/index.ts`
- `backend/supabase/tests/database/identity_merge.test.sql`
- Updated auth provider, device service, role provider, protected routes, login/signup, password reset, Settings, guardian flows and alert services.
- CI now type-checks the identity/tracking Edge Functions with Deno.

Tracker repository:
- [PR #1](https://github.com/babzin/zenca-tracker/pull/1) merged: authenticated tracker UI, safe server-backed tracking requests, deployment configuration placeholder, deployment documentation and static security CI.

Admin repository:
- [PR #1](https://github.com/babzin/zenca-admin/pull/1) merged: platform-admin-only login/page guard, disabled public signup, removal of unused NIN/BVN display fields, documentation and static security CI.

Admin repository:
- Platform-admin-only login and page guard, disabled public signup, and staff-access documentation.

## 8. Validation and limitations

The CI suite validates:
- Frontend production build.
- All database migrations and pgTAP tests, including the identity-transfer tests.
- Deno type-checks for the identity, device, guardian-availability and tracker Edge Functions.

This phase does not claim live production verification. The core merge commit is `0da17bf49d0f408ae1010690e4dcae15081c8fdf`; its frontend build, disposable database migration/pgTAP tests and Deno type-check all passed. The tracker and admin static security CI checks also passed. No live Supabase project, email provider, FCM project or production secrets were accessed or changed. Before production use:
1. Apply migrations to the intended Supabase project after reviewing its current state.
2. Enable anonymous sign-ins and configure the email provider, SMTP and allowed redirect URLs.
3. Deploy the four Edge Functions and configure the Supabase environment variables and `APP_ORIGIN`.
4. Configure the tracker site's public Supabase URL and anon key.
5. Provision at least one trusted platform administrator through a secure server-side process.
6. Complete live browser tests for guest conversion, email confirmation, password reset, failed account transfer recovery, device registration, and authorized/unauthorized tracking.
7. Connect FCM token acquisition and delivery in the push-notification phase.

A guest session cannot be recovered after browser storage is cleared before an email identity is linked. The UI now warns users and prevents accidental sign-out, but this limitation is inherent to anonymous sessions.
