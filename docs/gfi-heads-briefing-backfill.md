# GFI Heads briefing: one-time correction

Applied and independently replay-checked on 2026-11-23 against the documented
live Supabase destination `lvmzliemqnieeoruhkik`.

## Exact scope

- Tenant: Graduate Futures Institute (`fd82da65-aab7-4a5c-85b8-b2febeb2003d`).
- Category: Heads briefing (`b5a43d92-04f3-4e83-a0e5-fce00c678552`), active,
  member-enabled, with exactly one applicable role.
- Role: Head of Service (`561682bb-57f2-4a61-89aa-c3c201692923`).
- The separate Head of Service with AI role was excluded (one member).

## Reconciled totals

| Measure | Before | After |
| --- | ---: | ---: |
| Head of Service population | 245 | 245 |
| Login-enabled, active role holders | 193 | 193 |
| Positive Heads briefing preferences in role | 3 | 192 |
| Missing preferences in role | 241 | 52 |
| Explicit negative Heads briefing preferences | 1 | 1 |
| Global member opt-outs in role | 0 | 0 |
| Applicable category ledger suppression | 1 | 1 |
| Applicable global ledger suppression | 0 | 0 |
| Disabled members excluded | 52 | 52 |
| Other inactive/paused/cancelled exclusions | 0 | 0 |
| Invalid email exclusions | 0 | 0 |
| Historical-address ledger rows linked to cohort | 0 | 0 |
| Displayed category member count | 3 | 192 |

**189 missing positive preferences were inserted.** The one category ledger
suppression belongs to the same member as the explicit negative preference:
these are overlapping evidence, not two excluded members. Other-category
unsubscribe records were also preserved.

## Verification and safeguards

1. Read-only live project, tenant, role, category, preference and ledger preflight.
2. Full transaction rehearsal inserted 189 rows and verified preservation, then
   rolled back. No durable subscriptions were changed by the rehearsal.
3. The identical transaction was committed explicitly, returning exactly 189
   inserted preference IDs and member IDs for the private audit.
4. A separate post-commit rollback rehearsal returned **zero additions**, with
   the displayed count remaining 192.
5. Existing tenant preference rows and the entire tenant unsubscribe ledger
   were compared exactly before/after. All tenant member records were compared
   by ordered full-row fingerprint. They remained unchanged.
6. The displayed total uses the existing explicit-positive, active-member,
   global-opt-out count semantics, not a newly introduced role-based count.

The transaction takes the existing tenant/normalized-email consent advisory locks,
then brief NOWAIT write fences covering membership, consent and configuration.
It rechecks role, status, category eligibility, normalized address identity,
global flag and applicable ledger suppression under those fences. Inserts use
`ON CONFLICT DO NOTHING`; no resubscribe RPC or suppression deletion is used.
All persistent writes target only the pinned tenant/category/role.

The retained SQL is **rollback-only by default**, is not registered with startup,
merge setup, migration application or any schedule, and additionally pins the
exact reviewed member-set digest. Never run the broad
`scripts/migrations/backfill-communication-preferences.mjs` for this correction.

The configured destination SQL password was rejected before any query executed.
The existing connected Supabase SQL interface successfully supported the protected
transaction and was used instead; no credentials or connection settings changed.

Exact rehearsal and committed IDs and replay evidence are retained in
`private/gfi-heads-briefing/`, excluded from Git and deployment, with restricted
directory/file permissions. These local private audit files are not committed.

No application behavior, category/role configuration, count semantics, existing
subscription, disabled member, other tenant, campaign or sending process changed.
No emails were sent. Future member/role changes retain their existing behavior.
The signed-in UI was not exercised; the total was reconciled from live database
evidence using its existing count predicate.

# Deputy correction and 234-vs-251 reconciliation (2026-12-03)

Applied once against the same live destination after a read-only reconciliation.

## Configuration at the time

- Heads briefing (`b5a43d92-…`) is active and member-enabled, with exactly two
  role assignments: Head of Service (`561682bb-…`) and Deputy
  (`a4f6407f-0826-4739-b497-fa646cc3d867`). Deputy was already assigned; no
  configuration was changed.
