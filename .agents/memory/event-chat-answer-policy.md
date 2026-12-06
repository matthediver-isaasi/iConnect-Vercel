---
name: Event chat saved-answer attribution
description: Distinguishes reusable-answer authors from chat senders and records current-photo presentation policy.
---

Saved event answers must attribute their creator, while messages composed using
those answers must appear from the staff member actually responding.

**Why:** The owner explicitly requested both forms of attribution. Reusable
wording is not authority to impersonate its author in a conversation.

**How to apply:** Keep library provenance separate from message sender
identity. Choosing an answer must not pass its author's identity into the send
path; freshly authenticated responding-staff identity remains authoritative.

Chat avatars use current verified profile photos, not stored historical photo
snapshots. An unavailable photo must not make an already-confirmed send appear
to have failed.

**Why:** We chose optional display-time enrichment so avatar rollout does not
require retaining copies of profile photos or changing immutable message
evidence. Photo-source failures must not encourage duplicate message retries.

**How to apply:** Keep sender identity/name evidence independent from mutable
photo presentation; use initials when a photo cannot be safely resolved.

Staff must be able to end the latest delegate turn without sending a reply.
This resolves Needs reply, not unread status, and must not remove history or
prevent a delegate asking another question in the same thread.

**Why:** The owner identified unanswered counts becoming incorrect when the
delegate's last message needs no response.

**How to apply:** Keep explicit resolution separate from messages and read
receipts. Bind it to the exact observed message sequence so a concurrent new
delegate message cannot be silently marked handled.
