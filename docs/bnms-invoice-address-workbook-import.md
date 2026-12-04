# BNMS invoice-address workbook import

## Completed on 2026-12-04

The owner instructed a fresh import from the reattached workbook, without
requiring the former preview manifest. The approved selection was all complete
source addresses plus the 142 existing/partial-address rows, with no clearing
of stored values when a source cell is blank.

- Verified destination: `lvmzliemqnieeoruhkik` (DEST).
- Verified tenant: BNMS, `ff2df806-b321-4254-b651-3af11fccf1db`.
- Source SHA-256:
  `0c8d7bc81d7022d2a4399ddf211339d5b59c49c8974a7e1d12471e6e2a30f520`.
- The reattached workbook is byte-identical to the originally previewed source.

| Result | Count |
| --- | ---: |
| Workbook member rows validated | 1,979 |
| Complete source addresses | 1,900 |
| Existing/partial-address rows included | 142 |
| Incomplete rows within that existing-address cohort | 3 |
| Unique selected and verified members | **1,903** |
| New protected address rows inserted | **1,761** |
| Existing protected address rows updated | **142** |
| Other incomplete rows excluded and verified unchanged | **76** |
| Populated fields preserved because source cells were blank | **139** |
| Populated fields cleared | **0** |

The 142 existing-address rows overlap the complete-source cohort; they must
not be added to 1,900. The union is 1,903.

## Execution and verification

The import used the existing destination-only HTTPS REST connection, with
exact project hostname pinning and the existing destination service credential.
No credential values were printed or changed. Fresh complete bounded reads
verified every source identity, direct tenant ownership and protected address.
All reads required exact counts and rejected truncation.

Before writing, the runner compared every owner and address again with the
fresh local plan. Each existing-row update included all six exact before-values
as atomic compare-and-swap filters. Inserts used conflict-ignore semantics,
never conflict-update. The installed owner-validation trigger was independently
inspected: it locks the member and verifies the direct tenant on every write.
No concurrent write conflict or interrupted request was encountered.

This was not one cross-request database transaction. Each write was atomic,
with private create-only intent/result receipts. A final full read verified
all 1,903 selected addresses against the expected merged values, all 76 excluded
rows against their original values, and all 1,979 member ownership records.

The fresh plan, hash pin, before/after values and write/verification receipts are
retained in the restricted ignored directory
`generated-artifacts/bnms-address-import-20261204-fresh/`.
They contain personal address information and must not be committed or served
publicly.

No schema migrations, SOURCE changes, legacy-address changes, provider calls,
contact synchronization, historical invoice changes, emails or workflows ran.
The protected-address table's only non-internal trigger was the inspected owner
validation trigger.

## Safety and reruns

Do **not** rerun apply: the authorized import is already complete. The runner's
create-only apply-start receipt rejects a second apply against this plan.
Any future corrections need their own fresh comparison and approval.

Checks passed:

```sh
node --test scripts/bnms-invoice-address-import.test.mjs scripts/bnms-invoice-address-preview.test.mjs
```

All 19 tests passed, including no-clearing, incomplete-row selection, overlapping
cohorts, ownership rejection, exact compare-and-swap filters and the existing
preview's source validation and isolation checks.
