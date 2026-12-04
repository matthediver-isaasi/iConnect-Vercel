// Existing Supabase management connection, pinned to the same DEST project.
// One call executes a single repeatable-read/read-only transaction and returns
// only bounded SELECT results. No RPC installation, REST snapshot approximation
// or database mutation is required.
import assert from 'node:assert/strict';
import { SQL, captureSnapshot } from './bnms-invoice-address-preview-db.mjs';
import { TENANT, hash } from './bnms-invoice-address-preview.mjs';

export function managedRequest(ids, withSecondary = false) {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  assert.ok(ids.every(id => uuid.test(id)));
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.length > 0 && ids.length <= 1979);
  const statements = [];
  const add = (name, parameters = []) => statements.push({ name, parameters });
  add('settings'); add('tenant', [TENANT]); add('catalog'); add('privacy');
  for (let offset = 0; offset < ids.length; offset += 200) {
    const batch = ids.slice(offset, offset + 200);
    add('memberCount', [batch]); add('members', [batch]); add('addresses', [batch]);
    if (withSecondary) add('secondary', [batch]);
  }
  add('roles');
  const query = `${SQL.begin};\nselect json_build_object(${statements.map((s, i) => {
    assert.ok(SQL[s.name].startsWith('select '));
    const bind = s.parameters.length ? Array.isArray(s.parameters[0])
      ? `array[${s.parameters[0].map(id => `'${id}'`).join(',')}]::uuid[]` : `'${TENANT}'::uuid` : null;
    const text = bind ? SQL[s.name].replaceAll('$1', bind) : SQL[s.name];
    return `'q${i}',coalesce((select json_agg(result) from (${text}) result),'[]'::json)`;
  }).join(',\n')}) as snapshot;\n${SQL.rollback};`;
  assert.ok(Buffer.byteLength(query) < 2_000_000);
  return { project: 'lvmzliemqnieeoruhkik', ids, withSecondary, statements, query };
}

export async function replayManagedSnapshot(request, raw) {
  // Replay only validates the already captured transaction; it sends no SQL.
  assert.deepEqual(request, managedRequest(request.ids, request.withSecondary), 'Managed request drift');
  assert.equal(raw.length, 1, 'Missing/truncated managed result');
  const data = raw[0].snapshot;
  assert.equal(Object.keys(data).length, request.statements.length, 'Incomplete managed statements');
  let cursor = 0;
  const client = { query: async (text, parameters = []) => {
    if (text === SQL.begin || text === SQL.rollback) return { rows: [] };
    const next = request.statements[cursor];
    assert.ok(next, 'Extra replay query');
    assert.equal(text, SQL[next.name]); assert.deepEqual(parameters, next.parameters);
    const rows = data[`q${cursor++}`];
    assert.ok(Array.isArray(rows), 'Malformed/truncated managed query result');
    return { rows };
  } };
  const snapshot = await captureSnapshot(client, request.ids);
  assert.equal(cursor, request.statements.length, 'Unconsumed managed results');
  return { ...snapshot, connectionMethod: 'Existing Supabase managed SQL connection pinned to DEST; one verified TLS, repeatable-read, read-only transaction ending in rollback',
    managedRequestHash: hash(request), managedResultHash: hash(raw) };
}
