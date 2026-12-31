---
name: Default-off role permissions
description: New roles can have a permission denied by a database trigger, including Super Admin.
---
A live database trigger on role insert adds `events.announcements` to every new role's exclusions (deliberate default-off).
A menu link or page for such a permission stays hidden even from Super Admin until an UPDATE removes the exclusion.
**How to apply:** when a seeded link or feature is invisible to the workspace owner, check the role's excluded features before the menu code.
