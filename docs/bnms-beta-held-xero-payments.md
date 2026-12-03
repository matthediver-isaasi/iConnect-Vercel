# BNMS beta payments held from Xero — resolution record (3 Dec 2026)

The beta/pilot recovery posted 18 of 21 imported GoCardless collections to
Xero. This records how the remaining three were handled. All Xero checks
used the pinned BNMS Xero organisation (`3d57dce6-…`) and the approved
GoCardless-GBP bank account (`d115eacc-1fa7-476d-844e-d3d7f07f5db5`).

## Identity-review payments (one beta member, plan `dcc3bcbb-…`)

| Payment | Queue request | Charge date | Outcome |
| --- | --- | --- | --- |
| PM01XY7RJN3Z5YJ9N4P4DVWPWXM3 | 819143aa-a492-4e96-ab35-127381c7d998 | 2026-11-02 | INV-10176 (`30380bf0-…`), payment `e5e3fc40-…`, £13.00 |
| PM01Y0JCNXXS7VB9RFAGH3Z8474N | a16a699f-01de-4d0d-9c89-8644db95d3ef | 2026-12-01 | INV-10177 (`cf4482da-…`), payment `cc733298-…`, £13.00 |

- Cause: one Xero contact matched the member's name, but its email differed
  from the app's invoicing email, so the name-collision guard held both rows.
- Evidence: the only namesake contact (`20fe385b-c3a5-4d58-9014-784deb4216b6`)
  is the contact recorded in the member's beta release evidence and already
  held the October instalment from the same plan.
- Owner decision (3 Dec 2026, in chat): update that Xero contact's email to
  the app's invoicing email, then post. The email was changed at
  18:04:56Z with read-back verification; no other contact field was written.
- Posting: each row was released and claimed in one database statement and
  run by a local process using the current recovery code. The deployed code
  had not yet recognised the beta cohort at that point.
  - 2 Nov: the invoice POST timed out before read-back (`unknown`). Xero showed
    INV-10176. The row was adopted through the queue's discovery path, not
    re-posted.
  - 1 Dec: the first attempt stopped before any request (stage `pending`).
    Xero showed no invoice. The retry reused the same ledger claim.
- Verified in Xero afterwards: exactly one invoice per payment, status PAID,
  and one £13.00 AUTHORISED payment on the GoCardless bank. Queue rows are
  `complete`, the beta ledger rows are linked, and `gocardless_payments`
  shows `posted`.

## Uncertain payment (second beta member)

| Payment | Queue request | Charge date | Contact |
| --- | --- | --- | --- |
| PM01Y0JCNSAEF0RYCRGGYP3J8M3B | 7b3abb5a-c633-437d-82b7-2b17c1c1fede | 2026-12-01 | a7d87637-ffb5-4d60-b6eb-8b36972e62ce |

- Ledger claim created 2026-12-03 17:26:01Z, never linked; POST outcome unknown.
- Re-checked at 17:50Z, 18:25Z and 18:29Z. Checks covered all invoices for
  the contact (32, complete scan) and every invoice modified since
  2026-12-02 11:50Z (complete). No invoice references this payment. Positive
  control: the same scans found this member's other posted invoice
  (INV-10161).
- Owner decision (3 Dec 2026): **keep held and re-check later**. Nothing was
  re-posted. The row stays in `unknown`, so the queue only runs discovery
  for it. It is adopted automatically if Xero ever returns the invoice.
  Otherwise it needs a further owner decision, such as manual entry in Xero.
  There is deliberately no path that clears the claim and POSTs again.
