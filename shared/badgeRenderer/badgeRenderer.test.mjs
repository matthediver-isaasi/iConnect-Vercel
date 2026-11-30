import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import QRCode from 'qrcode';
import { PDFDocument } from 'pdf-lib';
import {
  BADGE_RENDER_VERSION, BadgeTemplateError, badgePixelSize, buildRenderPayload, defaultBadgeDefinition,
  effectivePrintLayer, evaluateCondition, layoutBadge, normalizeBadgeDefinition, renderBadge,
  requiredBadgeFields, substituteTokens, validateRenderPayload,
} from './index.js';
import { layoutTextBlock } from './text.js';

const MM_PER_INCH = 25.4;
const text = (overrides = {}) => ({ id: 't', type: 'text', text: '{{full_name}}', x_mm: 5, y_mm: 5, width_mm: 50, height_mm: 10,
  font_size_pt: 20, min_font_size_pt: 8, overflow: 'shrink', ...overrides });
const def = (elements = [], overrides = {}) => normalizeBadgeDefinition({ width_mm: 86, height_mm: 120, elements, ...overrides });
const payload = (definition, values = {}, assets) => buildRenderPayload({ template: { id: 'x', version: 1, name: 'T' }, definition, values, assets });

test('PNG is exactly the physical size at the requested DPI', async () => {
  const definition = def([]);
  for (const dpi of [150, 300, 600]) {
    const out = await renderBadge(payload(definition), { format: 'png', dpi });
    const meta = await sharp(out.body).metadata();
    assert.equal(meta.width, Math.round(86 / MM_PER_INCH * dpi));
    assert.equal(meta.height, Math.round(120 / MM_PER_INCH * dpi));
    assert.deepEqual({ width: meta.width, height: meta.height }, badgePixelSize(86, 120, dpi));
    assert.equal(out.width_mm, 86);
  }
  const defaultDpi = await renderBadge(payload(def([], { print_profile: { dpi: 203 } })), { format: 'png' });
  assert.equal(defaultDpi.dpi, 203);
});

test('PDF page is exactly the physical size in points', async () => {
  const out = await renderBadge(payload(def([text()], { width_mm: 101.6, height_mm: 152.4 })), { format: 'pdf' });
  const pdf = await PDFDocument.load(out.body);
  assert.equal(pdf.getPageCount(), 1);
  const { width, height } = pdf.getPage(0).getSize();
  assert.ok(Math.abs(width - 288) < 0.01, `width ${width}`);
  assert.ok(Math.abs(height - 432) < 0.01, `height ${height}`);
});

test('SVG declares millimetre dimensions and a matching viewBox', async () => {
  const out = await renderBadge(payload(def([text()])), { format: 'svg' });
  assert.match(out.body, /width="86mm"/);
  assert.match(out.body, /height="120mm"/);
  assert.match(out.body, /viewBox="0 0 86 120"/);
});

test('orientation and size validation', () => {
  assert.throws(() => normalizeBadgeDefinition({ width_mm: 120, height_mm: 86, orientation: 'portrait' }), BadgeTemplateError);
  assert.equal(normalizeBadgeDefinition({ width_mm: 120, height_mm: 86 }).orientation, 'landscape');
  assert.throws(() => def([text({ x_mm: 60, width_mm: 30 })]), /must fit inside the badge/);
  assert.throws(() => def([text({ text: '{{password}}' })]), /unknown field/);
  assert.throws(() => def([text(), text()]), /duplicate element id/);
});

test('field substitution keeps literal text and blanks missing values', async () => {
  assert.equal(substituteTokens('Hello {{ first_name }} from {{organisation}}!', { first_name: 'Ann' }), 'Hello Ann from !');
  const definition = def([text({ text: '{{first_name}} {{last_name}}', overflow: 'truncate', font_size_pt: 10 })]);
  const layout = layoutBadge(definition, { first_name: 'Jane', last_name: 'Doe' });
  const op = layout.ops.find(item => item.id === 't');
  assert.equal(op.lines[0].text, 'Jane Doe');
  const svg = await renderBadge(payload(definition, { first_name: 'A&B', last_name: '<x>' }), { format: 'svg' });
  assert.match(svg.body, /A&amp;B &lt;x&gt;/);
});

test('payloads only carry fields the template needs', () => {
  const definition = def([text({ text: '{{first_name}}' }), { id: 'q', type: 'qr', x_mm: 5, y_mm: 20, width_mm: 20, height_mm: 20 },
    { id: 'b', type: 'rect', x_mm: 0, y_mm: 100, width_mm: 86, height_mm: 10, fill: '#ff0000',
      condition: { rules: [{ field: 'registration_type', operator: 'equals', value: 'Speaker' }] } }]);
  assert.deepEqual(requiredBadgeFields(definition), ['first_name', 'qr_code', 'registration_type']);
  const built = payload(definition, { first_name: 'A', last_name: 'secret', email: 'x@y', qr_code: 'u', registration_type: 'Delegate' });
  assert.deepEqual(Object.keys(built.values).sort(), ['first_name', 'qr_code', 'registration_type']);
  assert.equal(built.render_version, BADGE_RENDER_VERSION);
});

