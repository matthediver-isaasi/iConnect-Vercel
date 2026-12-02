---
name: Display-name copy blocks on BNMS membership forms
description: Causes of "A selected record name is still loading or is no longer available" on BNMS renew/join forms, blocking card payment.
---
The message comes from the pre-submit check (also run before membership payment starts, so no charge is taken). It fires when a display-name copy rule's target text doesn't equal the selected record's authorised label.

Confirmed cause (Dec 2026, Former member re-joining): the "… join for existing member" form copies have TWO rules writing "Organisation for submission": a display-name copy of the hospital, and a later `prefill core.name` rule. Those copies use prefill_source=member, and the member has no `name` column, so the prefill rule keeps restoring the original blank and permanently overrides the hospital name. Public join forms are fine because prefill_source=form_field (the hospital field).

Secondary risk: affiliation-managed fields on renew forms keep values outside the filtered hospital list (wrong group, blank/unlisted organisation_type). The label is then unavailable.

**How to apply:** when this message is reported, first check which form the member was routed to (Former role → existing-member join copy) and look for multiple set_value actions on the same target before blaming loading or data.
