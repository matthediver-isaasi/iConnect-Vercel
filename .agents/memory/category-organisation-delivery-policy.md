---
name: Category organisation delivery policy
description: Approved scope and rollout defaults for category email delivery to manually blocked organisations.
---

Existing and new categories must permit email to members of manually login-blocked
organisations by default. An administrator may explicitly disable this per category.
It is an email-delivery restriction, not consent, category visibility or login authority.

**Why:** The owner explicitly chose to preserve current sending behaviour for existing
categories. The manual organisation switch does not rewrite individual login status,
and the automatic Organisation Login Gate is a separate policy.

**How to apply:** Never feed this restriction into subscription counts or reports,
never treat its enabled state as a consent or individual-login bypass, and never
gate token-based preference or unsubscribe routes on portal authentication.
Historical deduplicated queues may lack independent source evidence: fail
conservatively rather than inventing an audience source after deduplication.
