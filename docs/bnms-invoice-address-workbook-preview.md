# BNMS invoice-address workbook preview

**Subsequent approved import:** The owner later requested a fresh comparison and
no-clearing import from the reattached spreadsheet. That import is complete;
see [the import result](bnms-invoice-address-workbook-import.md). The preview
results and holds below describe the earlier read-only task, not the current
import status.

## Status: live preview completed; all proposed changes await approval

The new workbook-only runner is independent of the historical Xero audit. It
has **no apply mode**. Accepting this work does not authorise any live update.
Do not run the old audit's discovery or apply commands for this workbook.

The live snapshot was captured at **2026-12-04 10:16:17.165 UTC** against DEST
project `lvmzliemqnieeoruhkik`, BNMS tenant
`ff2df806-b321-4254-b651-3af11fccf1db` (name `BNMS`, slug `bnms`).
All 1,979 IDs matched direct BNMS owners across ten bounded batches (nine of 200,
one of 179), independently reconciled against exact counts.

| Mutually exclusive outcome | Rows |
| --- | ---: |
| Prospective structured-address addition | 1,837 |
| Existing/partial structured-address replacement | 142 |
| Unchanged | 0 |
| Blocked | 0 |
| **Total** | **1,979** |

Overlapping review flags:

- **79** incomplete addresses.
- **1,416** primary CPD Guests; retained for explicit approval, not excluded.
- **127** rows would clear **139** existing field values.
- **232** value-to-value and **9,809** blank-to-value field changes.
- **1,561** rows carry one or more review flags.
- Zero unmatched IDs, non-BNMS owners, indirect-only owners, ambiguous owners or
  invalid rows. No secondary tenant-role assignment table is installed; catalog
  evidence is retained. The four other member/role relations discovered are
  invitations, historical actions, dated override evidence or Sales roles, not
  simultaneous tenant-role assignments.

All additions, replacements, clears and addresses for flagged cohorts remain **on hold**.
These are prospective comparisons, not imported or authorised changes.

### Connection method and deviation from the initial plan

Two pinned `DEST_DATABASE_URL` attempts rejected authentication (`28P01`) before
member/address reads. The owner clarified that the password had not changed and
directed use of `replit.md`. That file documents the existing pooler issue and
the same-project Supabase access route.

The final capture used the **existing Supabase managed SQL connection explicitly
pinned to the same DEST project**, not SOURCE, rather than the unavailable raw
pooler connection. A preliminary transaction confirmed TLS, `read_only=on` and
`isolation=repeatable read`. The final capture independently returned the same
settings inside one explicit `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY`
transaction containing every bounded SELECT and ending in `ROLLBACK`.
No schema/RPC installation or REST-based approximation of snapshot isolation
was used. The runner validated every returned result against its closed
statement vocabulary before producing the report.

### Verified source-only results

- Source: `attached_assets/BNMS_Missing_Invoice_Address_Import_1796377096551.xlsx`
- SHA-256: `0c8d7bc81d7022d2a4399ddf211339d5b59c49c8974a7e1d12471e6e2a30f520`
- One sheet, `Import`, with the exact seven expected headers.
- 1,979 source rows, 1,979 unique valid UUIDs.
- Zero formulas, nonliteral cells, duplicate IDs or shared address-validator
  errors.
- Blank components: line 1 **0**, line 2 **1,004**, city **51**, country **4**,
  region **340**, postal code **34**.
- **79** rows lack one or more of line 1, city, country or postal code. This is
  a review definition, not a claim that every country requires a postal code.
  Line 2 and region are optional. No missing values were invented.

The source is untracked and now explicitly excluded from both Git and
deployment. Neither the matching path nor the exact source Git blob was found
in locally reachable history. Each run repeats both checks across local refs.
Neither check certifies remote/hidden checkpoints, backups or unreachable
objects purged; no shared history has been rewritten.

No database, legacy address, provider contact, invoice, payment, email or workflow
changes occurred. Only destination database access, public CA retrieval and the
existing Supabase management connection were used; no accounting providers were
called.

## Reproducing a preview

Prefer the pinned raw SQL connection when available. Never print its value,
replace it with SOURCE/DEV credentials or disable TLS verification. When the
known pooler authentication problem prevents raw SQL, the existing same-project
managed connection supports the verified transaction method described above.

Run the isolated tests, then use a new, never-before-used output directory:

```sh
node --test scripts/bnms-invoice-address-preview.test.mjs
node scripts/preview-bnms-invoice-address-workbook.mjs \
  generated-artifacts/bnms-invoice-preview-<unique-run>
```

For managed capture, run the runner with `--managed-prepare <dir>`. Execute only
its generated, pinned SQL through the installed Supabase SQL connection against
the request's verified DEST project. Keep the returned JSON rows and a receipt
of request/result hashes in the same restricted directory; never print member
results. Run `--managed-finish <dir>` to revalidate the closed request, returned
transaction settings, live schema and complete result set before exporting.
The finish operation is offline and cannot run SQL.

