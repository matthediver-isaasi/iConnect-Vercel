import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';
import { TENANT, mapping, keys, parseSource, digest, compareRows, summarize, hash } from './lib/bnms-invoice-address-preview.mjs';
import { SQL, reader, captureSnapshot } from './lib/bnms-invoice-address-preview-db.mjs';
import { reviewWorkbook, literal } from './lib/bnms-invoice-address-preview-report.mjs';
import { managedRequest, replayManagedSnapshot } from './lib/bnms-invoice-preview-managed.mjs';
import { INVOICING_ADDRESS_FIELDS, invoicingAddressError } from '../shared/invoicingAddress.js';

const id = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const role = { id: other, tenant_id: TENANT, name: 'Member' };
const addr = Object.fromEntries(keys.map(k => [k, null]));
const proposed = { ...addr, invoicing_address_line1: ' 1 Main Street ', invoicing_city: 'City',
  invoicing_country: 'Country', invoicing_region: 'Region', invoicing_postal_code: 'ZIP' };
const member = { id, tenant_id: TENANT, organization_id: null, role_id: other, status: 'active' };
const source = (values = {}) => ({ sourceRow: 2, sourceMemberId: id, memberId: id, proposed: { ...proposed }, errors: [], ...values });
const snapshot = (values = {}) => ({ tenant: { id: TENANT }, members: [{ ...member }], addresses: [], secondary: [], roles: [role], ...values });
const compare = (s = source(), snap = snapshot()) => compareRows([s], snap)[0];
const address = values => ({ tenant_id: TENANT, owner_type: 'member', owner_id: id, ...addr, ...values });
async function workbook(rows, headers = Object.keys(mapping)) {
  const b = new ExcelJS.Workbook(), s = b.addWorksheet('Import');
  s.addRow(headers); rows.forEach(r => s.addRow(r));
  const bytes = await b.xlsx.writeBuffer();
  return parseSource(bytes, digest(bytes));
}

test('exact header mapping keeps country separate from region and preserves literal text', async () => {
  const [row] = await workbook([[id, '  1  Street ', null, 'City', 'Country', 'County/State', 'ZIP']]);
  assert.equal(row.proposed.invoicing_country, 'Country');
  assert.equal(row.proposed.invoicing_region, 'County/State');
  assert.equal(row.proposed.invoicing_address_line1, '  1  Street ');
  assert.equal(row.proposed.invoicing_address_line2, null);
  assert.deepEqual(row.errors, []);
  await assert.rejects(workbook([[id]], [...Object.keys(mapping)].reverse()), /headers/);
  await assert.rejects(parseSource(Buffer.from('wrong')), /SHA256/);
});

test('invalid UUIDs, duplicate UUIDs, formulas and typed cells are blocked individually', async () => {
  const rows = await workbook([[id, 'a'], [id.toUpperCase(), 'b'], ['not-an-id', 'c'], [other, { formula: '1+1', result: 2 }]]);
  assert.ok(rows[0].errors.includes('Duplicate source member UUID'));
  assert.ok(rows[1].errors.includes('Duplicate source member UUID'));
  assert.ok(rows[2].errors.includes('Invalid member UUID'));
  assert.ok(rows[3].errors.includes('Formula cell prohibited'));
  const [numeric] = await workbook([[id, 12]]);
  assert.ok(numeric.errors.length);
  for (const r of rows) assert.equal(compare(r).outcome, 'blocked');
});

test('every validator limit and control-character/type boundary blocks invalid source', async () => {
  for (const field of INVOICING_ADDRESS_FIELDS) {
    for (const invalid of ['x'.repeat(field.maxLength + 1), 'a\nb', '\u007f', 123, { text: 'x' }]) {
      assert.ok(invoicingAddressError({ [field.key]: invalid }), field.key);
      // ExcelJS's writer strips DEL and serializes arbitrary objects as text;
      // test those validator boundaries directly, not after writer coercion.
      if (invalid === '\u007f' || typeof invalid === 'object') continue;
      const b = new ExcelJS.Workbook(), s = b.addWorksheet('Import');
      s.addRow(Object.keys(mapping));
      const values = [id, ...Object.entries(mapping).slice(1).map(([, key]) => key === field.key ? invalid : proposed[key])];
      s.addRow(values);
      const bytes = await b.xlsx.writeBuffer();
      const [row] = await parseSource(bytes, digest(bytes));
      assert.ok(row.errors.length, field.key);
    }
    const p = { ...proposed, [field.key]: 'x'.repeat(field.maxLength) };
    assert.notEqual(compare(source({ proposed: p })).outcome, 'blocked');
  }
});

