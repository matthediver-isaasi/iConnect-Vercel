---
name: Event funnel topic index
description: Pointers to event funnel purchase policy, release gating and event_email schema pitfalls.
---
- [Event funnel purchase policy](event-funnel-policy.md) — same-checkout prerequisites, event-owned registrations, fixed expiry and separate live-operation approval.
- [Event funnel release gate](event-funnel-release-gate.md) — each publish pauses funnel workers until verified_release matches the live commit.
- [event_email has no tenant_id](event-email-no-tenant-column.md) — live table lacks it; harness fixtures adding it hid funnel confirmation/reminder failures.
- [Event funnel step blocks](event-funnel-step-blocks.md) — authoring-only; republish never uses drafts; confirm affected funnels from a fresh read.
- [Funnel release adoption](funnel-release-adoption.md) — production funnel workers auto-adopt new commits; manual re-verify only when workers off or schema incomplete.
- [Funnel staged checkout policy](event-funnel-staged-checkout.md) — mid-journey checkouts: paid stages stand, same-journey prereqs count, fresh timer, per-checkout emails.
