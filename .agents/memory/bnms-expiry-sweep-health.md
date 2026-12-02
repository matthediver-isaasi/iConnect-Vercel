---
name: BNMS annual expiry sweep health
description: Why BNMS post-grace role changes never happened, and how to audit the expiry sweep read-only.
---
The BNMS annual expiry sweep has never enforced anything (0 expiry journal rows as of 2026-12-02). Since 2026-10-14 every hourly run has thrown "Expiry policy missing" on imported rows that have no config, no snapshot, no assigned policy, and that do not match the attested expiry-only shape. Because the throw is tenant-level, the cursor never advances.

**Why:** A single row without a policy currently halts the tenant's whole expiry slice. Many reconstructed BNMS snapshots also have renewal_change_role=false. Approved expiry-only assignments are validated to change_role=false, so they only disable login and never assign CPD Guest.

**How to apply:** Before blaming policy or configuration for missing CPD Guest moves, check the BNMS scheduled_task_log errors and membership_renewal_cron_state.expiry. Member lifecycle tables and the guarded-expiry RPC are not installed on the live database. The MCP SQL helper is writable unless each query is prefixed with `set transaction read only;`. The pinned DEST pooler password is still rejected.
