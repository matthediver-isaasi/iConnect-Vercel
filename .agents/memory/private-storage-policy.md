---
name: Private storage buckets are server-only
description: Dashboard-made storage policies can silently open a private bucket; how to verify access safely.
---
Private buckets get no browser-role permissive policy, plus a restrictive one excluding anon and authenticated. Signed download and upload links issued by the server still work without any policy.

**Why:** private-uploads was marked private, yet dashboard-made policies granted public read, write and delete; the code assumed they were an extra layer of protection. The owner approved closing it.

**How to apply:** Check pg_policies, not just the bucket's public flag. Probe only with synthetic objects. The live anon key is in the public web bundle; the workspace VITE_SUPABASE_ANON_KEY belongs to the legacy database, so a probe with it proves nothing about live.

Public buckets need the same check: "public" only means readable, yet dashboard-made policies let the anon key add, overwrite and delete. Signed upload links bypass policies, so browser uploads never need one. When closing a bucket the live app still writes to directly, apply the upload block only after the new code is published.

`public` also does not need a SELECT policy: web addresses, server access and signed upload links work without one, while a SELECT policy lets the anon key list every name. A plain (non-overwrite) anon upload still works with no SELECT policy.