Failed-run evidence is retained create-only; do not overwrite or delete it to
force a retry. Errors are recorded only in restricted evidence, never printed
with member details.

## Mapping and comparisons

| Source header | Meaning |
| --- | --- |
| `member_id` | Existing identity only; never an update |
| `Invoice address line 1` | `invoicing_address_line1` |
| `Invoice address line 2` | `invoicing_address_line2` |
| `Invoice city` | `invoicing_city` |
| `Invoice country` | `invoicing_country` |
| `Invoice county/state` | `invoicing_region` |
| `Invoice post/zip code` | `invoicing_postal_code` |

Only the protected `invoicing_address_private` structured fields are read for
comparison. Legacy text and general member/organisation addresses are not read,
parsed or inherited. Comparisons preserve case, punctuation, field boundaries
and whitespace; null and empty string alone are equivalent blanks.

Primary outcomes are mutually exclusive: **prospective addition**, **changed
existing address**, **unchanged**, **blocked**. Incomplete-address, role/cohort
and clearing flags overlap these outcomes and must not be added to the primary
outcome total.

Any populated existing component makes a differing address an existing-address
replacement, even if only one existing component is populated. Each difference
is separately labelled blank-to-value, value-to-value, value-to-blank, or
blank-representation. All proposed changes remain on hold; replacements and
clears have additional explicit approval flags.

Unmatched IDs, non-BNMS owners, indirect-only tenancy, ambiguous ownership,
inconsistent address ownership and invalid data are blocked. Primary and
secondary CPD Guest assignments and other role/status concerns are retained as
explicit review flags, never silently excluded under the older audit policy.
Unrecognised secondary-role schemas stop capture rather than create false
eligibility.

## Read-only and evidence contract

- Verified-TLS connection uses the existing project-pinned DEST helper or the
  explicitly recorded same-project managed transaction.
- `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY`, verified session settings,
  and unconditional `ROLLBACK`; no commit or mutation statement exists.
- Named SQL allowlist rejects arbitrary SQL/functions before dispatch.
- Reads identify the live BNMS tenant by ID, name and slug; verify the protected
  schema, forced RLS and absence of browser-role table/column read grants.
- Source UUIDs are resolved globally in bounded batches of 200, not filtered
  to BNMS prematurely. Independent exact counts reconcile each member batch;
  direct SQL avoids REST row caps. Missing IDs remain explicit blocked rows.
- No application, historical audit, accounting provider, workflow or email
  modules are imported. HTTP permits only the public Supabase CA download and
  is disabled once a direct SQL connection is established. The managed bridge
  uses only the installed destination SQL integration; the finish step is local.
- Each run creates a 0700 directory; evidence files are initially 0600 and
  locked to 0400 after creation. Source, snapshot, manifest, workbook and
  reconciliation stay beneath ignored `generated-artifacts/`.
- The create-only manifest captures source/snapshot hashes, UTC capture time,
  verified project/tenant, full before/proposed rows and ownership/role
  evidence. Its SHA-256 pins the exact bytes, not a mutable workbook.
- Spreadsheet address evidence uses JSON literal text: `null`, `""`, `"text"`.
  This preserves blank versus populated values and prevents formula injection.
  The workbook is reopened and every row/value reconciled; formulas and
  hyperlink cells are rejected.
- Only a successful report should be delivered using private project
  attachments, never public assets or an unauthenticated application route.
  Ignored files do not move through Git merges; register the actual report
  bytes for private delivery before claiming delivery complete.

## Private evidence and required approval gate

The final private report is `BNMS-invoice-address-preview-review.xlsx` in the restricted run
directory. It contains Summary, All source rows and Field changes sheets.
The source, raw capture, snapshot, exact review manifest and reconciliation
are retained separately in the same ignored directory.

Review-manifest SHA-256:
`4621f2e675a88f783fa3ed1413459b991dde1a24eea9a0d62a61ed0fe7e61021`

Snapshot SHA-256:
`7bdbfc2dfbeb77762e459cc465b442c8aad5c7a6e9a7cdaaae4f0b1b51c31938`

Final workbook SHA-256:
`af3a1b883f7c2e067d2038f37543fc73aa8d344c0abe42b2c3e4dab33d211e39`

Fourteen isolated synthetic tests passed. The final workbook was reopened and
every before/proposed cell reconciled to the manifest; no formulas or hyperlink
cells were emitted. Source and all run evidence remain excluded from Git and
deployment.

Deliver the private row-level workbook and aggregate counts and request approval
for the exact selected source rows/fields against this manifest. Incomplete
addresses, CPD Guest/other review cohorts, existing-address replacements and
clears require explicit decisions. A later separately authorised apply must
revalidate identities, direct tenancy, roles and every protected before-value
against the reviewed snapshot. Any drift requires a new preview; prior audit
approvals cannot be reused.