- Exactly one tenant role matches "Deputy". Head of Service with AI
  (`9c5982b1-…`) is not assigned to the category and was excluded.

## Reconciliation (before the Deputy correction)

Every GFI role holder is in exactly one bucket. Precedence: counted subscriber
(the page's own rule), then archived/minimised/deleted, missing/invalid email,
disabled, global opt-out, explicit category opt-out, no preference record.

| Bucket | Head of Service | Deputy | Head of Service with AI |
| --- | ---: | ---: | ---: |
| Counted subscriber | 195 | 39 | 0 |
| Explicit category opt-out | 0 | 0 | 0 |
| Global opt-out | 1 | 0 | 0 |
| Disabled / not login-enabled | 7 | 2 | 0 |
| Archived / minimised / deleted | 46 | 0 | 0 |
| Missing / invalid email | 0 | 0 | 0 |
| No preference record | 1 | 6 | 1 |
| **GFI role holders** | **250** | **47** | **1** |

- Counted subscribers holding neither qualifying role: **0**. External
  subscribers for the category: **0**. So 195 + 39 + 0 + 0 = **234**, matching
  the page.
- The page's "1 opted out" is a disabled Head of Service member with a negative
  preference (the page lists negative preferences without a global opt-out,
  regardless of login status). The globally opted-out Head of Service member
  also holds a negative preference and category/global ledger rows, so the page
  excludes them from that figure.
- One counted Head of Service subscriber has a positive preference alongside a
  category ledger suppression; preserved unchanged (the page counts preferences).
- **What 251 is:** the Head of Service role ID is held by 251 member rows in
  total: 250 GFI members plus 1 member row in another tenant that references
  GFI's role ID (reported only; not changed). Head of Service + Deputy within
  GFI is 297, of which 234 were counted. 251 is not a count of eligible
  recipients: 46 Head of Service holders are archived/deleted and 9 role
  holders are disabled.
- Out of scope and unchanged: the one eligible Head of Service member without a
  preference (joined the role after the earlier correction) and the Head of
  Service with AI member.

## Deputy correction totals

| Measure | Before | After |
| --- | ---: | ---: |
| Deputy role holders (GFI) | 47 | 47 |
| Deputy counted subscribers | 39 | 45 |
| Deputy eligible with no preference/opt-out | 6 | 0 |
| Deputy disabled (excluded, preference kept) | 2 | 2 |
| Heads briefing preference rows | 239 | 245 |
| Tenant preference rows | 16,804 | 16,810 |
| Displayed member count for the category | 234 | 240 |

**6 positive preferences were inserted** (displayed count +6 exactly).

Verification:

1. Read-only configuration, identity and consent preflight (no duplicate
   normalized emails, no ledger rows or ambiguous preferences for Deputies, no
   inactive/paused/cancelled Deputies).
2. Full rollback rehearsal of `scripts/migrations/backfill-gfi-heads-briefing-deputy.sql`:
   6 rows, 234 → 240, all preservation checks true; nothing persisted.
3. The identical transaction committed once (final `ROLLBACK` replaced by
   `COMMIT` for that single run), returning exactly 6 preference and member IDs.
4. A repeat rollback dry run returned **zero additions** (240 → 240).
5. Independent fingerprints taken before and after: existing tenant
   preferences (excluding the 6 new IDs), the full tenant unsubscribe ledger,
   and all tenant member rows were identical.

Safeguards mirror the Head of Service script: consent advisory locks, NOWAIT
write fences, in-transaction recheck of role/status/global flag/ledger,
`ON CONFLICT DO NOTHING`, rollback by default, pinned 6-member digest. Its
configuration check pins the current assignment set (Head of Service + Deputy)
rather than requiring a single role. The destination SQL password was still
rejected; the connected Supabase SQL interface was used again. Rehearsal,
commit and replay outputs are in `private/gfi-heads-briefing/` (not committed).
No emails were sent and no ongoing role-driven enrollment was introduced.
