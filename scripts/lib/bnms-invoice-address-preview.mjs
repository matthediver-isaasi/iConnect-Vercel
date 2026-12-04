// Workbook-only dry run. No application, provider or historical audit imports.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import ExcelJS from 'exceljs';
import { INVOICING_ADDRESS_KEYS as keys, invoicingAddressError } from '../../shared/invoicingAddress.js';

export { keys };
export const TENANT = 'ff2df806-b321-4254-b651-3af11fccf1db';
export const SOURCE_HASH = '0c8d7bc81d7022d2a4399ddf211339d5b59c49c8974a7e1d12471e6e2a30f520';
export const SOURCE_PATH = 'attached_assets/BNMS_Missing_Invoice_Address_Import_1796377096551.xlsx';
export const mapping = Object.freeze({
  member_id: 'identity only',
  'Invoice address line 1': 'invoicing_address_line1',
  'Invoice address line 2': 'invoicing_address_line2',
  'Invoice city': 'invoicing_city',
  'Invoice country': 'invoicing_country',
  'Invoice county/state': 'invoicing_region',
  'Invoice post/zip code': 'invoicing_postal_code',
});
export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export const hash = value => digest(JSON.stringify(value));
export const blank = value => value == null || (typeof value === 'string' && !value.trim());
export const pick = row => Object.fromEntries(keys.map(k => [k, row?.[k] ?? null]));
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function parseSource(bytes, expectedHash = SOURCE_HASH) {
  assert.equal(digest(bytes), expectedHash, 'Source SHA256 mismatch');
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(bytes);
  assert.deepEqual(book.worksheets.map(s => s.name), ['Import'], 'Unexpected source sheets');
  const sheet = book.getWorksheet('Import');
  assert.equal(sheet.columnCount, 7, 'Unexpected source columns');
  assert.deepEqual(sheet.getRow(1).values.slice(1), Object.keys(mapping), 'Exact headers/order required');
  const rows = [];
  for (let n = 2; n <= sheet.rowCount; n++) {
    const cells = Object.keys(mapping).map((_, i) => sheet.getRow(n).getCell(i + 1));
    const errors = [];
    const raw = cells.map(cell => {
      if (cell.type === ExcelJS.ValueType.Formula) errors.push('Formula cell prohibited');
      if (cell.value !== null && typeof cell.value !== 'string') errors.push('Only literal text or blank cells allowed');
      return cell.value;
    });
    const memberId = typeof raw[0] === 'string' ? raw[0].toLowerCase() : null;
    if (!memberId || !uuid.test(memberId)) errors.push('Invalid member UUID');
    const proposed = Object.fromEntries(Object.entries(mapping).slice(1).map(([header, key], i) => [key, raw[i + 1]]));
    const validation = invoicingAddressError(proposed);
    if (validation) errors.push(validation);
    rows.push({ sourceRow: n, sourceMemberId: raw[0], memberId, proposed, errors: [...new Set(errors)] });
  }
  const counts = new Map();
  for (const row of rows) if (row.memberId) counts.set(row.memberId, (counts.get(row.memberId) || 0) + 1);
  for (const row of rows) if (counts.get(row.memberId) > 1) row.errors.push('Duplicate source member UUID');
  return rows;
}

