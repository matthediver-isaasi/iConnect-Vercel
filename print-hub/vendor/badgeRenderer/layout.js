// Converts a normalised definition + resolved values into positioned drawing
// operations in millimetres. Every output format (SVG, PNG, PDF) draws from
// this single layout so preview and print output cannot diverge.
import QRCode from 'qrcode';
import { effectivePrintLayer, evaluateCondition, substituteTokens } from './contract.js';
import { layoutTextBlock } from './text.js';
import { badgeFlowOffsets } from './flow.js';

export const RENDER_TARGETS = ['preview', 'print'];

function qrMatrix(text, level) {
  const qr = QRCode.create(String(text), { errorCorrectionLevel: level });
  const size = qr.modules.size;
  const rows = [];
  for (let row = 0; row < size; row += 1) {
    const runs = [];
    let start = -1;
    for (let col = 0; col <= size; col += 1) {
      const dark = col < size && qr.modules.get(row, col);
      if (dark && start < 0) start = col;
      if (!dark && start >= 0) { runs.push([start, col - start]); start = -1; }
    }
    rows.push(runs);
  }
  return { size, rows, version: qr.version };
}

/**
 * @param {object} definition normalised definition
 * @param {object} values resolved field values (strings)
 * @param {{target?: 'preview'|'print'}} options
 *   print + variable_only omits the background and every element whose
 *   effective print layer is "preprinted" (hybrid pre-printed badge workflow).
 */
export function layoutBadge(definition, values = {}, { target = 'preview', renderVersion = 2 } = {}) {
  if (!RENDER_TARGETS.includes(target)) throw new Error(`Unknown render target ${target}`);
  const variableOnly = target === 'print' && definition.print_profile.output_mode === 'variable_only';
  const ops = [];
  const report = { hidden: [], omitted_preprinted: [], shrunk: [], truncated: [], empty_qr: [] };
  // Compute before omitting preprinted layers so hybrid preview and output
  // always use identical coordinates for variable elements.
  const offsets = renderVersion >= 2 ? badgeFlowOffsets(definition, values) : new Map();
  if (!variableOnly) {
    const bg = definition.background;
    if (bg.color) ops.push({ kind: 'rect', id: '__background', x: 0, y: 0, w: definition.width_mm, h: definition.height_mm, r: 0, fill: bg.color, stroke: null, strokeWidth: 0 });
    if (bg.asset_id) ops.push({ kind: 'image', id: '__background_image', x: 0, y: 0, w: definition.width_mm, h: definition.height_mm, fit: bg.fit, asset_id: bg.asset_id });
  }
  for (const original of definition.elements) {
    const element = { ...original, y_mm: original.y_mm + (offsets.get(original.id) || 0) };
    if (!evaluateCondition(element.condition, values)) { report.hidden.push(element.id); continue; }
    if (variableOnly && effectivePrintLayer(element) === 'preprinted') { report.omitted_preprinted.push(element.id); continue; }
    const box = { id: element.id, x: element.x_mm, y: element.y_mm, w: element.width_mm, h: element.height_mm };
    switch (element.type) {
      case 'rect':
        ops.push({ kind: 'rect', ...box, r: element.corner_radius_mm || 0, fill: element.fill, stroke: element.stroke, strokeWidth: element.stroke_width_mm });
        break;
      case 'ellipse':
        ops.push({ kind: 'ellipse', ...box, fill: element.fill, stroke: element.stroke, strokeWidth: element.stroke_width_mm });
        break;
      case 'line':
        ops.push({ kind: 'line', id: element.id, x1: box.x, y1: box.y, x2: box.x + box.w, y2: box.y + box.h, stroke: element.stroke, strokeWidth: element.stroke_width_mm });
        break;
      case 'image':
        ops.push({ kind: 'image', ...box, fit: element.fit, asset_id: element.asset_id });
        break;
      case 'qr': {
        const data = String(values[element.field] ?? '').trim();
        if (!data) { report.empty_qr.push(element.id); break; }
        const matrix = qrMatrix(data, element.error_correction);
        const side = Math.min(box.w, box.h);
        ops.push({
          kind: 'qr', id: element.id, x: box.x + (box.w - side) / 2, y: box.y + (box.h - side) / 2, side,
          module: side / (matrix.size + 2 * element.margin_modules), margin: element.margin_modules,
          matrix, color: element.color, background: element.background,
        });
        break;
      }
      case 'text': {
        const block = layoutTextBlock(element, substituteTokens(element.text, values));
        if (block.shrunk) report.shrunk.push(element.id);
        if (block.truncated) report.truncated.push(element.id);
        if (block.lines.every(line => !line.text)) break;
        ops.push({ kind: 'text', id: element.id, font: block.font, family: element.font_family, bold: element.bold,
          italic: element.italic, size_pt: block.font_size_pt, color: element.color, lines: block.lines.filter(line => line.text) });
        break;
      }
      default:
        throw new Error(`Unsupported element type ${element.type}`);
    }
  }
  return { width_mm: definition.width_mm, height_mm: definition.height_mm, target, variable_only: variableOnly, ops, report };
}
