---
name: News post slugs are not unique
description: Draft copies can share a published post's slug within a tenant; by-slug lookups must filter by visibility before picking a row.
---
A tenant can hold a draft and a published news_post with the same slug (seen on GFI, Nov 2026).

**Why:** The logged-in NewsView picked the first slug match (the draft), rejected it as unpublished and showed "News not found" while the public endpoint (filters status first) worked.

**How to apply:** Any by-slug read of news (and likely other slugged content) must filter published/non-future rows first, then choose deterministically (latest published). Never `find()` by slug and then check status.
