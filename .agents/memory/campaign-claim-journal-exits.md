---
name: Campaign claim journal exits
description: Why stuck "processing" campaign recipients happen and how unsubmitted vs submitted claims must be reconciled.
---
Any recipient exit from 'processing' (cancelled, unsubscribed, failed, hard-bounce) must release its unsubmitted journal claim. Unsubmitted recovery reads a fixed-size page of claims ordered by recipient_id, so stale claims on exited recipients starve recovery of real ones.

**Why:** In 2026-12, BNMS and GFI newsletters stuck with 219/488 "await reconciliation". Consent-cancelled recipients had left claims that filled every recovery page. A DB trigger plus a recovery filter on recipient status were written to fix this (owner approval needed for the DEST install).

**How to apply:**
- Submitted claims (submission_started_at set) are delivery evidence. Never auto-requeue them. Reconcile only from positive Mailgun "accepted" evidence tagged with iconn_campaign_id.
- Within one stuck campaign, whole batches either reached Mailgun or didn't, so check every recipient. Don't extrapolate from a sample.
- Mailgun (EU, MAILGUN_EVENTS_API_KEY) keeps events for under ~7 days. After that, missing events prove nothing, so check controls that are known to have been sent before you trust "no events".
- A requeue must release the old open claim first, or the active-recipient unique index blocks the reclaim.