export function compareRows(source, snapshot) {
  assert.equal(snapshot.tenant.id, TENANT);
  const members = new Map();
  for (const m of snapshot.members) {
    if (!members.has(m.id)) members.set(m.id, []);
    members.get(m.id).push(m);
  }
  const roles = new Map(snapshot.roles.map(r => [r.id, r]));
  return source.map(s => {
    const owners = members.get(s.memberId) || [];
    const owner = owners.length === 1 ? owners[0] : null;
    const targets = snapshot.addresses.filter(a => a.owner_id === s.memberId);
    const ownTargets = targets.filter(a => a.tenant_id === TENANT && a.owner_type === 'member');
    const errors = [...s.errors];
    let ownership = 'unmatched';
    if (owners.length > 1) { ownership = 'ambiguous'; errors.push('Ambiguous member ownership'); }
    else if (!owner) errors.push('Unmatched member UUID');
    else if (owner.tenant_id === TENANT) ownership = 'direct BNMS';
    else if (owner.tenant_id == null && owner.organization_tenant_id === TENANT) {
      ownership = 'indirect BNMS only'; errors.push('Inherited organisation tenancy is not direct ownership');
    } else {
      ownership = 'non-BNMS'; errors.push('Member is not directly BNMS-owned');
    }
    if (targets.some(a => a.tenant_id !== TENANT || a.owner_type !== 'member') || ownTargets.length > 1) {
      errors.push('Ambiguous or inconsistent protected-address ownership');
    }
    const before = ownTargets.length === 1 ? pick(ownTargets[0]) : pick(null);
    const beforeError = invoicingAddressError(before);
    if (beforeError) errors.push(`Invalid existing address: ${beforeError}`);
    const assignments = snapshot.secondary.filter(r => r.member_id === s.memberId);
    const roleIds = [...new Set([owner?.role_id, ...assignments.map(r => r.role_id)].filter(Boolean))];
    const roleEvidence = roleIds.map(id => roles.get(id) || { id, name: 'Unknown role', tenant_id: null });
    const flags = [];
    if (roleEvidence.some(r => r.name === 'CPD Guest')) flags.push('CPD Guest — explicit cohort approval required');
    if (!owner?.role_id || roleEvidence.some(r => !r.tenant_id || r.tenant_id !== TENANT)) flags.push('Missing or inconsistent role — explicit review required');
    if (owner?.status && owner.status !== 'active') flags.push(`Member status ${owner.status} — explicit review required`);
    const missing = ['invoicing_address_line1', 'invoicing_city', 'invoicing_country', 'invoicing_postal_code'].filter(k => blank(s.proposed[k]));
    if (missing.length) flags.push('Incomplete source address — no values invented');
    const differences = keys.flatMap(key => {
      // Null and empty strings both denote blanks, but raw differences remain
      // visible (including whitespace); no trimming, case-folding or guessing.
      if ((before[key] ?? '') === (s.proposed[key] ?? '')) return [];
      const kind = blank(before[key]) && !blank(s.proposed[key]) ? 'blank-to-value'
        : !blank(before[key]) && blank(s.proposed[key]) ? 'value-to-blank'
        : blank(before[key]) && blank(s.proposed[key]) ? 'blank-representation' : 'value-to-value';
      return [{ key, kind, before: before[key], proposed: s.proposed[key] }];
    });
    const existing = keys.some(k => !blank(before[k]));
    const outcome = errors.length ? 'blocked' : !differences.length ? 'unchanged'
      : existing ? 'changed existing address' : 'prospective addition';
    if (outcome === 'changed existing address') flags.push('Existing/partial address replacement — explicit approval required');
    if (differences.some(d => d.kind === 'value-to-blank')) flags.push('Clears existing data — explicit approval required');
    return { ...s, errors, owner, ownership, roleEvidence, secondaryRoles: assignments,
      targetPresent: ownTargets.length === 1, before, missing, incomplete: missing.length > 0,
      differences, outcome, flags, approval: outcome === 'blocked' ? 'BLOCKED — do not import'
        : outcome === 'unchanged' ? 'No change proposed' : 'HOLD — exact row/field approval and fresh revalidation required' };
  });
}

export function summarize(rows) {
  const outcomes = Object.fromEntries(['prospective addition', 'changed existing address', 'unchanged', 'blocked']
    .map(k => [k, rows.filter(r => r.outcome === k).length]));
  assert.equal(Object.values(outcomes).reduce((a, b) => a + b, 0), rows.length);
  const transitions = Object.fromEntries(['blank-to-value', 'value-to-value', 'value-to-blank', 'blank-representation']
    .map(k => [k, rows.flatMap(r => r.differences).filter(d => d.kind === k).length]));
  return { total: rows.length, outcomes, incomplete: rows.filter(r => r.incomplete).length,
    cpdGuest: rows.filter(r => r.roleEvidence.some(role => role.name === 'CPD Guest')).length,
    reviewFlagged: rows.filter(r => r.flags.length).length,
    rowsClearingData: rows.filter(r => r.differences.some(d => d.kind === 'value-to-blank')).length,
    ownership: Object.fromEntries([...new Set(rows.map(r => r.ownership))].map(k => [k, rows.filter(r => r.ownership === k).length])),
    sourceBlanks: Object.fromEntries(keys.map(k => [k, rows.filter(r => blank(r.proposed[k])).length])), transitions };
}
