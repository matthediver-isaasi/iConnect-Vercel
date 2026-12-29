---
name: Private storage buckets are server-only
description: Dashboard-made storage policies can silently open a private bucket; how to verify access safely.
---
Private buckets get no browser-role permissive policy, plus a restrictive one excluding anon and authenticated. Signed download and upload links issued by the server still work without any policy.

**Why:** private-uploads was marked private, yet dashboard-made policies granted public read, write and delete; the code assumed they were an extra layer of protection. The owner approved closing it.

**How to apply:** Check pg_policies, not just the bucket's public flag. Probe only with synthetic objects. The live anon key is in the public web bundle; the workspace VITE_SUPABASE_ANON_KEY belongs to the legacy database, so a probe with it proves nothing about live.
