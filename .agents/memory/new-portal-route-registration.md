---
name: New portal routes
description: What a new fixed client route must not collide with and where it must be registered
---
A new fixed route takes precedence over tenant CMS pages with the same address, so choose a name tenants would not use for their own pages (generic names like a "getting started" page are likely).

**Why:** established tenants must not lose a public page when a product screen ships.

**How to apply:** reserve the route root as a page slug and list the screen in the package feature catalogue (regenerate its owner review document); both have source-contract tests.
