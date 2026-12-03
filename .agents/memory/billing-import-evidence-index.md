# Billing, import, and evidence topics

- [PO reminder boundaries](po-reminder-amount-boundary.md) — audit fixes do not authorize historical operations; foreign currency must not be silently relabelled as pounds.

- [Xero invoice readback](xero-invoice-readback-projections.md) — list and by-ID projections differ; compare matching endpoints to avoid false financial-change alarms.

- [Xero optional-field searches](xero-optional-field-search.md) — null-guard string operations; rejected lookup never proves absence.
- [Accounting tax choices](accounting-tax-choice-policy.md) — connected selectors use provider codes, never platform VAT defaults.
- [Mixed-encoding CSV imports](mixed-encoding-csv-imports.md) — retain valid UTF-8 while decoding isolated Windows-1252 bytes.
- [Pinned import identity](pinned-import-identity-matching.md) — tolerant live-name matching must not alter historical identity hashes.
- [Long-running imports](long-running-pinned-imports.md) — resume compensated imports idempotently and require a zero-write replay.
- [Quote-backed membership accounting](quote-backed-membership-accounting.md) — paid quotes need independent invoice recovery.

- [Xero shared quotas](xero-shared-quota-boundary.md) — app-plus-organisation pauses, rollout approval and no automatic financial replay.

- [Accounting temporary failures](accounting-transient-retry-policy.md) — rate limits and transient failures do not consume genuine retry allowances.
- [Accounting diagnostic finalization](accounting-diagnostic-finalization.md) — note cleanup can fail after successful settlement; verify provider evidence before replaying finance.
- [Payment quote cache authority](payment-quote-cache-authority.md) — validation-changing answers belong in quote keys.
- [Catalogue tax-code authority](catalogue-tax-authority.md) — freeze provider tax identities; preserve legacy tax evidence.
- [New-member incentive evidence](new-member-incentive-evidence.md) — preserve original entitlement less usage, not current pricing.

- [Historical invoice storage](historical-invoice-storage-boundary.md) — BNMS imports are historical metadata, presented like invoices without operational financial effects.

- [csv_import_job history](csv-import-job-history.md) — import history writes are swallowed by try/catch so column drift fails silently; recording must fire on BOTH the SQL fast path and JS path, and the list must be tenant-filtered.
- [Member/org import pitfalls](member-import-pitfalls.md) — import SQL fast path silently drops non-core fields; preference_value column is `field_id`; emails must be stored lowercased or login shows "No Member Record".
- [Accounting provider dual invoice columns](accounting-provider-dual-columns.md) — QBO rows fill only accounting_invoice_id/number; queries filtering xero_* alone silently miss them; keep xero_invoice_id strictly Xero for API calls.
- [Pending-PO Xero reference heuristic](pending-po-reference-heuristic.md) — descriptive Xero References ('Training Fund top-up', 'Membership …') must be blacklisted or the PO report hides rows; PostgREST .or() fails on UPDATE.
- [BNMS renewal reconciliation](bnms-renewal-reconciliation.md) — review one exact class and twelve-month invoice window per Excel workbook; nominal-code evidence must be explicit.
- [Private report recovery](private-report-recovery.md) — exact historical attachment hashes prove report identity, not individual import writes; verify delivered bytes separately.
- [Accounting write readback reserve](accounting-write-readback-reserve.md) — financial POSTs start only with readback time left; POST-issued IDs are location evidence only.
- [Financial exception approvals](financial-exception-approvals.md) — manual follow-up permits only pinned exceptions, never settlement or a general financial-check bypass.
- [Financial exception evidence](financial-exception-evidence.md) — retain immutable full reviewed responses; a digest mismatch alone does not prove a financial change.
- [Payment report evidence](payment-report-evidence.md) — legacy pending payment mirrors may lack trustworthy mode/date evidence; retain strict checks and verify provider schedules instead.
- [Resource import audit evidence](resource-import-audit-evidence.md) — terminal execution IDs supersede proposal holds and URL-only matching; absence and execution failure are separate findings.
- [Event credit policy transitions](event-credit-policy-transitions.md) — paid recovery preserves original credits for verified compensation; visibility tests alone miss overcharges.
- [Financial dry-run boundaries](financial-dry-run-boundaries.md) — shared orchestration, no fabricated claim success, and transitive capability isolation are required for financial previews.
- [Shared accounting request queue](shared-accounting-request-queue.md) — Xero/QuickBooks recovery ownership, imported-agreement October scope, and safe retry boundaries.
- [Post-booking credit authority](post-booking-credit-authority.md) — refunds and credit notes need actual reversal evidence and durable linkage.
- [Annual membership value](annual-membership-value-semantics.md) — allocate net commitments by applied structure, not settlement or term dates.
- [Commercial sale invoice conversion](commercial-sale-invoice-conversion.md) — accepted quote snapshots own invoice arithmetic and provider claims.
- [Structured invoice addresses](structured-invoice-address-compatibility.md) — always send the invoice address to Xero (owner accepts that earlier invoices show the latest address); independent entity addresses.
- [Stripe membership invoice addresses](stripe-membership-invoice-addresses.md) — immutable payment-time evidence; missing snapshots fail closed.
- [Event invoice recovery](event-invoice-recovery-authority.md) — purchaser authority, immutable checkout evidence and repair boundaries.
- [Accounting recovery boundaries](accounting-recovery-boundaries.md) — recurring import authority, JSON negotiation, and pre-request budgets versus uncertain writes.