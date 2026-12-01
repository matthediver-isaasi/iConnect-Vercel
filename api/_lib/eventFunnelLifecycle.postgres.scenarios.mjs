import assert from 'node:assert/strict';

export async function exerciseFunnelLifecycle({ db, connect, uuid, tenant, sql }) {
  await db.query(await sql('202712050001_event_funnel_lifecycle.sql'));
  const event = uuid(9950), draft = uuid(9951), block = uuid(9952), parent = uuid(9953);
  await db.query(`INSERT INTO event(id,tenant_id,pricing_config,available_seats,is_unlimited_registration)
    VALUES($1,$2,'{"ticket_classes":[{"id":"S"}]}',0,true)`, [event, tenant]);
  const graph = { version: 1, tenantId: tenant, reservationSeconds: 900, invoiceMode: 'per_event', entry: 'source', nodes: [
    { id: 'source', type: 'source', event: { id: event, kind: 'simple', tenantId: tenant }, ticketIds: ['S'], requires: [], accept: 'checkout' },
    { id: 'checkout', type: 'checkout' },
  ] };
  const bg = { version: 1, kind: 'block', tenantId: tenant, entry: 'start', nodes: [
    { id: 'start', type: 'start', accept: 'end' }, { id: 'end', type: 'continue' },
  ] };
  const save = (id, g = graph) => db.query(`SELECT event_funnel_save_definition($1,$2,'fixture',0,'Lifecycle fixture',$3,'{"positions":{}}')`,
    [tenant, id, g]);
  const lifecycle = async (id, action, rev = 1, t = tenant, client = db) =>
    (await client.query(`SELECT event_funnel_lifecycle($1,$2,'fixture',$3,$4) r`, [t, id, rev, action])).rows[0].r;
  const conflict = fn => assert.rejects(fn, { code: 'PT409' });
  await save(draft);
  const original = (await db.query('SELECT * FROM event_funnel_definition WHERE id=$1', [draft])).rows[0];
  const archived = await lifecycle(draft, 'archive');
  assert.ok(archived.archived_at); assert.equal(archived.revision, 2);
  assert.deepEqual(archived.graph, original.graph);
  assert.equal(archived.published_version_id, original.published_version_id);
  await conflict(() => lifecycle(draft, 'delete')); // stale revision
  await assert.rejects(() => lifecycle(draft, 'restore', 2, uuid(9999)), { code: 'PT404' });
  const restored = await lifecycle(draft, 'restore', 2);
  assert.equal(restored.archived_at, null); assert.equal(restored.revision, 3);
  assert.equal((await lifecycle(draft, 'delete', 3)).deleted, true);
  assert.equal((await db.query('SELECT count(*)::int n FROM event_funnel_definition WHERE id=$1', [draft])).rows[0].n, 0);

  // Both active and archived unused step blocks may be deleted.
  await save(block, bg);
  await lifecycle(block, 'archive');
  await lifecycle(block, 'delete', 2);
  await save(block, bg);
  const linked = { ...graph, nodes: [
    { ...graph.nodes[0], accept: 'go' }, { id: 'go', type: 'link', blockId: block, accept: 'checkout' }, graph.nodes[1],
  ] };
  await save(parent, linked);
  await lifecycle(parent, 'archive');
  await conflict(() => lifecycle(block, 'delete'));
  await lifecycle(block, 'archive');
  await conflict(() => lifecycle(block, 'delete', 2));
  // Archival does not make a linked block unavailable to saves.
  const anotherParent = uuid(9954);
  await save(anotherParent, linked);
  await lifecycle(parent, 'delete', 2);
  await lifecycle(anotherParent, 'delete');
  await lifecycle(block, 'delete', 2);

  // Event-linked drafts must be detached explicitly, never silently unlinked.
  await save(draft);
  await db.query(`SELECT event_funnel_set_event_link($1,'simple',$2,$3,NULL,0,'fixture')`, [tenant, event, draft]);
  await conflict(() => lifecycle(draft, 'delete'));
  await lifecycle(draft, 'archive');
  assert.equal((await db.query(`SELECT definition_id FROM event_funnel_event_link WHERE tenant_id=$1 AND event_id=$2`, [tenant, event])).rows[0].definition_id, draft);
  await db.query(`SELECT event_funnel_set_event_link($1,'simple',$2,NULL,NULL,1,'fixture')`, [tenant, event]);
  await lifecycle(draft, 'delete', 2);

  // Published history and active sessions stay byte-for-byte unchanged.
  const published = (await db.query(`SELECT * FROM event_funnel_definition WHERE tenant_id=$1 AND published_version_id IS NOT NULL LIMIT 1`, [tenant])).rows[0];
  const versionsBefore = (await db.query(`SELECT to_jsonb(v) v FROM event_funnel_version v WHERE definition_id=$1 ORDER BY id`, [published.id])).rows;
  const sessionsBefore = (await db.query(`SELECT to_jsonb(s) s FROM event_funnel_session s ORDER BY id`)).rows;
  const entriesBefore = (await db.query(`SELECT to_jsonb(e) e FROM event_funnel_entry e ORDER BY event_id`)).rows;
  const p = await lifecycle(published.id, 'archive', published.revision);
  await conflict(() => lifecycle(published.id, 'delete', p.revision));
  await conflict(() => db.query(`DELETE FROM event_funnel_definition WHERE id=$1`, [published.id]));
  assert.deepEqual((await db.query(`SELECT to_jsonb(v) v FROM event_funnel_version v WHERE definition_id=$1 ORDER BY id`, [published.id])).rows, versionsBefore);
  assert.deepEqual((await db.query(`SELECT to_jsonb(s) s FROM event_funnel_session s ORDER BY id`)).rows, sessionsBefore);
  assert.deepEqual((await db.query(`SELECT to_jsonb(e) e FROM event_funnel_entry e ORDER BY event_id`)).rows, entriesBefore);

  // A concurrent new link holds FOR SHARE on its block; deletion must wait,
  // then see the committed reference and reject, not leave a dangling link.
  await save(block, bg);
  const writer = await connect(), deleter = await connect();
  await writer.query('BEGIN');
  await writer.query(`SELECT event_funnel_save_definition($1,$2,'fixture',0,'Concurrent parent',$3,'{"positions":{}}')`, [tenant, parent, linked]);
  const rejected = conflict(() => lifecycle(block, 'delete', 1, tenant, deleter));
  await writer.query('COMMIT');
  await rejected;
  // Reverse order: deletion commits first, so a new link is rejected.
  await lifecycle(parent, 'delete');
  await writer.query('BEGIN');
  await lifecycle(block, 'delete', 1, tenant, writer);
  const missing = assert.rejects(deleter.query(
    `SELECT event_funnel_save_definition($1,$2,'fixture',0,'Late parent',$3,'{"positions":{}}')`,
    [tenant, parent, linked]), { code: '22023' });
  await writer.query('COMMIT'); await missing;
  for (const role of ['anon', 'authenticated']) {
    assert.equal((await db.query(`SELECT has_function_privilege($1,'public.event_funnel_lifecycle(uuid,uuid,text,integer,text)','EXECUTE') ok`, [role])).rows[0].ok, false);
    assert.equal((await db.query(`SELECT has_function_privilege($1,'public.event_funnel_delete_guard()','EXECUTE') ok`, [role])).rows[0].ok, false);
  }
}
