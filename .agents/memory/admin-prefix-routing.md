---
name: /admin prefix routing
description: Why a portal page whose address starts with "admin" renders blank.
---
The app router sends every path starting with `/admin` (case-insensitive, no trailing slash required) to the workspace-admin route table. A portal page named `Admin...` registered only in the portal routes therefore renders blank.

**How to apply:** do not name portal pages `Admin...`; a redirect or screen at such an address must be declared in the admin route table.
