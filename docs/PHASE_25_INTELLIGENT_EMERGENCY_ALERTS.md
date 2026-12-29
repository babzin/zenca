# Zenca Phase 25 — Intelligent Emergency Alerts

**Status:** Implemented in repository source and CI. No external incident feed, AI model, live notification provider or production Supabase project is connected by this phase.

## Goal

Provide a source-backed local safety bulletin feed for verified incidents, road closures, environmental hazards and emergency information. This phase builds the safe publication and distribution foundation; it does not claim automated incident detection or official verification by Zenca.

## Workflow

1. An active platform administrator creates a draft with a bounded category/severity, concise summary, source name, HTTPS source URL, source publication date, area label, geographic point/radius and expiry.
2. The database validates the source URL, recency, coordinates, radius, text lengths and maximum seven-day lifetime. Drafts are never visible in the public feed.
3. An authorized platform administrator explicitly publishes the draft. Publication is audited and cannot be repeated as a second publication.
4. The feed returns only published, unexpired bulletins whose configured geographic radius contains the user's supplied location.
5. Eligible registered devices with a fresh location receive an idempotently queued generic push notice through the existing notification outbox. The push body does not disclose incident details or exact coordinates.
6. An administrator can withdraw a published bulletin. Expired items are automatically excluded from the feed and cannot be published.

## Trust and safety boundaries

- Source attribution is mandatory. URLs must use HTTPS and source publication dates must be recent.
- Human review and explicit publication are mandatory. No AI output, scraping result, user report or external feed can publish a bulletin automatically.
- The category and severity are structured editorial metadata, not a guarantee of truth or an official emergency instruction.
- The user sees the source name, source link, source date, area label, publication time and expiry.
- Area matching uses a configured radius and a recently refreshed device location. No location is exposed to other users.
- Notifications are generic and do not contain precise coordinates, names of affected people or unverified details.
- Only platform administrators can draft, publish or withdraw. Browser clients cannot write bulletin records or choose notification recipients.
- This is not a substitute for local emergency services or a verified live emergency-response network.

## Validation

CI applies the ordered migrations and runs pgTAP assertions for RLS, privileged function grants, source URL validation, draft-only creation, administrator publication, geographic feed filtering and safe empty-recipient notification enqueue. Frontend build and Edge Function type checks are included.

## Not included

- Automated AI classification or automatic publication.
- Scraping, ingesting or claiming live feeds from government, transport, weather or news providers.
- SMS/WhatsApp dispatch, emergency-service integrations or delivery guarantees.
- Public user-submitted incident reporting in this feed.
- Historical analytics; that remains a later phase.
- Live staging acceptance. Provider credentials and real-world source validation require a separately controlled staging exercise.
