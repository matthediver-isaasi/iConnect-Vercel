# GFI Fast Track: 7 December 2026 reconciliation

Owner requested investigation and reconciliation of the 70 unresolved addresses for “Fast Track - 7 December”.

## Scope

- DEST tenant: GFI, `fd82da65-aab7-4a5c-85b8-b2febeb2003d`.
- Campaign: `311433e5-e3d0-4849-92b2-27f4d397b0e0`.
- Original audience: 4,920.
- Database campaign status was `sending`, not `failed`, when inspected.
- Initial recipient states: 4,459 sent, 287 clicked, 103 cancelled, 70 processing, one failed.
- The failed recipient stored only `400: Bad Request`; the detailed rejection reason was not established.
- All 103 cancelled rows recorded the existing hard-bounce suppression reason.

## Provider evidence and repair

Read-only Mailgun EU Events requests checked every processing recipient, the failed recipient and two clicked recipients missing send metadata: 73 total. Each returned history contained fewer than 300 events. Matching used the shared `acceptedCampaignEvidence` helper: exact campaign variable, normalized recipient, explicit live/test provenance, provider event and message identity, and acceptance after campaign start.

Positive matching acceptance and delivered events existed for 68 processing recipients and both clicked recipients. Their acceptance evidence was stored in `campaign_acceptance_check`. Compare-and-set updates filled missing send time/message ID, changed only the 68 processing rows to sent, and preserved both clicked states. All 70 intended updates matched; none was skipped because of a concurrent state change.

The campaign's sent count was recomputed from recipient states using the application's delivery-summary semantics: **4,814**. No delivery/open/click counts were inferred or rewritten.

## Remaining uncertainty

Two processing recipients have recorded submission-start timestamps but no matching campaign provider events. They remain processing: absence of events is not proof of non-submission and does not authorize resending. The one failed recipient likewise had no matching acceptance evidence. No recipients were retried, no claims were reset and no emails were sent.

Final readback: 4,527 sent + 287 clicked + 103 suppressed/cancelled + two processing + one failed = 4,920. Campaign status remains sending; no false completion timestamp or success state was applied.

This establishes missing local acceptance persistence for the repaired records, not the runtime cause of that persistence gap or the failed recipient's generic HTTP 400.
