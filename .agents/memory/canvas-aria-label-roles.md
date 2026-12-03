---
name: Canvas aria-label roles
description: Rule for emitting aria-label on Canvas block wrappers and dynamic block containers without axe "aria-label prohibited" findings.
---
All Canvas block wrappers (editor freeform/flow stages, public freeform/flow renderers, symbol previews) must derive role + aria-label from the one shared wrapper-a11y helper in canvasDesign; never put a raw `aria-label` on a role-less div/span.

- Label without a landmark role → neutral `role="group"` (label is kept, not dropped).
- `<header>`/`<footer>` section landmarks are *generic* inside the stage's `<main>`, so a labelled one must keep an explicit `role="banner"`/`"contentinfo"` — axe flags `<header aria-label>` otherwise.
- Dynamic block containers with default labels use `region` (content lists) or `group` (controls).

**Why:** axe "aria-label attribute cannot be used on a div with no valid role" across editor and published pages; jsdom + axe-core caught the header-inside-main case that a div/span-only check missed.
**How to apply:** new Canvas blocks with a container label need a role; a static JSX scan + mounted axe test guard this in the regression suites.
