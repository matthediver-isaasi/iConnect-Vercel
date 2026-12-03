---
name: Portal scroll container
description: Which element scrolls in portal vs public/blank layouts; how to scroll forms/targets into view.
---
In the portal layout the window never scrolls — `<main id="main-content">` (overflow-y-auto) does. Blank/guest layouts, public Canvas pages and iframe hosts scroll the window.

**Why:** a refactor replaced a container-aware scroll with `window.scrollTo`, silently breaking multi-page form Next/Back scrolling for logged-in members.

**How to apply:** any "scroll X into view" code must target X's nearest scrollable ancestor (shared helper in client/src/lib/scrollToFormTop.js), schedule after the new layout commits, and be tested with a nested scroll container, not just a window mock.
