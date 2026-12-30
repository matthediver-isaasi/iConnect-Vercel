---
name: Event funnel package gate
description: Funnel entitlement is enforced in two places, the app and a database booking guard.
---
Published funnels block standalone booking inside the database (record triggers call one SQL guard), so app-only gating cannot give "book as if no funnel".

**Why:** removing the package in the app alone left ordinary booking failing with "requires its source registration".

**How to apply:** the SQL package check mirrors the server package gate (master switch, billed tenants, plan and overrides). Change both together, and keep payment, status, cancel and recovery open.

The guard raises "Event not found" for a saved funnel offer whose event was deleted, so live probes must skip deleted events.
