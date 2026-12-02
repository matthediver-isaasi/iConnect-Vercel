---
name: Event funnel checkout payment options
description: Rules for per-checkout restrictions on who a member may bill (invoice-to / card-invoice-to) in event funnels.
---
Each `checkout` / `checkout_stage` node may restrict which invoice customer kinds (member, organisation, organisation group) a signed-in member may pick for Pay by Invoice and for card payment.
- Omitted list = all kinds (pre-existing funnels unchanged); empty list = that method is off at that checkout; both empty is invalid.
- Guests (public Invoice/PO, guest card) are unaffected — they have no customer choice.
- A method with no permitted customer for the member is withdrawn from the summary; prepare/quote reject disallowed method+customer combinations.

**Why:** BNMS wants organisations to pay for the main conference but attendees to pay for extras (dinner, after party) themselves. The UI alone is not authority.
**How to apply:** any new checkout path or payment method must consult the active checkout node's settings server-side.
