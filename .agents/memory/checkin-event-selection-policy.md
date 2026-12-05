---
name: Check-in event selection policy
description: Shared web/mobile event-picker date and past-event visibility decisions.
---

Past events are hidden by default, including name-search results, with an
explicit toggle to show them. Today’s Events, Show All Events, search, dates,
locations and ascending start-date order are required on web and in the separate
mobile app.

**Why:** The owner requested the same event-finding UX on both platforms, while
retaining explicit access to historical events rather than deleting them.

**How to apply:** Use local calendar days while the API has no event timezone.
An event is past only when its end day is before today (fallback to start).
Ending-today and ongoing multi-day events remain current. Unknown dates are not
evidence of being past. Keep server discovery complete; hiding is a picker
filter, not an attendance or print authorization rule.

Event selection and the selected event's check-in are separate views, with a
Back to Event List control. Do not stack the event cards above attendance.
Live scans must preserve attendee-search text, focus and filters.

**Why:** The owner found the combined page too long and reported that scans on
other devices interrupted an attendee search.

**How to apply:** Keep automatic data updates independent of operator-owned
input state; event selection, rather than a scan, is the boundary for resetting
the attendee view.
