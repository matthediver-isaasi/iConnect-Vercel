---
name: /admin prefix routing
description: Which addresses go to the workspace-admin route table rather than the portal.
---
Only `/admin`, `/admin/...` and explicitly named retired addresses reach the workspace-admin route table; other addresses that merely start with "admin" belong to the portal.

**How to apply:** a route declared in the admin table outside `/admin/` must also be named in the admin-page test, or it never matches.
