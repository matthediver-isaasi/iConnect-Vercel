import assert from 'node:assert/strict';
import { keys, blank, pick, TENANT } from './bnms-invoice-address-preview.mjs';
import { invoicingAddressError } from '../../shared/invoicingAddress.js';

export function planImport(source, members, addresses) {
  assert.equal(new Set(source.map(r => r.memberId)).size, source.length, 'Duplicate source identity');
  return source.map(row => {
    assert.deepEqual(row.errors, [], 'Invalid source row');
    const owners = members.filter(m => m.id === row.memberId);
    assert.equal(owners.length, 1, 'Missing/ambiguous member');
    assert.equal(owners[0].tenant_id, TENANT, 'Member must be directly BNMS-owned');
    const targets = addresses.filter(a => a.owner_id === row.memberId);
    assert.ok(targets.length <= 1, 'Ambiguous address ownership');
    if (targets.length) {
      assert.equal(targets[0].tenant_id, TENANT);
      assert.equal(targets[0].owner_type, 'member');
    }
    const before = pick(targets[0]);
    assert.equal(invoicingAddressError(before), null, 'Invalid saved address');
    const existing = keys.some(k => !blank(before[k]));
    const complete = ['invoicing_address_line1', 'invoicing_city', 'invoicing_country', 'invoicing_postal_code']
      .every(k => !blank(row.proposed[k]));
    const patch = Object.fromEntries(keys.filter(k => !blank(row.proposed[k])).map(k => [k, row.proposed[k]]));
    const after = { ...before, ...patch };
    assert.equal(invoicingAddressError(after), null);
    for (const k of keys) if (blank(row.proposed[k])) assert.equal(after[k], before[k], 'Blank must preserve saved value');
    return { ...row, owner: owners[0], targetPresent: targets.length === 1, before, after, patch,
      existing, complete, selected: existing || complete };
  });
}

export function compareAndSwapFilters(row) {
  const params = new URLSearchParams({ tenant_id: `eq.${TENANT}`, owner_type: 'eq.member', owner_id: `eq.${row.memberId}` });
  for (const key of keys) params.set(key, row.before[key] === null ? 'is.null' : `eq.${row.before[key]}`);
  return params;
}

export function importSummary(rows) {
  const selected = rows.filter(r => r.selected);
  return { source: rows.length, selected: selected.length, excludedIncomplete: rows.length - selected.length,
    completeSource: rows.filter(r => r.complete).length, existingPartial: rows.filter(r => r.existing).length,
    incompleteExistingIncluded: selected.filter(r => !r.complete).length,
    additions: selected.filter(r => !r.targetPresent).length,
    updates: selected.filter(r => r.targetPresent && keys.some(k => r.before[k] !== r.after[k])).length,
    unchanged: selected.filter(r => r.targetPresent && keys.every(k => r.before[k] === r.after[k])).length,
    preservedPopulatedFields: selected.reduce((n, r) => n + keys.filter(k => blank(r.proposed[k]) && !blank(r.before[k])).length, 0),
    clearedPopulatedFields: selected.reduce((n, r) => n + keys.filter(k => !blank(r.before[k]) && blank(r.after[k])).length, 0) };
}
