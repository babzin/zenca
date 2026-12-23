# Zenca Phase 4 — Guardian and Trusted-Contact Workflows

**Status:** Implementation and CI validation complete on `feat/phase-4-guardian-workflows`. Awaiting review and merge.  
**Scope:** Guardian invitations, applications, admin review, guardian verification/revocation, responder assignment transitions, and trusted-contact ownership/primary-contact rules.

## 1. Guardian invitation lifecycle

- Only an authenticated, email-confirmed `platform_admin` can issue invitations.
- Each invitation is bound to one verified applicant email and records the administrator, verification method, verification reference, issue time and expiry.
- The admin must attest that the adult-eligibility and guardian-eligibility checks were completed through an approved process. The application records the method/reference; it does **not** perform external identity or age verification itself.
- Invitation tokens are cryptographically random, returned to the administrator once, and stored only as SHA-256 hashes. The token prefix is retained for administration; the raw token is not stored.
- Invitations expire after seven days, can be revoked before use, and can be consumed only once.
- The administrator copies the token and shares it with the intended applicant through an appropriate private channel. No email-delivery provider is configured in this phase.

## 2. Guardian application

- Applicants must have a permanent Supabase account with a confirmed email.
- The application endpoint verifies that the invitation belongs to the authenticated account's email, is unexpired and unused, and that the submitted device is actively registered to that account.
- Application creation and invitation consumption occur in one database transaction.
- A retry by the same account returns its existing application, making submission idempotent without allowing another account to reuse the token.
- Browser clients can read their own application status but cannot insert or update application rows directly.
- Applicants can withdraw their own pending application. The application remains auditable.
- The application form does not collect NIN or BVN. It still collects professional/contact and reference information; Phase 10 will review necessity, access, retention and deletion.

## 3. Administrator review and guardian profile controls

- Guardian administration is handled through authenticated Edge Functions; direct browser-side table mutations are revoked.
- Only active `platform_admin` accounts can list applications/guardians/invitations, issue or revoke invitations, approve/reject applications, or revoke guardian access.
- Approval and application status change are atomic. Approval creates or reactivates the guardian profile, initially unavailable.
- Rejection records the reviewer, time and notes without creating an active guardian profile.
- Guardian revocation disables verification and availability, clears the last-known location, cancels active/pending guardian assignments, and writes an audit event.
- Reapplication after revocation requires a new invitation and review.

## 4. Guardian response lifecycle

Allowed guardian transitions are:
- `pending → accepted`
- `pending → declined`
- `accepted → en_route`
- `accepted/en_route → arrived`
- `arrived → completed`

The database checks that the assignment belongs to the authenticated, currently verified guardian. Direct client updates are revoked. State transitions are audited and repeated requests for the same state are idempotent.

An alert is not marked resolved by guardian completion while another guardian assignment or an agency assignment remains active. Assigned guardians can read only the alert details associated with their active/eligible assignment; declined, cancelled or expired assignments do not grant alert access.

## 5. Trusted contacts

- Trusted-contact reads/deletes remain scoped to the authenticated owner through RLS.
- Create/update now use an owner-bound database RPC that verifies the supplied device belongs to the caller.
- Direct browser insert/update privileges are revoked.
- A database invariant ensures each user has at most one primary trusted contact; selecting a new primary replaces the previous one atomically.

## 6. Backend operations

Edge Functions added/used:
- `guardian-admin`: administrator-only invitation, listing, review and revocation actions.
- `guardian-workflow`: invitation-backed application, withdrawal and guardian alert transitions.

Database functions include:
- `submit_guardian_application`
- `review_guardian_application`
- `withdraw_guardian_application`
- `transition_guardian_alert`
- `revoke_guardian_profile`
- `save_trusted_contact`
- `is_assigned_guardian_for_alert` (RLS helper)

The `guardian_invites` table is server-only under RLS. Sensitive operations use service-role-only database functions called from Edge Functions after caller authentication and role/ownership checks.

## 7. Validation evidence

The latest Phase 4 GitHub Actions run completed successfully:
- Frontend production build — passed.
- Disposable Supabase migration application — passed.
- Database security/workflow tests — passed (42 guardian workflow assertions and 45 schema/RLS assertions).
- Deno Edge Function type-check — passed, including the guardian administration and workflow functions.

Tests cover email-bound and expired invitations, single-use/idempotent application submission, application approval/rejection/withdrawal, ownership and cross-account denial, guardian assignment transitions, idempotency, agency handoff, revocation/location clearing, trusted-contact ownership and primary-contact uniqueness.

## 8. Limitations and handoff

- No live Supabase production project was accessed or changed.
- No email provider is connected; invitation tokens are copied and shared manually by an administrator.
- Eligibility verification is an audited administrator attestation plus a method/reference. It is not an automated identity, age or professional-licence verification integration.
- Production secrets, external service configuration, deployment and live push delivery remain unverified.
- Data minimization, retention/deletion, rate limiting, CAPTCHA, broader abuse controls and full production monitoring remain in their scheduled later phases.
