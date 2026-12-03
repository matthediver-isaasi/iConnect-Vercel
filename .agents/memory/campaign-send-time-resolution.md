---
name: Campaign per-recipient resolution & tracked-link entities
description: Why campaign personalization (booking, QR, scope) must resolve at SEND time, and how tracked-link hrefs corrupt query strings via &amp;.
---

## Campaign recipients are persisted, so per-recipient context must resolve at send time
Email-campaign recipients are written to the `email_campaign_recipient` table (campaign_id, member_id, email, first_name, last_name, status) and re-claimed in batches at send time. Anything you compute while *building* the audience (e.g. which booking row a recipient owns) is NOT carried on the in-memory recipient array — it does not survive the DB round-trip.

**Why:** the send path reads recipients back from the table, so extra fields attached during audience-building are lost.

**How to apply:** resolve per-recipient personalization (booking row, QR image, event scope) at SEND time inside `sendToRecipient` (campaignService.js), mirroring `resolveEventQrImageUrl` / `resolveCampaignEventScope`. Don't try to thread context through the recipient array.

## Booking tokens in campaigns must match the attendee's OWN row, not the group
`[[booking.id]]` must resolve to the recipient's attendee-level `booking` (or `complex_event_booking`) row id, matched by `attendee_email` ilike, scoped to the campaign's event(s). Fall back to the booker `member_id` only for legacy rows with empty `attendee_email`. `complex_event_booking` has `total_paid` (no `total_cost`). The shared token map lives in `replaceBookingPlaceholders` (exported from `eventConfirmationEmail.js`) — reuse it, don't duplicate.

## Tracked links corrupt query strings: decode &amp; before wrapping
The rich-text editor stores a typed `&` in an href as the entity `&amp;`. `rewriteLinksForTracking` percent-encodes the captured href verbatim into `/api/track/click?...&url=<encoded>`; the click handler `decodeURIComponent`s once and 302-redirects, so the literal `&amp;` survives and the browser parses `&amp;booking_id=` as a param named `amp;booking_id`.

**Why:** one decode layer (the click redirect) can't undo an HTML entity — that's a separate decode.

**How to apply:** decode HTML entities (`&amp;`, numeric `&#38;`/`&#x26;`, etc.) on the href *before* `encodeURIComponent` in `rewriteLinksForTracking`. Booking/token substitution must also run BEFORE `rewriteLinksForTracking` so resolved ids land inside the tracked URL.

## Source-recipient tests favor content fidelity, not simulated attendee links
Source-recipient tests should use the ordinary campaign personalization path with a separate delivery address. Booking, entrance QR, and survey links may therefore be real; campaign tracking, preference actions, and delivery-state updates must remain disabled.

**Why:** the requested purpose is to verify fully populated event emails when the test destination is not an attendee. Fabricated attendee context would hide the failures the test is meant to expose.

**How to apply:** retain the explicit warning against checking in or submitting surveys from test messages. Do not describe these tests as entirely side-effect-free: ordinary QR resolution may initialize missing tokens.

## Campaign deadline and ambiguous delivery boundaries

Queue delivery rather than waiting for provider sends in the interactive request. Worker budgets must cover personalization and transport fallback, not just loop entry.

**Why:** A count-limited sequential batch exceeded the serverless deadline after accepting some emails. Cancellation raced acceptance recording; recipient status alone could not establish which emails were unsent.

**How to apply:** Claim only immediately needed recipients, budget read-only personalization, await started writes, and retain ambiguous processing outcomes for provider reconciliation. Never reset them based on age or sweep them to cancelled. Ordinary noncampaign mail must not inherit campaign-only transport limits.

## Parallel campaign admission

Parallel sending must keep serialized single-row claims, a shared attempt cap
and deadline, and await every started operation before returning on any failure.
An in-flight rate-limit result must remain visible even if another slot has
already stopped for cancellation or budget exhaustion.

**Why:** fail-fast promise handling can abandon accepted sends; first-stop-wins
reporting can hide a later 429 and let the worker start another campaign.

**How to apply:** retain fresh per-recipient checks immediately before submission,
give rate-limit signals invocation-wide priority, and preserve source-recipient
test isolation on rejection/non-submission branches as well as success.

## Booking-form links in event campaigns
Event-scoped campaigns append the attendee's own booking_id to booking-prefill form links only when the resolved booking's event is inside the campaign's event scope; forms are looked up for that booking's event.

**Why:** a recipient's newest booking may belong to another event; attaching it would prefill the wrong booking.

**How to apply:** keep the shared lazy booking lookup (tokens + form links resolve once), and keep form-link augmentation before tracking rewrites.
