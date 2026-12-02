---
name: Browser geometry assertions
description: Avoid false layout regressions while dialogs are animating.
---
Wait for a dialog's opening animations to finish before comparing bounding boxes across scrolling or interaction.

**Why:** A stationary header changes position and size during the shared dialog's entrance transform; immediate geometry comparisons misidentify this as scrolling drift.

**How to apply:** Await the element's active animation promises before taking the baseline, while retaining real overflow and viewport assertions.

Scope dialog controls to the intended dialog before measuring them.

**Why:** A nested picker's exiting Close button can still match a global accessible-name locator, producing false overlap failures against the parent dialog's controls.

**How to apply:** Locate Close within the specific parent dialog, or await the nested dialog's removal before measuring.

Scroll-to-top geometry assertions need sufficient trailing document content.

**Why:** Browsers clamp scrollTop to the document's maximum; a shorter final page can make exact top alignment physically impossible even when the correct element was targeted.

**How to apply:** For exact alignment tests, provide trailing fixture content. For short documents, assert target visibility instead of demanding an unreachable scroll position.

Native keyboard focus on a multiline textarea may reveal only its caret row in a scroll container.

**Why:** Chromium does not necessarily scroll the whole textarea into view when tabbing, even when the control fits. A full-element intersection assertion can reject usable native scrolling.

**How to apply:** Verify the focused textarea intersects the visible region and accepts keyboard text; separately verify scrolling exposes its remaining content and subsequent controls.

When mixing touch and wheel input in browser tests, allow touch momentum to settle and move the mouse back onto container padding.

**Why:** A wheel event during touch inertia or over a native select can be consumed without moving the intended form, falsely suggesting broken overflow.

**How to apply:** Assert touch changes the scroll offset independently, then target a non-interactive part of the scroller for wheel assertions. Wait for geometry to settle after visual-viewport changes too.

Mobile-emulated dialog geometry must account for background horizontal overflow.

**Why:** Chromium can expand the mobile layout viewport to fit an overflowing background page, even with the viewport meta tag. A fixed, percentage-centered dialog then appears oversized or displaced on the visible screen.

**How to apply:** Keep `isMobile` enabled for mobile checks; inspect background document width when modal bounds unexpectedly exceed the screen. Compare background scroll with its position after opening, not zero: clicking an off-screen opener may legitimately scroll the page before scroll lock begins.