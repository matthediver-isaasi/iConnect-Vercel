import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BADGE_RENDER_VERSION, buildRenderPayload, layoutBadge, normalizeBadgeDefinition, renderBadge, validateRenderPayload,
} from './index.js';

const label = (id, y, text, extra = {}) => ({
  id, type: 'text', text, x_mm: 5, y_mm: y, width_mm: 35, height_mm: 16,
  font_size_pt: 18, min_font_size_pt: 18, overflow: 'wrap', max_lines: 2, vertical_align: 'top', ...extra,
});
const definition = (elements, extra = {}) => normalizeBadgeDefinition({ width_mm: 86, height_mm: 120, elements, ...extra });
const long = 'Alexandra Konstantinopoulou';
const byId = (layout, id) => layout.ops.find(op => op.id === id);
const baseline = (layout, id) => byId(layout, id).lines[0].baseline_mm;
const qr = (extra = {}) => ({ id: 'qr', type: 'qr', field: 'qr_code', x_mm: 5, y_mm: 65, width_mm: 20, height_mm: 20, ...extra });
const payload = def => buildRenderPayload({ template: { id: 'x', version: 1 }, definition: def, values: { full_name: long, qr_code: 'https://example.org' } });

test('wrapped badge fields push lower text and QR codes down, regardless of paint order', () => {
  const def = definition([qr(), label('job', 20, 'Director', { overflow: 'truncate' }), label('name', 5, '{{full_name}}')]);
  const short = layoutBadge(def, { full_name: 'Ada', qr_code: 'test' });
  const wrapped = layoutBadge(def, { full_name: long, qr_code: 'test' });
  assert.equal(byId(wrapped, 'name').lines.length, 2);
  const growth = byId(wrapped, 'name').lines[1].baseline_mm - baseline(wrapped, 'name');
  assert.ok(Math.abs(baseline(wrapped, 'job') - baseline(short, 'job') - growth) < 1e-6);
  assert.ok(Math.abs(byId(wrapped, 'qr').y - byId(short, 'qr').y - growth) < 1e-6);
  assert.deepEqual(wrapped.ops.map(op => op.id), short.ops.map(op => op.id), 'flow must not change paint order');
});

test('multiple wrapped fields accumulate flow while separate columns and background bands stay fixed', () => {
  const def = definition([
    label('name', 5, '{{full_name}}'), label('org', 30, '{{organisation}}'),
    label('lower', 55, 'Lower', { overflow: 'truncate' }),
    label('other-column', 30, 'Aside', { x_mm: 48, width_mm: 33, overflow: 'truncate' }),
    { id: 'band', type: 'rect', x_mm: 0, y_mm: 105, width_mm: 86, height_mm: 10, fill: '#000000' },
  ]);
  const short = layoutBadge(def, { full_name: 'Ada', organisation: 'Org' });
  const wrapped = layoutBadge(def, { full_name: long, organisation: long });
  const line = byId(wrapped, 'name').lines[1].baseline_mm - baseline(wrapped, 'name');
  assert.ok(Math.abs(baseline(wrapped, 'lower') - baseline(short, 'lower') - 2 * line) < 1e-6);
  assert.equal(baseline(wrapped, 'other-column'), baseline(short, 'other-column'));
  assert.deepEqual(byId(wrapped, 'band'), byId(short, 'band'));
});

test('centred wrapped text starts where its single line started and grows downwards', () => {
  for (const vertical_align of ['top', 'middle', 'bottom']) {
    const def = definition([label('name', 5, '{{full_name}}', { vertical_align })]);
    const short = layoutBadge(def, { full_name: 'Ada' });
    const wrapped = layoutBadge(def, { full_name: long });
    assert.ok(Math.abs(baseline(short, 'name') - baseline(wrapped, 'name')) < 1e-6);
  }
});

test('hidden and empty wrapping fields do not move lower elements', () => {
  const def = definition([label('name', 5, '{{full_name}}', {
    condition: { match: 'all', rules: [{ field: 'speaker', operator: 'equals', value: 'Speaker' }] },
  }), qr()]);
  assert.equal(byId(layoutBadge(def, { full_name: long, qr_code: 'test' }), 'qr').y, 65);
  assert.equal(byId(layoutBadge(def, { full_name: '', speaker: 'Speaker', qr_code: 'test' }), 'qr').y, 65);
});

test('hybrid preview and printer output share flow; preprinted artwork stays fixed', () => {
  const def = definition([label('name', 5, '{{full_name}}'), qr(),
    { id: 'stock-band', type: 'rect', x_mm: 0, y_mm: 100, width_mm: 86, height_mm: 10, fill: '#000000' },
  ], { print_profile: { output_mode: 'variable_only' } });
  const values = { full_name: long, qr_code: 'test' };
  const preview = layoutBadge(def, values);
  const print = layoutBadge(def, values, { target: 'print' });
  assert.deepEqual(byId(preview, 'qr'), byId(print, 'qr'));
  assert.deepEqual(byId(preview, 'name'), byId(print, 'name'));
  assert.equal(byId(preview, 'stock-band').y, 100);
  assert.equal(byId(print, 'stock-band'), undefined);
});

test('flow refuses page overflow and collisions with fixed preprinted labels', () => {
  const def = definition([label('name', 5, '{{full_name}}'), qr({ y_mm: 100 })]);
  assert.throws(() => layoutBadge(def, { full_name: long, qr_code: 'test' }), /beyond the bottom/);
  const stock = definition([label('name', 5, '{{full_name}}'), label('fixed', 17, 'PREPRINTED', { overflow: 'truncate', height_mm: 7 })],
    { print_profile: { output_mode: 'variable_only' } });
  assert.throws(() => layoutBadge(stock, { full_name: long }), /overlaps preprinted/);
});

test('new render payloads use flow while retained version-one jobs keep absolute positioning', async () => {
  assert.equal(BADGE_RENDER_VERSION, 2);
  const def = definition([label('name', 5, '{{full_name}}'), qr()]);
  const current = payload(def);
  const old = { ...current, render_version: 1 };
  assert.equal(validateRenderPayload(old).render_version, 1);
  const legacy = layoutBadge(def, current.values, { renderVersion: 1 });
  const modern = layoutBadge(def, current.values);
  assert.equal(byId(legacy, 'qr').y, 65);
  assert.ok(byId(modern, 'qr').y > 65);
  const oldSvg = await renderBadge(old, { format: 'svg' });
  const newSvg = await renderBadge(current, { format: 'svg' });
  assert.notEqual(oldSvg.body, newSvg.body);
  for (const format of ['png', 'pdf']) {
    const result = await renderBadge(current, { format, dpi: 150 });
    assert.ok(result.body.length > 0);
  }
});
