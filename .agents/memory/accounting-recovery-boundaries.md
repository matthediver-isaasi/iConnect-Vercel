---
name: Accounting recovery boundaries
description: Recurring imported collection authority and preparation versus uncertain financial writes.
---
Imported membership provenance persists into subsequent monthly collections; it is not a one-month recovery authorization.

**Why:** November settled collections were held by an October-only bridge, even though the canonical alpha/manual ownership RPCs already authorize subsequent released collections. This does not authorize other import cohorts without equivalent ownership protections.

**How to apply:** Keep canonical collection and legacy-writer ownership checks. Do not remove the protections for existing operation claims or uncertain financial outcomes merely to widen calendar eligibility. Existing-invoice payment allocation is a separate path, not authority to create another invoice.

Xero may return XML for reads unless JSON is explicitly requested.

**Why:** Successful provider reads can otherwise fail JSON parsing and be placed in permanent review rather than cooldown retry. Cooldown expiry does not release review records.

**How to apply:** Explicitly negotiate JSON in preparation reads as well as financial transport. Preserve safe, non-sensitive error codes so manual review does not conceal the actual cause.

Xero reference equality searches can return no results for existing multiline references; Reference.Contains is not a supported replacement on these endpoints.

**Why:** Live invoice recovery missed an existing, exactly matching invoice until it was queried by contact instead.

**How to apply:** Scan invoices by contact and payments by invoice, paginate completely within bounded limits, then compare the full frozen reference and marker locally. Preserve uniqueness checks and exact-ID validation; absence never authorizes repeating an uncertain write.

Pre-request budget refusal is different from post-write readback failure.

**Why:** A worker can exhaust its budget between invoicing and payment allocation. An unsent request is retryable, but successful POST followed by failed readback remains uncertain.

**How to apply:** Preserve the provider adapter's override of definitelyNotWritten after POST. Never reissue an unknown financial operation merely because a subsequent discovery read found nothing.

Same-organisation reconnection needs explicit, request-scoped approval.

**Why:** Reconnecting Xero can replace its local connection record while retaining the same Xero organisation. Existing accounting requests deliberately pin the previous connection. Silently accepting any replacement would defeat that protection.

**How to apply:** Keep original queue authority and financial evidence immutable. Use operator-approved, revocable mappings for exact request/tenant/provider/company/old/new connection tuples, checked again after credential refresh. Application roles may read approvals but must not create them. Reconnection approval is not permission to repeat an uncertain financial write.

Missing recovery manifests may be reconstructed read-only, but the reconstructed candidate IDs require explicit owner approval before release.

**Why:** A paused run's progress log records completed attempts, not every originally eligible request. Matching totals and exclusions support reconstruction but do not independently establish historical authorization.

**How to apply:** Keep the original progress evidence and a separate private, hash-pinned candidate manifest. Validate each candidate's immutable snapshot and current state before releasing it; never widen a recovery run by rerunning an unbounded eligibility query.

The shared Xero limiter's own refusal ("Shared Xero rate-limit pause", JSON 429) means no request was sent, but the legacy GoCardless writer still records it as `failed`, which the queue freezes as an uncertain legacy write.

**Why:** The 1 Dec 2026 BNMS collection burst left ~200 never-sent invoices held in review. Xero scan confirmed none existed, while two other held payments did already have unlinked Xero invoices — so holds stay valuable.

**How to apply:** Only the pause at pre-claim steps (bank validation, exact-contact lookup) is release-eligible; never invoice-create errors, `posting` rows or rows with an operation claim. Scan Xero invoices (summaryOnly, If-Modified-Since) and match references before any release.

The tenant-wide GoCardless bank setting is captured into each queued payment when it is queued; changing the setting never repairs rows already queued (they need an explicit, approved snapshot correction). Imported BNMS cohorts instead use the approved bank in their migration snapshot (Xero "GoCardless-GBP", which has no account code — Xero bank settings therefore accept code, exact name or AccountID), so only existing-invoice payment jobs and non-imported members depend on the tenant setting.

**Why:** In Dec 2026 the owner thought the schedule nominal code was the bank setting. It isn't: the nominal code is income, and the bank is where the money is received.

BNMS beta (`bnms_beta_approved_existing_bank`) and pilot-evidence cohorts have no legacy pre-POST claim, so their ownership rule is different: an immutable, operator-inserted per-payment clearance recording a complete Xero reference scan taken AFTER the queue request was created, plus a single-owner non-reclaimable ledger shared by both cohorts.