test('conditions select variants without staff choosing a design', () => {
  const band = (id, value, color) => ({ id, type: 'rect', x_mm: 0, y_mm: 100, width_mm: 86, height_mm: 10, fill: color,
    condition: { rules: [{ field: 'registration_type', operator: 'equals', value }] } });
  const definition = def([band('speaker', 'Speaker', '#dc2626'), band('exhibitor', 'Exhibitor', '#16a34a'),
    { ...band('vip', 'x', '#7c3aed'), condition: { match: 'any', rules: [
      { field: 'registration_type', operator: 'in', value: 'VIP, Patron' }, { field: 'membership_type', operator: 'contains', value: 'honorary' }] } }]);
  const shown = values => layoutBadge(definition, values).ops.map(op => op.id).filter(id => !id.startsWith('__'));
  assert.deepEqual(shown({ registration_type: ' speaker ' }), ['speaker']);
  assert.deepEqual(shown({ registration_type: 'Exhibitor' }), ['exhibitor']);
  assert.deepEqual(shown({ registration_type: 'patron' }), ['vip']);
  assert.deepEqual(shown({ registration_type: 'Delegate', membership_type: 'Honorary Fellow' }), ['vip']);
  assert.deepEqual(shown({ registration_type: 'Delegate' }), []);
  assert.deepEqual(layoutBadge(definition, { registration_type: 'Delegate' }).report.hidden, ['speaker', 'exhibitor', 'vip']);
  assert.equal(evaluateCondition({ match: 'all', rules: [{ field: 'job_title', operator: 'is_empty', value: '' }] }, {}), true);
  assert.equal(evaluateCondition({ match: 'all', rules: [{ field: 'job_title', operator: 'not_equals', value: 'x' }] }, { job_title: 'X' }), false);
  assert.throws(() => def([{ ...band('s', 'Speaker', '#000000'), condition: { rules: [{ field: 'registration_type', operator: 'equals', value: ' ' }] } }]), /comparison value/);
});

test('default template shows the speaker band for speakers only', () => {
  const definition = defaultBadgeDefinition();
  const ids = values => layoutBadge(definition, { full_name: 'A', qr_code: 'q', ...values }).ops.map(op => op.id);
  assert.ok(ids({ registration_type: 'Speaker' }).includes('speaker-band'));
  assert.ok(ids({ speaker: 'Speaker', registration_type: 'Delegate' }).includes('speaker-label'));
  assert.ok(!ids({ registration_type: 'Delegate' }).includes('speaker-band'));
});

test('variable-only print output omits pre-printed content but preview shows it', () => {
  const definition = def([
    { id: 'logo-block', type: 'rect', x_mm: 0, y_mm: 0, width_mm: 86, height_mm: 20, fill: '#000000' },
    text({ id: 'static', text: 'WELCOME' }),
    text({ id: 'name', y_mm: 30 }),
    text({ id: 'forced', text: 'Printed', y_mm: 50, print_layer: 'printed' }),
  ], { print_profile: { output_mode: 'variable_only' } });
  assert.equal(effectivePrintLayer(definition.elements[0]), 'preprinted');
  assert.equal(effectivePrintLayer(definition.elements[2]), 'printed');
  const preview = layoutBadge(definition, { full_name: 'Jane' }, { target: 'preview' });
  assert.deepEqual(preview.ops.map(op => op.id), ['__background', 'logo-block', 'static', 'name', 'forced']);
  const print = layoutBadge(definition, { full_name: 'Jane' }, { target: 'print' });
  assert.deepEqual(print.ops.map(op => op.id), ['name', 'forced']);
  assert.deepEqual(print.report.omitted_preprinted, ['logo-block', 'static']);
  const full = layoutBadge({ ...definition, print_profile: { ...definition.print_profile, output_mode: 'full_badge' } }, { full_name: 'Jane' }, { target: 'print' });
  assert.equal(full.ops.length, 5);
});

