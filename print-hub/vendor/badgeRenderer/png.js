// PNG output: rasterise the SVG at the print profile DPI with sharp/libvips.
// Pixel size is exactly round(mm / 25.4 * dpi) and the PNG records the DPI.
//
// librsvg uses whatever system font matches the family and ignores SVG
// textLength, so each line is measured in the rasteriser and scaled
// horizontally to the AFM width the layout (and the PDF) used.
import sharp from 'sharp';
import { BadgeTemplateError } from './contract.js';
import { renderLayoutToSvg, svgFontAttributes } from './svg.js';

/** Thrown when the host has no font for the rasteriser (text would be blank). */
export class BadgeFontUnavailableError extends BadgeTemplateError {
  constructor(family) {
    super(`No system font is available to rasterise ${family} text; install fonts or use PDF/SVG output`);
    this.name = 'BadgeFontUnavailableError';
    this.code = 'BADGE_FONT_UNAVAILABLE';
  }
}

const MEASURE_PX = 200;
const measureCache = new Map();

export function badgePixelSize(widthMm, heightMm, dpi) {
  return { width: Math.max(1, Math.round((widthMm / 25.4) * dpi)), height: Math.max(1, Math.round((heightMm / 25.4) * dpi)) };
}

const escapeXml = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function inkWidth(op, text) {
  const width = Math.ceil(MEASURE_PX * (text.length + 2) * 1.2) + 40;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${MEASURE_PX * 2}"><rect width="100%" height="100%" fill="#fff"/><text x="20" y="${MEASURE_PX * 1.4}" xml:space="preserve" ${svgFontAttributes(op, MEASURE_PX)} fill="#000">${escapeXml(text)}</text></svg>`;
  try {
    const { info } = await sharp(Buffer.from(svg)).trim({ background: '#ffffff', threshold: 10 }).toBuffer({ resolveWithObject: true });
    return info.width >= width ? 0 : info.width; // untrimmed => nothing was drawn
  } catch {
    return 0;
  }
}

/** Advance width of `text` in the rasteriser font, in px at MEASURE_PX. */
async function systemAdvance(op, text) {
  const key = `${op.family}|${op.bold}|${op.italic}|${text}`;
  if (!measureCache.has(key)) {
    measureCache.set(key, (async () => {
      // ink("H" + text + "H") − ink("HH") cancels the H side bearings.
      const [framed, bare] = await Promise.all([inkWidth(op, `H${text}H`), inkWidth(op, 'HH')]);
      if (bare <= 0) throw new BadgeFontUnavailableError(op.family);
      return framed - bare;
    })());
    measureCache.get(key).catch(() => measureCache.delete(key));
    if (measureCache.size > 2000) measureCache.delete(measureCache.keys().next().value);
  }
  return measureCache.get(key);
}

export async function renderLayoutToPng(layout, assets, dpi) {
  const scales = new Map();
  await Promise.all(layout.ops.filter(op => op.kind === 'text').flatMap(op => op.lines.map(async line => {
    const advance = await systemAdvance(op, line.text);
    const target = (line.width_mm / (op.size_pt * 25.4 / 72)) * MEASURE_PX;
    scales.set(line, advance > 0 ? target / advance : 1);
  })));
  const size = badgePixelSize(layout.width_mm, layout.height_mm, dpi);
  const svg = renderLayoutToSvg(layout, assets, { textScale: (_op, line) => scales.get(line) ?? 1, pixelSize: size });
  return sharp(Buffer.from(svg), { density: 72, limitInputPixels: 64 * 1024 * 1024 })
    .resize(size.width, size.height, { fit: 'fill' })
    .flatten({ background: '#ffffff' })
    .withMetadata({ density: dpi })
    .png({ compressionLevel: 9 })
    .toBuffer();
}
