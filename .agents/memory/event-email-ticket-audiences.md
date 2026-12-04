---
name: Event email ticket audiences
description: Product boundaries for confirmation, reminder and follow-up ticket targeting and recovery.
---
Absent/null legacy targeting means every ticket, including tickets added later. Explicit selected-ticket targeting must never become all-ticket targeting when selections are empty, malformed, deleted or unresolved. Match stable ticket IDs against the original booking; another booking sharing an attendee, member or email address provides no eligibility.

**Why:** Organisers approved independent per-email ticket audiences, separate from Communications audience filters and ticket availability/access rules.

**How to apply:** Enforce the same rule in ordinary and injected confirmations, imports, funnel publication, explicit resends and scheduled delivery. Recheck current configuration and ticket authority before delivering already queued work. A configuration save never authorizes sending, historical backfills or requeueing.

Only positively unsubmitted funnel confirmation attempts may be suppressed after audience changes. Preserve stored envelopes, receipt identity and uncertain/already-submitted outcomes; never reset uncertainty to permit another attempt.

**Why:** Audience changes are configuration authority, not evidence that a provider never accepted a prior send.

**How to apply:** Keep database journal admission checks consistent with application matching and retain existing leases, cancellation checks and target identities.
