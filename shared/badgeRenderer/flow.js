// Wrapping-aware vertical flow, independent of paint order and output format.
// Full-badge decorative bands stay fixed. Preprinted stock never moves.
import { BadgeTemplateError, effectivePrintLayer, evaluateCondition, substituteTokens } from './contract.js';
import { layoutTextBlock } from './text.js';

const EPS = 1e-6;
const intersects = (a, b) => a.x_mm < b.x_mm + b.width_mm - EPS && b.x_mm < a.x_mm + a.width_mm - EPS;

export function badgeFlowOffsets(definition, values) {
  const hybrid = definition.print_profile.output_mode === 'variable_only';
  const records = definition.elements.filter(e => evaluateCondition(e.condition, values)).map(element => {
    const block = element.type === 'text' ? layoutTextBlock(element, substituteTokens(element.text, values)) : null;
    const empty = block ? block.lines.every(line => !line.text) : element.type === 'qr' && !String(values[element.field] ?? '').trim();
    const wrapped = block && element.overflow === 'wrap' && block.lines.length > 1 && !empty;
    const movable = hybrid ? effectivePrintLayer(element) === 'printed' : !['rect', 'ellipse'].includes(element.type);
    const reference = wrapped ? layoutTextBlock({
      ...element, overflow: 'truncate', font_size_pt: block.font_size_pt, min_font_size_pt: block.font_size_pt,
    }, '') : block;
    // Keep the single-line starting position; added lines grow downwards even
    // when the authored text box is vertically centred or bottom-aligned.
    const anchor = wrapped && movable ? reference.top_mm - block.top_mm : 0;
    const top = block ? block.top_mm + anchor : element.y_mm;
    const height = block ? block.height_mm : element.height_mm;
    return { element, empty, wrapped, anchor, top, height, movable, shift: 0,
      referenceBottom: reference ? reference.top_mm + reference.height_mm : top + height };
  }).sort((a, b) => a.element.y_mm - b.element.y_mm);
  const offsets = new Map();
  const placed = [];
  for (const record of records) {
    const { element, movable } = record;
    if (record.empty) { offsets.set(element.id, 0); continue; }
    if (movable) {
      for (const above of placed) {
        if ((!above.wrapped && above.shift <= EPS) || above.empty || !above.movable
          || above.element.y_mm >= element.y_mm - EPS || !intersects(above.element, element)) continue;
        const gap = Math.max(0, record.top - above.referenceBottom);
        record.shift = Math.max(record.shift, above.top + above.height + above.shift + gap - record.top);
      }
    }
    if (movable && (record.wrapped || record.shift > EPS)
      && record.top + record.height + record.shift > definition.height_mm + EPS) {
      throw new BadgeTemplateError(`Wrapped text pushes "${element.id}" beyond the bottom of the badge. Reduce text size or spacing, or increase the badge height.`);
    }
    offsets.set(element.id, movable ? record.anchor + record.shift : 0);
    placed.push(record);
  }
  // A variable-only printer cannot move labels already on the physical stock.
  if (hybrid) for (const record of placed) {
    if (!record.movable || (!record.wrapped && record.shift <= EPS)) continue;
    for (const fixed of placed) {
      if (fixed.movable || fixed.empty || ['rect', 'ellipse'].includes(fixed.element.type)
        || fixed.element.y_mm <= record.element.y_mm || !intersects(record.element, fixed.element)) continue;
      if (record.top + record.shift < fixed.top + fixed.height - EPS
        && record.top + record.shift + record.height > fixed.top + EPS) {
        throw new BadgeTemplateError(`Wrapped text overlaps preprinted element "${fixed.element.id}". Reduce text size or leave more space on the badge stock.`);
      }
    }
  }
  return offsets;
}
