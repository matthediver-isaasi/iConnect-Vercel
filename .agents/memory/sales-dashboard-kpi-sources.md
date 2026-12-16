---
name: Sales dashboard KPI sources
description: Which records and version rules feed the two dashboard KPI rows vs the outstanding-proposals list.
---
Opportunity KPI cards (Open/Weighted/Won/Lost) and the four configurable Pipeline stages cards use opportunity net projections (non-archived opportunities, per-currency totals, unavailable evidence never zero). Backend summary fields still retain proposal-status totals (`quote.current_version`, sale forces Converted) for compatibility, while the Outstanding proposals list below intentionally uses the latest *immutable* version.
**Why:** owner-approved split so opportunity/stage cards never mix sales and proposal evidence; the list was out of scope.
**How to apply:** don't "fix" the list/summary disagreement without approval; archived records are excluded from every card, and unavailable net evidence makes a card unavailable, never zero.