test('QR code modules in the PNG match the encoded check-in URL', async () => {
  const url = 'https://portal.example.org/EventCheckIn?token=abc123';
  const definition = def([{ id: 'q', type: 'qr', x_mm: 10, y_mm: 10, width_mm: 40, height_mm: 40, margin_modules: 2, error_correction: 'M' }]);
  const op = layoutBadge(definition, { qr_code: url }).ops.find(item => item.id === 'q');
  const expected = QRCode.create(url, { errorCorrectionLevel: 'M' });
  assert.equal(op.matrix.size, expected.modules.size);
  const dpi = 600;
  const out = await renderBadge(payload(definition, { qr_code: url }), { format: 'png', dpi });
  const { data, info } = await sharp(out.body).greyscale().raw().toBuffer({ resolveWithObject: true });
  const px = mm => mm / MM_PER_INCH * dpi;
  let mismatches = 0;
  for (let row = 0; row < expected.modules.size; row += 1) {
    for (let col = 0; col < expected.modules.size; col += 1) {
      const x = Math.floor(px(op.x + (op.margin + col + 0.5) * op.module));
      const y = Math.floor(px(op.y + (op.margin + row + 0.5) * op.module));
      const dark = data[y * info.width + x] < 128;
      if (dark !== Boolean(expected.modules.get(row, col))) mismatches += 1;
    }
  }
  assert.equal(mismatches, 0);
  // Quiet zone is light.
  assert.ok(data[Math.floor(px(op.y + op.module * 0.5)) * info.width + Math.floor(px(op.x + op.module * 0.5))] > 200);
});

test('empty QR value is reported and drawn as nothing', () => {
  const definition = def([{ id: 'q', type: 'qr', x_mm: 10, y_mm: 10, width_mm: 30, height_mm: 30 }]);
  const layout = layoutBadge(definition, { qr_code: '  ' });
  assert.deepEqual(layout.report.empty_qr, ['q']);
  assert.ok(!layout.ops.some(op => op.id === 'q'));
});

test('long names shrink, then truncate with an ellipsis', () => {
  const element = def([text({ width_mm: 40, height_mm: 12, font_size_pt: 24, min_font_size_pt: 10 })]).elements[0];
  const short = layoutTextBlock(element, 'Al Li');
  assert.equal(short.font_size_pt, 24);
  assert.equal(short.shrunk, false);
  const medium = layoutTextBlock(element, 'Bartholomew Smith');
  assert.ok(medium.shrunk && medium.font_size_pt < 24 && medium.font_size_pt >= 10);
  assert.equal(medium.truncated, false);
  assert.ok(medium.lines[0].width_mm <= 40 + 1e-6);
  const huge = layoutTextBlock(element, 'Maximilian Alexander Christopher Montgomery-Fotheringham');
  assert.equal(huge.font_size_pt, 10);
  assert.equal(huge.truncated, true);
  assert.ok(huge.lines[0].text.endsWith('…'));
  assert.ok(huge.lines[0].width_mm <= 40 + 1e-6);
});

test('truncate keeps the authored size; wrap uses up to max_lines', () => {
  const page = def([
    text({ id: 'tr', overflow: 'truncate', width_mm: 30, font_size_pt: 14 }),
    text({ id: 'wr', overflow: 'wrap', max_lines: 2, width_mm: 40, height_mm: 20, font_size_pt: 18, min_font_size_pt: 8, y_mm: 30 }),
  ]);
  const truncated = layoutTextBlock(page.elements[0], 'Alexandra Konstantinopoulou');
  assert.equal(truncated.font_size_pt, 14);
  assert.equal(truncated.truncated, true);
  const wrapped = layoutTextBlock(page.elements[1], 'Alexandra Konstantinopoulou');
  assert.equal(wrapped.lines.length, 2);
  assert.deepEqual(wrapped.lines.map(line => line.text), ['Alexandra', 'Konstantinopoulou']);
  for (const line of wrapped.lines) assert.ok(line.width_mm <= 40 + 1e-6);
  assert.ok(wrapped.lines[1].baseline_mm > wrapped.lines[0].baseline_mm);
});

test('text alignment positions lines inside the box', () => {
  const page = def([text({ align: 'right', overflow: 'truncate', font_size_pt: 10 })]);
  const block = layoutTextBlock(page.elements[0], 'Ann');
  assert.ok(Math.abs(block.lines[0].x_mm + block.lines[0].width_mm - 55) < 1e-6);
  const centred = layoutTextBlock({ ...page.elements[0], align: 'center' }, 'Ann');
  assert.ok(Math.abs(centred.lines[0].x_mm - (5 + (50 - centred.lines[0].width_mm) / 2)) < 1e-6);
});

test('non-Latin-1 characters render without breaking PDF output', async () => {
  const definition = def([text({ text: '{{full_name}}' })]);
  const out = await renderBadge(payload(definition, { full_name: 'Zoë Łukasz “Quote” 名前' }), { format: 'pdf' });
  assert.ok((await PDFDocument.load(out.body)).getPageCount() === 1);
});

