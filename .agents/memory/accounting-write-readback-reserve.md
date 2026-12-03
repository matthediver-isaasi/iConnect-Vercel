---
name: Accounting write readback reserve
description: Why queued Xero/QBO financial POSTs need a time reserve for readback, and how a POST-issued ID is kept when readback is cut off.
---
A queued financial POST may only start when its exact-ID readback (and BNMS ledger linking) still fits in the same run; the POST's own timeout must not consume that reserve. Discovery of earlier unknown writes is exempt from the threshold.

**Why:** most BNMS recovery releases ran out of the 45s request budget straight after the invoice POST, journalling ACCOUNTING_WRITE_OUTCOME_UNKNOWN for invoices Xero had created; reference discovery then sometimes found nothing and left a payment held.

**How to apply:** when changing request budgets, adapter timeouts or adding stages, keep "time left at POST start ≥ min transport + readback reserve". A POST-issued ID attached to a failed readback is location evidence only — link it to a claim ledger for later exact-ID readback, never treat it as a verified result.
