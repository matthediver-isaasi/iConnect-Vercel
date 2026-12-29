---
name: Email tracking certificates
description: HTTPS link tracking needs an explicit certificate request with an account-level provider key.
---

Setting a sending domain's tracking scheme to https through the API does not issue the certificate; it must be requested (x509 endpoint) once DNS is valid.

**Why:** self-serve workspaces sat at "Secure link tracking: Not ready" indefinitely while the screen said to wait.

**How to apply:** some keys that can read and manage domains are refused (401) on certificate endpoints. The live hosting project has only the main key, so a refusal there means key access, not DNS.
