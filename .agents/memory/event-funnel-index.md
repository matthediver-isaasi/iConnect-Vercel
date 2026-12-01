---
name: Event funnel topic index
description: Pointers to event funnel purchase policy, release gating and event_email schema pitfalls.
---
- [Event funnel purchase policy](event-funnel-policy.md) — same-checkout prerequisites, event-owned registrations, fixed expiry and separate live-operation approval.
- [Event funnel release gate](event-funnel-release-gate.md) — each publish pauses funnel workers until verified_release matches the live commit.
- [event_email has no tenant_id](event-email-no-tenant-column.md) — live table lacks it; harness fixtures adding it hid funnel confirmation/reminder failures.
