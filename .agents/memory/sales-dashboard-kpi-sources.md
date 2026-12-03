---
name: Sales dashboard KPI sources
description: Which records and version rules feed the two dashboard KPI rows vs the outstanding-proposals list.
---
Opportunity KPI cards (Open/Weighted/Won/Lost) use only opportunity net projections; proposal KPI cards (Issued/Sent/Accepted/Converted) use only proposal values, one card per proposal by the status of `quote.current_version` (a recorded sale forces Converted). The Outstanding proposals list below intentionally still uses the latest *immutable* version, so a proposal with a newer draft revision can appear in the list but in no KPI card.
**Why:** owner-approved split so the cards never mix sales and proposal evidence; the list was out of scope.
**How to apply:** don't "fix" the list/card disagreement without approval; archived records are excluded from every card, and unavailable net evidence makes a card unavailable, never zero.