test('unmatched, cross-tenant, indirect and ambiguous ownership never become candidates', () => {
  for (const members of [[], [{ ...member, tenant_id: other }], [{ ...member, tenant_id: null, organization_tenant_id: TENANT }], [member, member]]) {
    assert.equal(compare(source(), snapshot({ members })).outcome, 'blocked');
  }
  assert.equal(compare(source(), snapshot({ addresses: [address({ tenant_id: other })] })).outcome, 'blocked');
  assert.equal(compare(source(), snapshot({ addresses: [address({}), address({})] })).outcome, 'blocked');
});

test('additions, unchanged and existing partial replacements are distinct and held', () => {
  assert.equal(compare().outcome, 'prospective addition');
  assert.match(compare().approval, /^HOLD/);
  assert.equal(compare(source(), snapshot({ addresses: [address(proposed)] })).outcome, 'unchanged');
  const partial = compare(source(), snapshot({ addresses: [address({ invoicing_city: 'Old City' })] }));
  assert.equal(partial.outcome, 'changed existing address');
  assert.ok(partial.flags.some(f => f.includes('partial')));
  assert.ok(partial.differences.some(d => d.kind === 'value-to-value'));
  const invalidBefore = compare(source(), snapshot({ addresses: [address({ invoicing_city: 7 })] }));
  assert.equal(invalidBefore.outcome, 'blocked');
});

test('blanks, missing required parts, exact case and whitespace, and clears stay explicit', () => {
  const row = compare(source({ proposed: { ...addr, invoicing_address_line1: '' } }), snapshot({ addresses: [address(proposed)] }));
  assert.equal(row.incomplete, true);
  assert.equal(row.outcome, 'changed existing address');
  assert.ok(row.differences.some(d => d.kind === 'value-to-blank'));
  assert.ok(row.flags.some(f => f.includes('Clears')));
  assert.equal(literal(null), 'null'); assert.equal(literal(''), '""'); assert.equal(literal(' '), '" "');
  const spaces = compare(source({ proposed: { ...addr, invoicing_address_line1: ' ' } }));
  assert.equal(spaces.differences[0].kind, 'blank-representation');
  const caseChange = compare(source({ proposed: { ...proposed, invoicing_city: 'CITY' } }), snapshot({ addresses: [address(proposed)] }));
  assert.equal(caseChange.outcome, 'changed existing address');
  const empty = compare(source({ proposed: { ...addr, invoicing_address_line1: '' } }));
  assert.equal(empty.outcome, 'unchanged');
  assert.equal(empty.incomplete, true);
});

test('primary/secondary CPD Guest and other status/role review cohorts are retained', () => {
  const guestRole = { ...role, name: 'CPD Guest' };
  for (const snap of [
    snapshot({ roles: [guestRole] }),
    snapshot({ members: [{ ...member, role_id: null }], roles: [guestRole], secondary: [{ member_id: id, role_id: other }] }),
  ]) {
    const row = compare(source(), snap);
    assert.equal(row.outcome, 'prospective addition');
    assert.ok(row.flags.some(f => f.includes('CPD Guest')));
    assert.equal(summarize([row]).cpdGuest, 1);
  }
  const inactive = compare(source(), snapshot({ members: [{ ...member, status: 'inactive' }] }));
  assert.ok(inactive.flags.some(f => f.includes('inactive')));
  const unknown = compare(source(), snapshot({ roles: [] }));
  assert.ok(unknown.flags.some(f => f.includes('inconsistent role')));
});

