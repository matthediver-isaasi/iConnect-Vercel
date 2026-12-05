---
name: Mobile delegate and desk access boundaries
description: Product scope for shared delegate login and staff-only check-in functionality.
---

The mobile app is intended to serve both event staff and ordinary delegates.
Lacking Check-In Desk access must not prevent an otherwise eligible delegate
from authenticating or accessing the Conference destination. Conference is
currently only a coming-soon placeholder; actual delegate features are outside
this initial access-control scope.

**Why:** The owner explicitly requested a shared login/destination structure
before introducing conference features, with staff administration unavailable
to ordinary delegates.

**How to apply:** Reuse existing iConnect authentication and Role Access, enforce
desk permission on the server as well as navigation, and reflect revocation
during existing sessions without requiring a native rebuild.