**Why:** Once a payment is queued, the legacy writer resumes the queue request instead of writing, so only a post-queue scan covers every earlier legacy attempt. Absence of a claim alone proves nothing for these cohorts.

**How to apply:** Never add these cohorts to the alpha/manual ledgers. Only the bank-validation throttle (not exact-contact) counts as a pre-invoice stop for them. Clearance rows need separate owner approval of the scan; the app has no write path for them. Positive-control the scan against already-posted payments.

A pending preparation stage or missing frozen bank setting does not prove that Xero has no payment.

**Why:** Read-only verification found authorised payments on the intended bank account even while their local accounting requests remained blocked in preparation.

**How to apply:** Before correcting a bank snapshot or releasing an existing-invoice request, verify the invoice and its payment IDs, collection reference, amount and bank directly in Xero. Adopt confirmed existing records through the audited recovery path rather than posting them again. Already-settled operations can retain their original missing bank snapshot and original connection: record a non-postable reconciliation receipt instead of reconstructing POST envelopes or rebinding the request.

The deployed accounting cron also claims queue rows. If a local recovery process dies mid-run, the cron picks the row up once the 120s lease expires, and its outcome can differ from the local run's (in Dec 2026 it parked a row in review with ACCOUNTING_BINDING_OR_ADAPTER_UNAVAILABLE).

**Why:** During the Dec 2026 BNMS 96-failure recovery, a crashed local run and the cron finished stages of the same request one after the other.

**How to apply:** Run one row at a time. After any crash, re-read the row's stage statuses and check Xero by exact ID before releasing the row again. Only a stage still at `pending` (never reached `writing`) proves nothing was sent.

A Xero 429 on the alpha exact-contact GET is also pre-claim and release-eligible (owner approved 2026-12-03). A later "Alpha exact Xero contact is inactive or ownership/email changed" error is a genuine contact review, not a throttle: never bypass it.

Local release runs must take the queue claim only after the Node process has finished importing (about 15-40s).

**Why:** The queue lease is 120s and every provider call needs 35s of lease left; claiming before a slow cold start made preparation fail with lease/budget errors. The 45s per-run budget also often expires right after the invoice POST, giving ACCOUNTING_WRITE_OUTCOME_UNKNOWN even when Xero created the invoice.

**How to apply:** Warm the process, then claim. Resolve an unknown invoice stage only through the queue's discovery path (it found and adopted the invoice in every case on 2026-12-03). If discovery finds nothing, hold the row for owner review; never reissue the POST.

Beta/pilot clearance is required for EVERY queued beta/pilot collection, including fresh monthly ones with no legacy attempt. After the recovery code reaches production, each new collection is held with GC_IMPORTED_CLEARANCE_REQUIRED until an owner-approved post-queue Xero scan clearance row exists; it never posts unattended.

**Why:** The approved design treats absence of a legacy claim as proof of nothing for these cohorts. Relaxing it for "fresh" rows (no legacyWriteUncertain) is a separate owner decision, not implied by the deployment request.

**How to apply:** Production Vercel deploys have come from funnel branches (not `main`); check the active production deployment's commit contains the recovery code before claiming the live cron stopped parking rows as GC_IMPORTED_RECOVERY_OUT_OF_SCOPE. Task agents cannot deploy; rollout needs the owner.

Beta/pilot rows must be run locally until the deployed worker recognises the beta cohort. The deployed cron claims a released row within about a minute and parks it with GC_IMPORTED_RECOVERY_OUT_OF_SCOPE before any provider write.

**Why:** On 2026-12-03 two releases lost the race to the cron. Polling for `pending` was too slow. A detached `nohup` child also died when the shell call returned.

**How to apply:** Start the warmed local runner as a managed background task. Then, in ONE database statement, release (or set `next_attempt_at=now()`) and call `accounting_request_claim(id)`, and pass the returned row to the runner as its first claim. Supabase MCP SQL accepted these queue writes; the service role can only SELECT the queue.

A name-collision identity hold (XERO_CONTACT_IDENTITY_REVIEW_REQUIRED) on a beta member is resolved by the owner choosing a contact. Aligning that Xero contact's email with the app's invoicing email (owner-approved, read back) lets the normal resolver pick it. Cross-check the chosen contact against the contactId in the member's beta release evidence.
