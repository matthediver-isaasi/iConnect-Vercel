---
name: Affiliation-prefilled fields vs display-name copy
description: Why BNMS renewal forms can block payment with "A selected record name is still loading or is no longer available".
---
Affiliation-managed form fields (member's current hospital / trust / overseas org) keep their prefilled value even when it is not in the dropdown's authorised option list. Display-name copy rules only take labels from that list (never by ID), so a preserved-but-unlisted value blocks submit AND the pre-payment check with "A selected record name is still loading or is no longer available".

**Why:** On BNMS renew forms the hospital list is filtered by organisation_type and by the selected trust/group. Prefilled group = member.organization_group_id first, else the organisation's group, so a member whose own group differs from their hospital's group, or whose hospital has a blank/unlisted type (e.g. "University"), gets an unavailable label.

**How to apply:** For a reported case, compare the member's organisation type and group with the form's hospital org_filter and the prefilled group before suspecting loading/timing. Fixing it in code (e.g. a snapshot-authorised label for managed fields) is a policy choice. Get approval first.
