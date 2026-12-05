# Final funnel invoice investigation

## Read-only production evidence

Observed on 2026-12-05 at 12:30 UTC in the verified destination Supabase
project `lvmzliemqnieeoruhkik`. No live orders, invoices, leases, bookings,
provider settings or emails were changed.

Funnel: `73e93fa4-7fea-4c83-bc90-5274b707c1f8`.
Journey: `7b2e571d-636f-4afb-ace1-e72cffb56d4a`.

| Evidence | Explicit checkout | Final checkout |
| --- | --- | --- |
| Order | `68d1e590-9d61-4741-a3a7-dcb4c83445ef` | `9ee58de7-009c-4a0f-b538-3a535511c4f3` |
| Created, UTC | 12:11:41 | 12:13:46 |
| Stage | `9ccecefc-fe4b-4539-b851-5d539b4dc14c` | none |
| Order state / payment method | confirmed / account | confirmed / account |
| Frozen payable minor units | 29600 | 27000 |
| Frozen lines / bookings | 2 / 2 | 2 / 2 |
| Invoice preparation | saved, pending instructions | saved, pending instructions |
| Invoice work | complete, invoice ID recorded | needs_review, no invoice ID recorded |
| Invoice delivery | delivered, 2 attempts | needs_review, 3 attempts |
| Combined email journal | delivered | no row |

Both orders used consolidated invoices. Their frozen node sets are disjoint.
Both captured an organisation customer and address, with the same accounting
connection. This does **not** imply they are the same billing customer.
Private customer data was neither exported nor placed in this report.

The final work row records `invoice_creation_ambiguous`, with an invoice write
fence at 12:14:52 UTC. Its preparation was successful; this is not a blocked
browser submission, an allocation-key collision, or a failure to enqueue work.
The shared recovery algorithm refuses another creation after a started write
when no matching invoice can be discovered. That refusal is intentional.

**Limit of this evidence:** the write fence covers contact preparation writes as
well as invoice submission. It does not prove that an invoice POST reached Xero.
The retained reason identifies the later reconciliation boundary, not the
original transport/provider failure. No Xero reads or writes, historical runtime
log capture, email sends or recovery retries were performed in this task.
The owner's report of no invoice in Xero has not been independently verified.

## Code changes and verification

No accounting writer changes or clearing of safety fences were warranted by the
live evidence. The normal sequential checkout path succeeds in isolation.
The extended regression additionally exposed an ambiguous-preparation recovery
gap: an owned summary recovered the order but left its browser attempt as the
ID-less `preparing` marker. Recovery now binds that marker to the verified order
and rejects a later summary naming a different order. Existing submitted and
uncertain payment fences remain unchanged. This is a reproduced safety fix,
not a claim that it caused the live provider failure.

The invoice panel now bounds network waits and both invoice/email polling,
validates status responses, distinguishes delayed work and review-required
outcomes, and offers read-only rechecking without preparing or sending anything.
Unknown email outcomes never promise a new send. A different order gets its own
polling window. Initial loading is explicitly a status check, not claimed work.

Regression coverage:

- One mounted browser journey completes the explicit checkout, advances to a
  different customer and amount, recovers an ambiguous final preparation response,
  reloads, recovers unavailable invoice status, and waits for delayed delivery.
  Exactly two prepares occur; both original attempt records remain order-bound.
- The disposable PostgreSQL staged-checkout scenario exercises real preparation,
  queue claims, Xero request/response validation, issued-invoice evidence,
  owned downloads and combined-email journals using stubbed external transport.
  It issues exactly two invoices and sends one collated email per order, with
  different frozen customers, amounts and items. Replays do not resend or reissue.
  Earlier order, booking, invoice and email records remain byte-equivalent.
- A started-write/no-matching-invoice fixture reproduces the live review boundary
  and verifies no replacement invoice or email is created.
- Existing checkout, recovery, invoice, ownership, journey and leave-guard suites
  are included in verification. Two old QuickBooks fixtures needed headroom above
  the shared queue's existing 20-second write-start minimum; production budgets
  were not changed.

The application workflow starts, but the ordinary local preview reports
“Tenant not found”: its configured legacy database lacks the tenant table.
The checkout UI was verified with isolated browser fixtures, not a signed-in
production purchase. No database configuration was changed to work around this.

## Remaining operational boundary

This change does **not** issue the affected live invoice or prove a public rollout.
The existing final order remains in review. Do not clear its write fence, submit
another checkout, create a replacement invoice, or resend an uncertain email.

With separate approval, an operator can reconcile this exact order against Xero
and retained provider/runtime evidence, using its frozen company, customer,
date, amounts, lines and operation identity. If an invoice exists, any linkage
repair needs its own reviewed authorization. If absence is established, any
controlled financial retry also needs explicit approval. Neither is authorized
by this task. No migration is required by the code changes.
