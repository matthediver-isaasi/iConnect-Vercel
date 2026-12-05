---
name: PostgreSQL function-body comparison
description: Whitespace normalization when comparing live function bodies with reviewed migration text.
---
Normalize leading and trailing spaces, tabs and newlines consistently before comparing PostgreSQL `prosrc` with JavaScript-trimmed migration bodies.

**Why:** PostgreSQL's default `trim` removes spaces only, while JavaScript `trim()` also removes newlines. This can falsely report drift in an unchanged live writer and stop a guarded import.

**How to apply:** Use an explicit whitespace set for SQL `btrim` or perform both comparisons in the same runtime. Do not weaken comparisons inside the body or bypass a genuine mismatch.

When checking metadata preservation after `CREATE OR REPLACE FUNCTION`,
default-expression parse locations are not stable. Compare rendered argument
and default semantics separately from other catalog metadata.

**Why:** Recreating an otherwise identical function from `pg_get_functiondef`
reparses defaults and changes internal source locations. Comparing the raw
default-expression tree can incorrectly reject a safe, rolled-back repair.

**How to apply:** Keep strict checks for OID, owner, ACL, security, settings and
other metadata. Exclude only `proargdefaults` from a raw catalog comparison and
separately require unchanged `pg_get_function_arguments`; never ignore defaults
semantically or weaken the reviewed body fingerprint.
