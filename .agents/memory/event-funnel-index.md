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
- [Event funnel membership stage](event-funnel-membership-stage.md) — offered, one-free-period eligibility for org and individual tiers; admin picks individual recipient; cancellation withdraws unused.
- [Event funnel groups, links and cart](event-funnel-groups-links.md) — collections, SQL link scoping; cart removals are confirmed skips that release dependants.
- [Event funnel discount codes](event-funnel-discount-codes.md) / [invoice email](event-funnel-invoice-email.md) — source-event codes fail-closed; one collated email, never auto-resent.
- [Checkout payment options](event-funnel-payment-options.md) — per-checkout invoice-to/card-invoice-to customer kinds; omitted = all, empty = method off; server-enforced.
- [Complex multi-ticket policy](event-funnel-duplicate-attendee.md) — distinct day/track tickets may share an attendee; preserve booking identity and separate live recovery approval.
- [Step and checkout loading](event-funnel-loading-policy.md) — reveal complete steps once; dim during booking, never while waiting on invoices.
- [Event deletion with shared checkouts](event-funnel-event-deletion.md) — one allocation-aware op per checkout, pending reusable requests, guard-allowed detach, admins only.
- [Funnel package gate](event-funnel-package-gate.md) — app and database guard must agree; commitments stay open.
