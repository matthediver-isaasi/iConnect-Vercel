---
name: Canvas stacking order
description: Free-positioned canvas siblings paint by z-index then array order; Layers list and reorders must follow that rule.
---

Free-positioned siblings paint by (style.zIndex, missing = 1, then array order). Array order alone is NOT stacking once z-index values differ (Auto-order pins, AI overlays, Inspector edits).

**Why:** the Layers panel once assumed array order = stacking, so drags silently stopped changing what was on top on mixed-z pages.

**How to apply:** any UI that lists or changes stacking must use the shared paint-order helpers in the canvas a11y lib (sort / restack). Reading-order changes must preserve stacking; Layers drags must rewrite it. Flow roots are exempt: there order is position.