test('payload validation rejects tampering and missing images', async () => {
  const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#ff0000' } }).png().toBuffer();
  const sha = createHash('sha256').update(png).digest('hex');
  const id = '11111111-1111-4111-8111-111111111111';
  const definition = def([{ id: 'img', type: 'image', x_mm: 5, y_mm: 5, width_mm: 20, height_mm: 20, asset_id: id, asset_sha256: sha }]);
  assert.throws(() => payload(definition, {}, {}), /not available/);
  const good = payload(definition, {}, { [id]: { mime_type: 'image/png', data_base64: png.toString('base64'), sha256: sha } });
  const rendered = await renderBadge(good, { format: 'png', dpi: 300 });
  const { data, info } = await sharp(rendered.body).raw().toBuffer({ resolveWithObject: true });
  const centre = (Math.round(15 / MM_PER_INCH * 300) * info.width + Math.round(15 / MM_PER_INCH * 300)) * info.channels;
  assert.deepEqual([data[centre], data[centre + 1], data[centre + 2]], [255, 0, 0]);
  const other = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#00ff00' } }).png().toBuffer();
  assert.throws(() => validateRenderPayload({ ...good, assets: { [id]: { mime_type: 'image/png', data_base64: other.toString('base64') } } }), /integrity/);
  assert.throws(() => validateRenderPayload({ ...good, render_version: 99 }), /render_version/);
  assert.throws(() => validateRenderPayload({ ...good, values: { email: 'x' } }), /unknown field/);
  assert.throws(() => validateRenderPayload({ ...good, values: { full_name: 5 } }), /must be a string/);
});

test('PNG and PDF are produced from the same layout (text pixels land in the same box)', async () => {
  const definition = def([text({ text: 'MMMMMMMM', x_mm: 10, y_mm: 40, width_mm: 66, height_mm: 20, font_size_pt: 30, bold: true, color: '#000000' })]);
  const out = await renderBadge(payload(definition), { format: 'png', dpi: 150 });
  const { data, info } = await sharp(out.body).greyscale().raw().toBuffer({ resolveWithObject: true });
  let minX = Infinity, maxX = -1, minY = Infinity, maxY = -1;
  for (let y = 0; y < info.height; y += 1) for (let x = 0; x < info.width; x += 1) {
    if (data[y * info.width + x] < 128) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  }
  const mm = px => px / 150 * MM_PER_INCH;
  const line = layoutBadge(definition, {}).ops.find(op => op.id === 't').lines[0];
  assert.ok(mm(minX) >= 10 - 1 && mm(maxX) <= 76 + 1, `ink x ${mm(minX)}..${mm(maxX)}`);
  assert.ok(Math.abs(mm(maxX) - mm(minX) - line.width_mm) < line.width_mm * 0.08, 'rendered width matches measured width');
  assert.ok(mm(minY) >= 40 - 1 && mm(maxY) <= 60 + 1, `ink y ${mm(minY)}..${mm(maxY)}`);
});

test('PNG text uses bundled outlines, never system fonts', async t => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const dir = mkdtempSync(path.join(tmpdir(), 'badge-nofonts-'));
  const conf = path.join(dir, 'fonts.conf');
  writeFileSync(conf, `<?xml version="1.0"?><fontconfig><cachedir>${dir}</cachedir></fontconfig>`);
  // A child process with an empty fontconfig behaves like a host with no fonts.
  const script = `
    import sharp from 'sharp';
    import { renderBadge, normalizeBadgeDefinition, buildRenderPayload } from ${JSON.stringify(new URL('./index.js', import.meta.url).href)};
    const definition = normalizeBadgeDefinition({ width_mm: 86, height_mm: 120, elements: [
      { id: 't', type: 'text', text: 'Hello Badge', x_mm: 5, y_mm: 20, width_mm: 76, height_mm: 20, font_size_pt: 30, overflow: 'shrink', color: '#000000' }] });
    const out = await renderBadge(buildRenderPayload({ template: { id: 'x', version: 1, name: 'T' }, definition, values: {} }), { format: 'png', dpi: 150 });
    const { data, info } = await sharp(out.body).greyscale().raw().toBuffer({ resolveWithObject: true });
    let ink = 0; for (const v of data) if (v < 128) ink += 1;
    process.stdout.write(JSON.stringify({ ink, total: info.width * info.height }));`;
  const result = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    env: { ...process.env, FONTCONFIG_FILE: conf }, cwd: path.dirname(new URL(import.meta.url).pathname),
  }).toString());
  // Real glyphs cover a few % of the line box; no text or stretched boxes would not.
  assert.ok(result.ink > 2000, `text was drawn (${result.ink} dark pixels)`);
  t.diagnostic(`dark pixels without system fonts: ${result.ink}`);
});
