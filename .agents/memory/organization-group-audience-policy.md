---
name: Organisation Group audience semantics
description: Effective-group authority and empty/negative audience rules.
---

For Communications audience filters, use an Organisation's group whenever the
member has an Organisation. Direct group assignment applies only without an
Organisation; do not fall back when the Organisation has no group.

Members without an existing tenant-owned effective group never match a group
predicate, even a negative or empty one. An existing group's missing value is
empty; negative comparison follows existing preference-value semantics, which
requires a stored non-null value.

**Why:** These are the approved targeting boundaries, not permission to include
unaffiliated members or target secondary organisations. Member Group JSON fields
are a separate system.

**How to apply:** Preserve these semantics across preview, counts and resumable
preparation. Live BNMS configuration verification is read-only; never alter
fields, assignments, lists or consent to test this feature.

## Member directory publication

Organisation Group is opt-in separately for member cards and member details.
Existing tenant settings without a saved value must not start publishing it.
The same primary-organisation precedence applies to directory presentation:
an organisation with no group never authorizes showing a stale direct member group.

**Why:** The owner explicitly required existing directories to remain unchanged
and public/guest responses to withhold group data unless enabled.

**How to apply:** Treat each surface's visibility as publication authority;
card-only member-group lists use the card setting, while detail reads use the
detail setting. Ordering and CRM assignment do not authorize publication.
