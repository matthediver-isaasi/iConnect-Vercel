// SVG output. The SVG user unit is one millimetre and the root element carries
// explicit mm width/height, so the document is exactly the physical badge size.
const FAMILY = {
  Helvetica: "Helvetica, Arial, 'Liberation Sans', sans-serif",
  Times: "'Times New Roman', Times, 'Liberation Serif', serif",
  Courier: "'Courier New', Courier, 'Liberation Mono', monospace",
};
const n = value => Number(value.toFixed(4)).toString();
const esc = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const ASPECT = { contain: 'xMidYMid meet', cover: 'xMidYMid slice', stretch: 'none' };

function paint(op) {
  const fill = op.fill ? `fill="${op.fill}"` : 'fill="none"';
  const stroke = op.stroke && op.strokeWidth > 0 ? ` stroke="${op.stroke}" stroke-width="${n(op.strokeWidth)}"` : '';
  return fill + stroke;
}

export function svgFontAttributes(op, sizeMm) {
  return `font-family="${esc(FAMILY[op.family] || FAMILY.Helvetica)}" font-size="${n(sizeMm)}" font-weight="${op.bold ? 700 : 400}" font-style="${op.italic ? 'italic' : 'normal'}"`;
}

/**
 * @param {object} layout from layoutBadge
 * @param {object} assets payload assets
 * @param {{ textMarkup?: (op, line) => string }} options replaces each text
 *   line's <text> element; the PNG path uses it to draw bundled glyph outlines
 *   because the rasteriser cannot rely on system fonts.
 */
// pixelSize: rasteriser hint ({width,height} in px). libvips scales mm-sized
// SVGs by density twice, so PNG output declares exact pixels instead.
export function renderLayoutToSvg(layout, assets = {}, { textMarkup, pixelSize } = {}) {
  const parts = [];
  for (const op of layout.ops) {
    if (op.kind === 'rect') {
      const r = op.r > 0 ? ` rx="${n(op.r)}" ry="${n(op.r)}"` : '';
      parts.push(`<rect x="${n(op.x)}" y="${n(op.y)}" width="${n(op.w)}" height="${n(op.h)}"${r} ${paint(op)}/>`);
    } else if (op.kind === 'ellipse') {
      parts.push(`<ellipse cx="${n(op.x + op.w / 2)}" cy="${n(op.y + op.h / 2)}" rx="${n(op.w / 2)}" ry="${n(op.h / 2)}" ${paint(op)}/>`);
    } else if (op.kind === 'line') {
      parts.push(`<line x1="${n(op.x1)}" y1="${n(op.y1)}" x2="${n(op.x2)}" y2="${n(op.y2)}" stroke="${op.stroke}" stroke-width="${n(op.strokeWidth)}"/>`);
    } else if (op.kind === 'image') {
      const asset = assets[op.asset_id];
      if (!asset) throw new Error(`Badge image ${op.asset_id} is missing from the render payload`);
      const href = `data:${asset.mime_type};base64,${asset.data_base64}`;
      parts.push(`<image x="${n(op.x)}" y="${n(op.y)}" width="${n(op.w)}" height="${n(op.h)}" preserveAspectRatio="${ASPECT[op.fit]}" href="${href}" xlink:href="${href}"/>`);
    } else if (op.kind === 'qr') {
      const origin = m => op.margin + m;
      if (op.background) parts.push(`<rect x="${n(op.x)}" y="${n(op.y)}" width="${n(op.side)}" height="${n(op.side)}" fill="${op.background}"/>`);
      const d = [];
      op.matrix.rows.forEach((runs, row) => runs.forEach(([col, len]) => {
        d.push(`M${n(op.x + origin(col) * op.module)} ${n(op.y + origin(row) * op.module)}h${n(len * op.module)}v${n(op.module)}h${n(-len * op.module)}z`);
      }));
      parts.push(`<path d="${d.join('')}" fill="${op.color}" shape-rendering="crispEdges"/>`);
    } else if (op.kind === 'text') {
      const sizeMm = op.size_pt * 25.4 / 72;
      const style = `${svgFontAttributes(op, sizeMm)} fill="${op.color}"`;
      // Each line is positioned at, and declares, its AFM-measured width.
      // Browsers honour textLength; the PNG path draws outlines instead
      // because librsvg ignores textLength and may have no fonts at all.
      for (const line of op.lines) {
        if (textMarkup) { parts.push(textMarkup(op, line)); continue; }
        parts.push(`<text x="${n(line.x_mm)}" y="${n(line.baseline_mm)}" textLength="${n(line.width_mm)}" lengthAdjust="spacingAndGlyphs" xml:space="preserve" ${style}>${esc(line.text)}</text>`);
      }
    }
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${pixelSize ? pixelSize.width : `${n(layout.width_mm)}mm`}" height="${pixelSize ? pixelSize.height : `${n(layout.height_mm)}mm`}" preserveAspectRatio="none" viewBox="0 0 ${n(layout.width_mm)} ${n(layout.height_mm)}">${parts.join('')}</svg>`;
}
