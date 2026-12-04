// Text metrics and overflow handling. Metrics come from the PDF standard-14
// AFM tables bundled with pdf-lib, so SVG, PNG and PDF all lay text out from
// identical numbers regardless of which system fonts happen to be installed.
import { StandardFontEmbedder, StandardFonts } from 'pdf-lib';
import { MM_PER_PT } from './contract.js';

const FONT_NAMES = {
  Helvetica: [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique],
  Times: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic],
  Courier: [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique],
};
const embedders = new Map();

export function standardFontName(family, bold, italic) {
  const names = FONT_NAMES[family] || FONT_NAMES.Helvetica;
  return names[(bold ? 1 : 0) + (italic ? 2 : 0)];
}

export function fontMetrics(family, bold, italic) {
  const name = standardFontName(family, bold, italic);
  if (!embedders.has(name)) embedders.set(name, StandardFontEmbedder.for(name));
  const embedder = embedders.get(name);
  return {
    name,
    // Advance widths without kerning: pdf-lib's drawText does not apply
    // kerning, so measuring with it would misplace aligned or truncated text.
    widthMm: (text, sizePt) => embedder.encodeTextAsGlyphs(text)
      .reduce((sum, glyph) => sum + embedder.widthOfGlyph(glyph.name), 0) / 1000 * sizePt * MM_PER_PT,
    ascentMm: sizePt => (embedder.font.Ascender / 1000) * sizePt * MM_PER_PT,
    descentMm: sizePt => (Math.abs(embedder.font.Descender) / 1000) * sizePt * MM_PER_PT,
    canEncode: char => {
      try { embedder.encodeText(char); return true; } catch { return false; }
    },
  };
}

const SPECIAL = { 'Ł': 'L', 'ł': 'l', 'Đ': 'D', 'đ': 'd', 'Ħ': 'H', 'ħ': 'h', 'ı': 'i', 'ß': 'ss', '\u2010': '-', '\u2011': '-' };
const probe = fontMetrics('Helvetica', false, false);

/**
 * The standard fonts use WinAnsi encoding. Characters outside it are mapped to
 * the closest WinAnsi form (diacritics stripped) or "?" — identically for every
 * output so PDF and image output never disagree.
 */
export function toBadgeText(text) {
  let output = '';
  for (const char of String(text ?? '').replace(/[\r\n\t]+/g, ' ')) {
    if (probe.canEncode(char)) { output += char; continue; }
    if (SPECIAL[char]) { output += SPECIAL[char]; continue; }
    const stripped = char.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    output += stripped && [...stripped].every(c => probe.canEncode(c)) ? stripped : '?';
  }
  return output;
}

function truncateToWidth(text, widthMm, measure, ellipsis) {
  const suffix = ellipsis ? '…' : '';
  if (!ellipsis && measure(text) <= widthMm) return text;
  let low = 0, high = text.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (measure(text.slice(0, middle).trimEnd() + suffix) <= widthMm) low = middle; else high = middle - 1;
  }
  return text.slice(0, low).trimEnd() + suffix;
}

function wrapWords(text, widthMm, measure) {
  const lines = [];
  let current = '';
  for (const word of text.split(' ').filter(Boolean)) {
    const candidate = current ? `${current} ${word}` : word;
    if (measure(candidate) <= widthMm) { current = candidate; continue; }
    if (current) lines.push(current);
    current = word;
    // Break a single word that is wider than the box.
    while (measure(current) > widthMm && current.length > 1) {
      const head = truncateToWidth(current, widthMm, measure, false) || current[0];
      lines.push(head);
      current = current.slice(head.length);
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [''];
}

/**
 * Fit text into an element box.
 *  - shrink:   one line; reduce size down to min_font_size_pt, then ellipsis.
 *  - wrap:     up to max_lines; reduce size if needed, then ellipsis on the last line.
 *  - truncate: one line at the authored size with ellipsis.
 */
export function layoutTextBlock(element, rawText) {
  const metrics = fontMetrics(element.font_family, element.bold, element.italic);
  let text = toBadgeText(rawText).replace(/ {2,}/g, ' ').trim();
  if (element.uppercase) text = text.toUpperCase();
  const width = element.width_mm, height = element.height_mm;
  const lineHeight = element.line_height;
  const maxLinesFor = size => {
    const byHeight = Math.max(1, Math.floor((height + 1e-6) / (size * MM_PER_PT * lineHeight)));
    return element.overflow === 'wrap' ? Math.min(element.max_lines, byHeight) : 1;
  };
  const linesFor = size => {
    const measure = value => metrics.widthMm(value, size);
    return element.overflow === 'wrap' ? wrapWords(text, width, measure) : [text];
  };
  const fits = (lines, size) => lines.length <= maxLinesFor(size)
    && lines.every(line => metrics.widthMm(line, size) <= width + 1e-6)
    && lines.length * size * MM_PER_PT * lineHeight <= height + 1e-6;

  let size = element.font_size_pt;
  let lines = linesFor(size);
  if (element.overflow !== 'truncate') {
    while (!fits(lines, size) && size > element.min_font_size_pt) {
      size = Math.max(element.min_font_size_pt, Math.round((size - 0.5) * 100) / 100);
      lines = linesFor(size);
    }
  }
  const measure = value => metrics.widthMm(value, size);
  const maxLines = maxLinesFor(size);
  let truncated = false;
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines);
    lines[lines.length - 1] = truncateToWidth(lines[lines.length - 1], width, measure, true);
    truncated = true;
  }
  lines = lines.map(line => {
    if (measure(line) <= width + 1e-6) return line;
    truncated = true;
    return truncateToWidth(line, width, measure, true);
  });

  const lineBox = size * MM_PER_PT * lineHeight;
  const blockHeight = lines.length * lineBox;
  const top = element.vertical_align === 'top' ? element.y_mm
    : element.vertical_align === 'bottom' ? element.y_mm + height - blockHeight
      : element.y_mm + (height - blockHeight) / 2;
  const ascent = metrics.ascentMm(size), descent = metrics.descentMm(size);
  const placed = lines.map((line, index) => {
    const lineWidth = measure(line);
    const x = element.align === 'center' ? element.x_mm + (width - lineWidth) / 2
      : element.align === 'right' ? element.x_mm + width - lineWidth : element.x_mm;
    const baseline = top + index * lineBox + (lineBox - (ascent + descent)) / 2 + ascent;
    return { text: line, x_mm: x, baseline_mm: baseline, width_mm: lineWidth };
  });
  return {
    font: metrics.name,
    font_size_pt: size,
    top_mm: top,
    height_mm: blockHeight,
    lines: placed,
    shrunk: size < element.font_size_pt,
    truncated,
  };
}