test('summary reconciles mutually exclusive outcomes with overlapping flags', () => {
  const rows = [compare(), compare(source(), snapshot({ addresses: [address(proposed)] })),
    compare(source(), snapshot({ members: [] })),
    compare(source({ proposed: addr }), snapshot({ addresses: [address(proposed)] }))];
  const summary = summarize(rows);
  assert.deepEqual(summary.outcomes, { 'prospective addition': 1, 'changed existing address': 1, unchanged: 1, blocked: 1 });
  assert.equal(summary.total, 4); assert.equal(summary.incomplete, 1); assert.equal(summary.rowsClearingData, 1);
});

function mockDB() {
  const queries = [];
  const catalog = [
    ...keys.map(column_name => ({ table_name: 'invoicing_address_private', column_name, data_type: 'text' })),
    { table_name: 'member_role', column_name: 'member_id', data_type: 'uuid' },
  ];
  const client = { query: async (sql, params) => {
    const name = Object.keys(SQL).find(k => SQL[k] === sql);
    assert.ok(name); queries.push({ name, params });
    const data = {
      settings: [{ read_only: 'on', isolation: 'repeatable read', tls: true, captured_at: '2026-12-04T00:00:00Z' }],
      tenant: [{ id: TENANT, name: 'BNMS', slug: 'bnms' }], catalog,
      privacy: [{ rls: true, force_rls: true, anon_read: false, authenticated_read: false, exposed_column_grants: 0 }],
      memberCount: [{ total: 1 }], members: [member], addresses: [], secondary: [],
      roles: [role, { id, name: 'CPD Guest', tenant_id: TENANT }],
    };
    return { rows: data[name] || [] };
  } };
  return { client, queries, catalog };
}

test('live capture uses read-only repeatable-read, bounded complete reads and always rollback', async () => {
  const { client, queries } = mockDB();
  const snap = await captureSnapshot(client, [id]);
  assert.equal(queries[0].name, 'begin'); assert.equal(queries.at(-1).name, 'rollback');
  assert.equal(snap.requested, 1); assert.equal(snap.batches[0].matched, 1);
  assert.deepEqual(snap.journal.map(r => r.statement), queries.map(r => r.name));
  const mismatch = mockDB();
  const original = mismatch.client.query;
  mismatch.client.query = async (sql, params) => sql === SQL.members ? { rows: [] } : original(sql, params);
  await assert.rejects(captureSnapshot(mismatch.client, [id]), /Incomplete member/);
  assert.equal(mismatch.queries.at(-1).name, 'rollback');
  const unknown = mockDB();
  unknown.catalog.push({ table_name: 'other_roles', column_name: 'member_id' });
  await assert.rejects(captureSnapshot(unknown.client, [id]), /Unrecognised/);
});

test('closed query vocabulary rejects writes and arbitrary function calls before dispatch', async () => {
  const { client, queries } = mockDB(), q = reader(client, []);
  for (const sql of ['insert into member values(1)', 'commit', 'select public.send_email()', 'delete', 'toString', '__proto__']) {
    await assert.rejects(q(sql), /Forbidden/);
  }
  assert.equal(queries.length, 0);
  for (const [name, sql] of Object.entries(SQL)) {
    assert.ok(name === 'begin' || name === 'rollback' || /^select /i.test(sql));
    assert.ok(!/\b(insert|update|delete|call|execute|commit|copy|notify)\b/i.test(sql));
  }
});

