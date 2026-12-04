---
name: BNMS invoice workbook import approval
description: Owner-approved subset and no-clearing rule for the December 2026 structured invoice-address workbook.
---

For the BNMS missing-invoice-address workbook reviewed on 2026-12-04, the owner approved importing all 142 existing/partial-address rows and all complete source addresses, counting overlaps only once. Do not clear existing values: blank source cells mean preserve the corresponding stored value. Other incomplete source rows remain outside this approval.

**Why:** After confirming the earlier work was preview-only, the owner explicitly requested: "Do not clear existing values, import the 142 partials and all the complete addresses please."

**How to apply:** Verify the original workbook and private reviewed manifest, derive the approved union from that snapshot, and revalidate live ownership and protected before-values before applying. Populated workbook values may replace reviewed populated fields; blanks must never clear them. This is authority for structured member invoicing addresses only, not provider contacts, legacy text, historical invoices, emails, or membership changes.
