---
name: Send Survey delivery reconciliation
description: How stuck pending/unknown Send Survey deliveries may be resolved, and why untagged sends can only be recorded as not sent.
---
Only positive Mailgun "accepted" evidence tied to the exact delivery (its `iconn_registrant_survey_delivery` user variable or its recorded provider message id) may move a stuck delivery to accepted. Recipient + subject + time matches are not evidence. Absence of evidence never accepts; an administrator may explicitly record the send as not sent, which revokes its survey link.

**Why:** Sends before the tag existed carry no correlation id, and other emails (certificates, campaigns) can reach the same address. Recording not-sent is the fail-safe direction: worst case the attendee holds a dead link and receives a new invitation.

**How to apply:** Fresh pending rows (<15 min) may still be in flight, so reconciliation refuses them. Check both the tenant sending domain and the platform fallback domain (a 401/403/404 domain is skipped, other lookup errors block "not sent" unless exact evidence is found elsewhere); a 300-event page is inconclusive, not absent. Mailgun keeps events under ~7 days.
