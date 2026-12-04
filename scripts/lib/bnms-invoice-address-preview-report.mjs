import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { keys, hash } from './bnms-invoice-address-preview.mjs';

// JSON spelling distinguishes null, empty string, whitespace and literal text.
// ExcelJS string values cannot become formulas or hyperlink objects.
export const literal = value => JSON.stringify(value ?? null);

export async function reviewWorkbook(manifest) {
  const book = new ExcelJS.Workbook();
  book.creator = 'Private BNMS address preview';
  const add = (name, headers, data) => {
    const sheet = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1, xSplit: 2 }] });
    sheet.addRow(headers);
    for (const values of data) sheet.addRow(values.map(v => {
      assert.ok(typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean', 'Only safe literal report cells');
      assert.ok(String(v).length <= 32767, 'Report cell too long; do not truncate');
      return v;
    }));
    sheet.getRow(1).eachCell(c => {
      c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF24476B' } };
    });
    sheet.columns.forEach((c, i) => { c.width = i < 2 ? 40 : 30; });
    sheet.eachRow(row => { row.alignment = { vertical: 'top', wrapText: true }; });
    sheet.autoFilter = { from: 'A1', to: { row: sheet.rowCount, column: headers.length } };
    return sheet;
  };
  add('Summary', ['Measure', 'Value'], [
    ['PRIVATE — approval preview only', 'No import authorised or performed. No database, legacy address, provider contact or invoice changes. No emails/workflows executed.'],
    ['Source SHA256', manifest.sourceHash], ['Destination project', manifest.project],
    ['Tenant', `${manifest.tenant.name} / ${manifest.tenant.slug} / ${manifest.tenant.id}`],
    ['Captured UTC', manifest.capturedAt], ['Review manifest SHA256', hash(manifest)],
    ['Snapshot SHA256', manifest.snapshotHash],
    ['Connection method', manifest.connectionMethod || 'Synthetic test snapshot'],
    ...Object.entries(manifest.summary).map(([k, v]) => [k, typeof v === 'object' ? JSON.stringify(v) : v]),
    ['Incomplete definition', 'Missing/blank line 1, city, country or postal code. Line 2 and region are optional. This is a review flag, not invented data.'],
    ['Primary outcomes', 'Mutually exclusive; incomplete, role/cohort and clearing flags overlap these outcomes. Every source row is retained, including CPD Guest.'],
    ['Cell spelling', 'Address and identity evidence uses JSON literal text: null = blank cell/absent value; "" = empty string; "text" = populated. Spaces are preserved inside quotes.'],
    ['Comparison', 'Exact original text, with only null/empty string treated as equivalent blanks. No trimming, standardisation or legacy parsing.'],
    ['Approval', 'Approve exact source rows and six-field values against this manifest, separately confirming cohorts, incomplete rows, replacements and clears. No row is pre-approved.'],
    ['Future import', 'Must revalidate current member, direct tenancy, roles and protected before-values against this snapshot; stop on drift. Separate implementation/authorisation required.'],
    ['History check', manifest.historyNote],
    ['Excluded older-audit rules', 'No historical exclusion or approval is carried forward. Non-active/missing/inconsistent roles are flagged, not silently omitted.'],
  ]);
  const headers = ['Source row', 'Member ID (source literal)', 'Primary outcome', 'Ownership', 'Role evidence (literal)',
    'Member state (literal)', 'Private target existed', 'Incomplete', 'Missing components', 'Review flags',
    'Blocked reasons', 'Approval status', ...keys.flatMap(k => [`BEFORE ${k} (literal)`, `PROPOSED ${k} (literal)`, `${k} transition`])];
  const data = r => [r.sourceRow, literal(r.sourceMemberId), r.outcome, r.ownership, literal(r.roleEvidence),
    literal(r.owner), r.targetPresent, r.incomplete, r.missing.join('; '), r.flags.join('; '), r.errors.join('; '), r.approval,
    ...keys.flatMap(k => [literal(r.before[k]), literal(r.proposed[k]), r.differences.find(d => d.key === k)?.kind || 'unchanged'])];
  const all = add('All source rows', headers, manifest.rows.map(data));
  all.eachRow((row, n) => {
    if (n === 1) return;
    const r = manifest.rows[n - 2];
    if (r.outcome === 'blocked' || r.flags.length) {
      row.getCell(3).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: r.outcome === 'blocked' ? 'FFFFC7CE' : 'FFFFEB9C' } };
    }
    keys.forEach((key, i) => {
      const d = r.differences.find(d => d.key === key);
      if (d || r.missing.includes(key)) row.getCell(14 + i * 3).fill = {
        type: 'pattern', pattern: 'solid', fgColor: { argb: d?.kind === 'value-to-blank' ? 'FFFFC7CE' : 'FFFFEB9C' },
      };
    });
  });
  add('Field changes', ['Source row', 'Member ID (literal)', 'Primary outcome', 'Field', 'Transition', 'Before (literal)', 'Proposed (literal)'],
    manifest.rows.flatMap(r => r.differences.map(d => [r.sourceRow, literal(r.sourceMemberId), r.outcome, d.key, d.kind, literal(d.before), literal(d.proposed)])));
  const bytes = await book.xlsx.writeBuffer();
  const reopened = new ExcelJS.Workbook();
  await reopened.xlsx.load(bytes);
  assert.equal(reopened.getWorksheet('All source rows').rowCount, manifest.rows.length + 1);
  const expectedRows = [null, ...manifest.rows.map(data)];
  reopened.getWorksheet('All source rows').eachRow((row, n) => {
    if (n > 1) assert.deepEqual(row.values.slice(1), expectedRows[n - 1], 'Report round-trip mismatch');
  });
  for (const sheet of reopened.worksheets) sheet.eachRow(row => row.eachCell(c => {
    assert.notEqual(c.type, ExcelJS.ValueType.Formula);
    assert.notEqual(c.type, ExcelJS.ValueType.Hyperlink);
  }));
  return bytes;
}
