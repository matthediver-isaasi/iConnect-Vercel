---
name: Unbilled event funnel orders
description: Why funnel invoices silently went missing and the rules for recovering them.
---
- Stripe defaults `capture_method` to `automatic_async`; checking for exactly `automatic` (and mocking only that) left every live card order without charge proof.

  **Why:** tests mocked a value the real API does not send by default.

  **How to apply:** fixtures for provider objects should use the provider's real defaults.
- A marked accounting write is released only when it provably never left; possibly-received writes stay blocked until Xero is checked.
- Cancelled orders need an owner decision before any invoice; never include them in automatic or bulk recovery.