test('transitive operational imports and network guard exclude audit/app/provider side effects', async () => {
  const paths = ['scripts/preview-bnms-invoice-address-workbook.mjs', 'scripts/lib/bnms-invoice-address-preview-db.mjs',
    'scripts/lib/bnms-invoice-address-preview.mjs', 'scripts/lib/bnms-invoice-address-preview-report.mjs',
    'scripts/lib/member-index-destination.mjs', 'shared/invoicingAddress.js', 'scripts/lib/bnms-invoice-preview-managed.mjs'];
  const allowed = new Set(['node:assert/strict', 'node:crypto', 'node:fs/promises', 'node:child_process',
    'pg', 'exceljs', './lib/member-index-destination.mjs', './lib/bnms-invoice-address-preview.mjs',
    './lib/bnms-invoice-address-preview-db.mjs', './lib/bnms-invoice-address-preview-report.mjs',
    '../../shared/invoicingAddress.js', './bnms-invoice-address-preview.mjs',
    './lib/bnms-invoice-preview-managed.mjs', './bnms-invoice-address-preview-db.mjs']);
  for (const path of paths) {
    const text = await readFile(path, 'utf8');
    for (const match of text.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)) assert.ok(allowed.has(match[1]), match[1]);
    assert.ok(!/\bimport\s*\(/.test(text), 'No dynamic application imports');
  }
  const runner = await readFile(paths[0], 'utf8');
  assert.match(runner, /assert.equal\(url, caURL/);
  assert.match(runner, /HTTP disabled after verified TLS connection/);
  assert.match(runner, /mode === 'direct' \? 3 : 4/);
});

test('managed capture is one read-only transaction with complete bounded SELECTs, no SQL injection or writes', async () => {
  const request = managedRequest([id], true), fixture = mockDB();
  assert.ok(request.query.startsWith(`${SQL.begin};`));
  assert.ok(request.query.endsWith(`${SQL.rollback};`));
  assert.ok(!/\b(insert|update|delete|call|execute|commit|copy|notify)\b/i.test(request.query));
  assert.throws(() => managedRequest(["'; delete from member; --"]));
  const replies = {};
  for (const [i, s] of request.statements.entries()) replies[`q${i}`] = (await fixture.client.query(SQL[s.name], s.parameters)).rows;
  const snap = await replayManagedSnapshot(request, [{ snapshot: replies }]);
  assert.equal(snap.members.length, 1);
  assert.match(snap.connectionMethod, /managed SQL/);
  await assert.rejects(replayManagedSnapshot({ ...request, query: 'select 1' }, [{ snapshot: replies }]), /drift/);
  await assert.rejects(replayManagedSnapshot(request, []), /Missing/);
  const truncated = structuredClone(replies); delete truncated.q1;
  await assert.rejects(replayManagedSnapshot(request, [{ snapshot: truncated }]), /Incomplete/);
  const unsafe = structuredClone(replies); unsafe.q0[0].read_only = 'off';
  await assert.rejects(replayManagedSnapshot(request, [{ snapshot: unsafe }]));
  const largeIds = Array.from({ length: 401 }, (_, n) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`);
  assert.deepEqual(managedRequest(largeIds).statements.filter(s => s.name === 'members').map(s => s.parameters[0].length), [200, 200, 1]);
});

test('reviewed ancillary role evidence is not mistaken for a simultaneous tenant role assignment', async () => {
  const fixture = mockDB();
  for (const column_name of ['member_id', 'opportunity_id', 'role', 'is_primary']) {
    fixture.catalog.push({ table_name: 'opportunity_contact_role', column_name, data_type: 'text' });
  }
  const snap = await captureSnapshot(fixture.client, [id]);
  assert.deepEqual(snap.secondaryTables, ['member_role']);
  fixture.catalog.push({ table_name: 'member', column_name: 'secondary_role_ids', data_type: 'ARRAY' });
  await assert.rejects(captureSnapshot(fixture.client, [id]), /Unrecognised member role/);
});

test('report round-trips safe literal cells, exact before/proposed values and manifest hash', async () => {
  const rows = [compare(source({ proposed: { ...proposed, invoicing_city: '=HYPERLINK("bad")', invoicing_region: '+SUM(1)', invoicing_postal_code: '@x' } }))];
  const manifest = { project: 'synthetic', sourceHash: 'synthetic', snapshotHash: 'synthetic', capturedAt: 'synthetic',
    tenant: { id: TENANT, name: 'BNMS', slug: 'bnms' }, summary: summarize(rows), rows, historyNote: 'synthetic' };
  const bytes = await reviewWorkbook(manifest);
  const b = new ExcelJS.Workbook(); await b.xlsx.load(bytes);
  assert.equal(b.getWorksheet('All source rows').rowCount, 2);
  assert.equal(b.getWorksheet('Summary').getRow(7).getCell(2).value, hash(manifest));
  for (const s of b.worksheets) s.eachRow(r => r.eachCell(c => {
    assert.notEqual(c.type, ExcelJS.ValueType.Formula); assert.notEqual(c.type, ExcelJS.ValueType.Hyperlink);
  }));
});
