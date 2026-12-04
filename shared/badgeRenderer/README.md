# Badge renderer

Self-contained renderer for iConnect event badges. The same module produces the
admin preview, print-job payload output and (vendored unchanged) Print Hub
output. Badges are physical objects: every coordinate is in millimetres.

- `contract.js` — browser-safe definition schema, field catalogue, conditions,
  validation. Imported by the admin editor.
- `text.js` — standard-14 font metrics (from pdf-lib's AFM tables) and overflow
  handling (shrink / wrap / truncate).
- `layout.js` — definition + values → positioned drawing operations.
- `svg.js`, `pdf.js`, `png.js` — output formats from the one layout.
- `index.js` — Node entry point: payload building/validation and `renderBadge`.

Runtime dependencies: `pdf-lib`, `qrcode`, `sharp`. No imports from `client/`,
`api/` or `server/`. Copy the directory as-is to vendor it.

## Render payload contract (`render_version: 2`, accepts retained version 1)

```json
{
  "render_version": 2,
  "template": { "id": "uuid", "version": 3, "name": "Conference 2027" },
  "definition": { "schema_version": 1, "width_mm": 86, "height_mm": 120, "...": "normalised definition" },
  "values": { "full_name": "Jane Smith", "qr_code": "https://…" },
  "assets": { "<asset uuid>": { "mime_type": "image/png", "data_base64": "…", "sha256": "…" } }
}
```

- `definition` is the immutable snapshot of the published template version
  (validated again by the receiver with `normalizeBadgeDefinition`).
- `values` holds strings only, and only for fields the definition references
  (`requiredBadgeFields`). Unknown keys are rejected. Missing keys render empty.
- `assets` contains every image referenced by the definition; each must match
  the `asset_sha256` recorded in the definition.
- A receiver must reject any `render_version` it does not implement. Changing
  layout semantics (metrics, overflow, coordinate rules) requires a new
  `render_version`; adding optional definition properties requires a new
  `schema_version`.

### Wrapping-aware flow (render version 2)

New payloads use version 2. Wrapped text keeps its single-line starting
position and grows downwards; elements below it in overlapping horizontal
columns move down, preserving the original gaps. Multiple expanded fields
accumulate their displacement. Flow uses geometric order, not paint order;
hidden/empty content does not move other items. Authored template coordinates
are not rewritten. The existing maximum-lines/font-fitting rules still apply.

Decorative rectangles/ellipses stay fixed. On preprinted stock, all preprinted
elements stay fixed; preview and variable-only output share the same placement.
When flow cannot fit the physical badge, or would overlap a lower preprinted
label/image, rendering fails with an actionable size/spacing error rather than
silently clipping or overlapping the content.

Retained version-1 payloads render with their original absolute positioning.
Retrying an old snapshot does not adopt the new layout. New manual/automatic
jobs and reprints using current data use version 2.

**Release order:** update the installed Print Hub's vendored renderer before
deploying a backend that creates version-2 jobs. Old hubs deliberately reject
unsupported versions. Run `npm run sync:renderer` and `npm run check:renderer`
inside `print-hub/` when changing the shared renderer. A web/backend deployment
does not update a running physical Print Hub.

## Definition

- `width_mm`, `height_mm` (20–300), `orientation` (`portrait` | `landscape`, must
  match the dimensions).
- `background`: `color` (`#rrggbb` or null), optional `asset_id` + `asset_sha256`,
  `fit` (`contain` | `cover` | `stretch`).
- `print_profile`: `dpi` (72–1200) and `output_mode`:
  - `full_badge` — the printer produces everything.
  - `variable_only` — hybrid workflow: the badge stock is pre-printed and the
    printer only adds variable content. With `target: 'print'`, the background
    and every element whose effective `print_layer` is `preprinted` are
    omitted. `print_layer: 'auto'` treats text containing `{{tokens}}`, QR codes
    and conditional elements as printed and everything else as pre-printed.
    Previews (`target: 'preview'`) always show the complete badge.
- `elements[]` (drawn in order; all positions are the element's top-left corner
  in mm and must fit inside the badge):
  - `text` — `text` with `{{field}}` tokens, `font_family`
    (Helvetica/Times/Courier), `bold`, `italic`, `uppercase`, `font_size_pt`,
    `min_font_size_pt`, `line_height`, `color`, `align`, `vertical_align`,
    `overflow` (`shrink`: one line, reduce size down to the minimum then add an
    ellipsis; `wrap`: up to `max_lines`, reduce size if needed then ellipsis;
    `truncate`: one line at the authored size with an ellipsis).
  - `image` — `asset_id`, `asset_sha256`, `fit`.
  - `rect` (colour blocks/bands; `corner_radius_mm`), `ellipse` — `fill`,
    `stroke`, `stroke_width_mm`.
  - `line` — from (x, y) to (x + width, y + height), `stroke`, `stroke_width_mm`.
  - `qr` — `field` (default `qr_code`), `color`, `background`, `margin_modules`,
    `error_correction`. Drawn as a square centred in its box. Empty values draw
    nothing.
  - Any element may have `condition: { match: 'all'|'any', rules: [{ field,
    operator, value }] }` with operators `equals`, `not_equals`, `contains`,
    `in` (comma-separated), `is_empty`, `is_not_empty`. Comparisons are
    case-insensitive and trimmed. This is how SPEAKER / EXHIBITOR / VIP / STAFF
    variants are produced without anyone choosing a design at check-in.

Text uses the PDF standard fonts with WinAnsi encoding; characters outside it
are transliterated (accents removed) or replaced with `?`, identically in every
format. SVG text lines carry `textLength` so raster output keeps the measured
widths even when a substitute system font is used.

PNG output rasterises the SVG with sharp/librsvg. Text is drawn from bundled
glyph outlines (`fontOutlines.js`, derived from the metric-compatible Liberation
fonts; licence in `FONTS-LICENSE.md`) instead of `<text>`, so the result never
depends on system fonts — hosts without fonts (e.g. Vercel) would otherwise
draw placeholder boxes. Each line is scaled horizontally to the layout width.
Regenerate the outlines with `scripts/build-badge-font-outlines.mjs`. PNG pixel
size is exactly `round(mm / 25.4 × dpi)` and the PNG records the DPI.
