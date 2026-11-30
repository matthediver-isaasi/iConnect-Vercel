---
name: Badge renderer rasterising
description: sharp/libvips quirks for mm-sized SVGs and system fonts in the shared badge renderer.
---

libvips applies `density` twice to SVGs whose root width/height are in mm (output ≈ mm/25.4 × d × d/72). Raster output must declare exact pixel dimensions on the SVG root and use density 72; `.resize()` afterwards hides the problem but hits `limitInputPixels` at high DPI.

**Why:** 600 dpi badges failed with "Input image exceeds pixel limit" while 300 dpi looked correct after resize.

**How to apply:** Any SVG→PNG path at physical size: set px width/height + mm viewBox, never mm root units.

librsvg ignores `textLength` and uses whatever system font matches; badge PNGs measure each line in the rasteriser and scale it to the AFM width. Hosts without fonts (possibly Vercel) throw BADGE_FONT_UNAVAILABLE; the admin preview falls back to SVG.

**Why:** Print output and preview must share one layout; silent blank text would be worse than an explicit error.
