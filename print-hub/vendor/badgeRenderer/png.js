// PNG output: rasterise the SVG at the print profile DPI with sharp/libvips.
// Pixel size is exactly round(mm / 25.4 * dpi) and the PNG records the DPI.
//
// Text is drawn from bundled glyph outlines (fontOutlines.js, metric-compatible
// with the PDF standard fonts) rather than <text>: librsvg would use whatever
// system font exists, and hosts without fonts (e.g. Vercel) draw placeholder
// boxes. Each line is scaled horizontally to the AFM width the layout (and the
// PDF) used, so every output shares one layout.
import sharp from 'sharp';
import { BadgeTemplateError } from './contract.js';
import { renderLayoutToSvg } from './svg.js';

/** Kept for API compatibility; outline text no longer depends on system fonts. */
export class BadgeFontUnavailableError extends BadgeTemplateError {
  constructor(family) {
    super(`No font is available to rasterise ${family} text; use PDF/SVG output`);
    this.name = 'BadgeFontUnavailableError';
    this.code = 'BADGE_FONT_UNAVAILABLE';
  }
}

export function badgePixelSize(widthMm, heightMm, dpi) {
  return { width: Math.max(1, Math.round((widthMm / 25.4) * dpi)), height: Math.max(1, Math.round((heightMm / 25.4) * dpi)) };
}

const n = value => Number(value.toFixed(5)).toString();
let outlinesPromise = null;
// Literal path so serverless bundlers trace it; loaded only for PNG output.
const loadOutlines = () => (outlinesPromise ||= import('./fontOutlines.js'));

function styleKey(op) {
  if (op.bold && op.italic) return 'bolditalic';
  if (op.bold) return 'bold';
  return op.italic ? 'italic' : 'regular';
}

/** SVG markup for one text line drawn from glyph outlines. */
export function outlineTextMarkup(outlines, op, line) {
  const { OUTLINES, OUTLINE_UNITS } = outlines;
  const glyphs = (OUTLINES[op.family] || OUTLINES.Helvetica)[styleKey(op)];
  if (!glyphs) throw new BadgeFontUnavailableError(op.family);
  const fallback = glyphs['?'];
  let advance = 0;
  const paths = [];
  for (const char of line.text) {
    const [width, d] = glyphs[char] || fallback;
    if (d) paths.push(advance ? `<path transform="translate(${advance} 0)" d="${d}"/>` : `<path d="${d}"/>`);
    advance += width;
  }
  if (!paths.length || advance <= 0) return '';
  const k = (op.size_pt * 25.4 / 72) / OUTLINE_UNITS; // font units → mm
  const sx = line.width_mm > 0 ? line.width_mm / (advance * k) : 1;
  return `<g transform="translate(${n(line.x_mm)} ${n(line.baseline_mm)}) scale(${n(k * sx)} ${n(k)})" fill="${op.color}">${paths.join('')}</g>`;
}

export async function renderLayoutToPng(layout, assets, dpi) {
  const outlines = await loadOutlines();
  const size = badgePixelSize(layout.width_mm, layout.height_mm, dpi);
  const svg = renderLayoutToSvg(layout, assets, { textMarkup: (op, line) => outlineTextMarkup(outlines, op, line), pixelSize: size });
  return sharp(Buffer.from(svg), { density: 72, limitInputPixels: 64 * 1024 * 1024 })
    .resize(size.width, size.height, { fit: 'fill' })
    .flatten({ background: '#ffffff' })
    .withMetadata({ density: dpi })
    .png({ compressionLevel: 9 })
    .toBuffer();
}
