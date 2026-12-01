import assert from 'node:assert/strict';
import { expandFunnelBlocks } from '../../shared/eventFunnelBlocks.mjs';
// Reusable step blocks. Runs after ticket routing and Funnel Groups are
// installed. Fixture readiness is disposable and never applies elsewhere.
export async function exerciseFunnelStepBlocks({ db, uuid, tenant, member, sql }) {
  await db.query(`CREATE OR REPLACE FUNCTION event_funnel_readiness() RETURNS jsonb LANGUAGE sql AS
    $$ SELECT '{"version":1,"purchasing":true}'::jsonb $$`);
  await db.query(await sql('202712010001_event_funnel_step_blocks.sql'));
  const source = uuid(9800), dinner = uuid(9801), workshop = uuid(9802), lunch = uuid(9803);
  const block = uuid(9810), parent = uuid(9811), other = uuid(9812), unused = uuid(9813), routed = uuid(9814);
  for (const id of [source, dinner, workshop, lunch]) {
    await db.query(`INSERT INTO event(id,tenant_id,pricing_config,available_seats,is_unlimited_registration)
      VALUES($1,$2,'{"ticket_classes":[{"id":"S","available_count":20},{"id":"T","available_count":20}]}',0,true)`, [id, tenant]);
  }
  const ev = id => ({ kind: 'simple', id, tenantId: tenant });
  const blockGraph = eventId => ({ version: 1, kind: 'block', tenantId: tenant, entry: 'start', nodes: [
    { id: 'start', type: 'start', accept: 'offer' },
    { id: 'offer', type: 'event', event: ev(eventId), ticketIds: ['S'], requires: [], accept: 'continue', skip: 'continue' },
    { id: 'continue', type: 'continue' },
  ] });
  const parentGraph = (ticket, extra) => ({ version: 1, entryMode: 'ticket_single', tenantId: tenant, entry: 'source',
    reservationSeconds: 900, invoiceMode: 'per_event', nodes: [
      { id: 'source', type: 'source', selectionMode: 'single', event: ev(source), ticketIds: [ticket], requires: [], accept: 'go' },
      { id: 'go', type: 'link', blockId: block, accept: extra ? 'extra' : 'checkout' },
      ...(extra ? [{ id: 'extra', type: 'event', event: ev(extra), ticketIds: ['T'], requires: [], accept: 'checkout', skip: 'checkout' }] : []),
      { id: 'checkout', type: 'checkout' },
    ] });
  const save = (id, graph, revision = 0, name = 'Fixture') => db.query(
    `SELECT event_funnel_save_definition($1,$2,'fixture',$3,$4,$5,'{"positions":{}}') r`, [tenant, id, revision, name, graph]);
  const blocks = async () => new Map((await db.query(`SELECT d.id,v.graph,v.definition_revision FROM event_funnel_definition d
    JOIN event_funnel_version v ON v.id=d.published_version_id WHERE d.kind='block'`)).rows.map(row => [row.id, row.graph]));
  const revisionOf = async id => (await db.query(`SELECT v.definition_revision r FROM event_funnel_definition d
    JOIN event_funnel_version v ON v.id=d.published_version_id WHERE d.id=$1`, [id])).rows[0]?.r;
  const publishParent = async (id, revision) => {
    const authored = (await db.query('SELECT graph FROM event_funnel_definition WHERE id=$1', [id])).rows[0].graph;
    const graph = expandFunnelBlocks(authored, await blocks());
    return (await db.query(`SELECT event_funnel_publish_expanded($1,$2,$3,'fixture','{"version":1}',$4,$5) r`,
      [tenant, id, revision, graph, { [block]: await revisionOf(block) }])).rows[0].r;
  };
  const cascadeInput = async (blockGraphValue, blockRevision) => {
    const rows = (await db.query(`SELECT d.id,v.id version_id,v.authored_graph FROM event_funnel_definition d
      JOIN event_funnel_version v ON v.id=d.published_version_id WHERE v.authored_graph IS NOT NULL ORDER BY d.id`)).rows;
    return rows.map(row => ({ definitionId: row.id, versionId: row.version_id, commercial: { version: 1 },
      graph: expandFunnelBlocks(row.authored_graph, new Map([[block, blockGraphValue]])), blockRevisions: { [block]: blockRevision } }));
  };
  const publishBlock = (revision, parents) => db.query(`SELECT event_funnel_publish_block($1,$2,$3,'fixture',$4) r`,
    [tenant, block, revision, JSON.stringify(parents)]);

  // Blocks save as their own kind; links only target same-tenant blocks.
  await save(block, blockGraph(dinner), 0, 'Dinner block');
  assert.equal((await db.query('SELECT kind FROM event_funnel_definition WHERE id=$1', [block])).rows[0].kind, 'block');
  await assert.rejects(save(other, { ...parentGraph('T'), nodes: parentGraph('T').nodes.map(node =>
    node.type === 'link' ? { ...node, blockId: routed } : node) }), { message: /no longer available/ });
  await save(parent, parentGraph('S'), 0, 'Conference');
  await assert.rejects(save(unused, { ...blockGraph(dinner), nodes: [{ id: 'start', type: 'start', accept: 'go' },
    { id: 'go', type: 'link', blockId: block, accept: 'continue' }, { id: 'continue', type: 'continue' }] }),
  { message: /cannot contain another step block/ });

  // A parent cannot publish until the block is published; a raw link graph never publishes.
  await assert.rejects(db.query(`SELECT event_funnel_publish($1,$2,1,'fixture','{"version":1}')`, [tenant, parent]),
    { message: /must be expanded/ });
  assert.deepEqual((await publishBlock(1, [])).rows[0].r.updated, []);
  const first = await publishParent(parent, 1);
  const published = (await db.query('SELECT * FROM event_funnel_version WHERE id=$1', [first.versionId])).rows[0];
  assert.deepEqual(published.graph.nodes.map(node => node.id), ['source', 'go__offer', 'checkout']);
  assert.equal(published.authored_graph.nodes[1].type, 'link');
  assert.deepEqual(published.block_revisions, { [block]: 1 });
  assert.equal((await db.query(`SELECT count(*)::int n FROM event_funnel_offer_policy WHERE version_id=$1`, [first.versionId])).rows[0].n, 2);
  assert.equal((await db.query(`SELECT version_id FROM event_funnel_ticket_entry WHERE definition_id=$1`, [parent])).rows[0].version_id, first.versionId);
  // A stale block revision is refused.
  await assert.rejects(db.query(`SELECT event_funnel_publish_expanded($1,$2,1,'fixture','{"version":1}',$3,$4)`,
    [tenant, parent, published.graph, { [block]: 0 }]), { code: 'PT409' });

  // A second parent also links. Then the first parent gets an unpublished draft edit.
  await save(other, parentGraph('T', workshop), 0, 'Second conference');
  const second = await publishParent(other, 1);
  await save(parent, parentGraph('S', workshop), 1, 'Conference draft');
  const session = uuid(9820);
  await db.query(`INSERT INTO event_funnel_session(id,tenant_id,version_id,member_id,access_expires_at,retain_until)
    VALUES($1,$2,$3,$4,now()+interval '1 day',now()+interval '7 days')`, [session, tenant, first.versionId, member]);

  // Block edit: the cascade must name exactly the published linking set.
  await save(block, blockGraph(lunch), 1, 'Dinner block');
  const conflicting = await cascadeInput(blockGraph(lunch), 2);
  await assert.rejects(publishBlock(2, conflicting.slice(0, 1)), { code: 'PT409' });
  await assert.rejects(publishBlock(1, conflicting), { code: 'PT409' });
  // Failure halfway (a forged stale revision on the second parent) rolls everything back.
  const halfway = conflicting.map((parentInput, index) => index ? { ...parentInput, blockRevisions: { [block]: 1 } } : parentInput);
  await assert.rejects(publishBlock(2, halfway), { code: 'PT409' });
  assert.equal(await revisionOf(block), 1);
  assert.equal((await db.query('SELECT published_version_id v FROM event_funnel_definition WHERE id=$1', [parent])).rows[0].v, first.versionId);

  await save(block, blockGraph(dinner), 2, 'Dinner block');
  const result = (await publishBlock(3, await cascadeInput(blockGraph(dinner), 3))).rows[0].r;
  assert.equal(result.updated.length, 2);
  const after = (await db.query(`SELECT d.revision,d.graph,v.* FROM event_funnel_definition d
    JOIN event_funnel_version v ON v.id=d.published_version_id WHERE d.id=$1`, [parent])).rows[0];
  // The draft edit (workshop extra step) was not published; the draft is untouched.
  assert.equal(after.definition_revision, 1);
  assert.equal(after.revision, 2);
  assert.deepEqual(after.graph.nodes.map(node => node.id), ['source', 'go__offer', 'checkout']);
  assert.ok(after.graph.nodes.every(node => node.id !== 'extra'));
  assert.equal(after.graph.nodes[1].event.id, dinner);
  assert.deepEqual(after.block_revisions, { [block]: 3 });
  assert.equal(after.authored_graph.nodes.length, 3);
  assert.notEqual(after.id, first.versionId);
  assert.notEqual((await db.query('SELECT published_version_id v FROM event_funnel_definition WHERE id=$1', [other])).rows[0].v, second.versionId);
  // Journeys keep their pinned version.
  assert.equal((await db.query('SELECT version_id FROM event_funnel_session WHERE id=$1', [session])).rows[0].version_id, first.versionId);

  // Blocks are never entry-routed, linked from events, grouped, or opened as journeys.
  const blockVersion = (await db.query('SELECT published_version_id v FROM event_funnel_definition WHERE id=$1', [block])).rows[0].v;
  await assert.rejects(db.query(`INSERT INTO event_funnel_session(id,tenant_id,version_id,member_id,access_expires_at,retain_until)
    VALUES($1,$2,$3,$4,now()+interval '1 day',now()+interval '7 days')`, [uuid(9821), tenant, blockVersion, member]),
  { message: /purchaser journey/ });
  await assert.rejects(db.query(`SELECT event_funnel_set_event_link($1,'simple',$2,$3,NULL,0,'fixture')`, [tenant, source, block]),
    { message: /entry funnel/ });
  const group = uuid(9830);
  await db.query(`SELECT event_funnel_collection_save($1,$2,'Blocks?',0,'fixture')`, [tenant, group]);
  await assert.rejects(db.query(`SELECT event_funnel_collection_assign($1,$2,$3,'fixture')`, [tenant, block, group]),
    { message: /entry funnel/ });
  await assert.rejects(db.query(`INSERT INTO event_funnel_entry VALUES($1,'simple',$2,$3,$4,'start')`,
    [tenant, dinner, block, blockVersion]), { message: /entry funnel/ });
  await assert.rejects(db.query(`SELECT event_funnel_publish_expanded($1,$2,3,'fixture','{"version":1}',$3,'{}')`,
    [tenant, block, published.graph]), { message: /own action/ });

  // A linked block cannot be deleted or converted; a published funnel cannot become a block.
  const plain = { ...parentGraph('S'), nodes: parentGraph('S').nodes.filter(node => node.type !== 'link')
    .map(node => node.type === 'source' ? { ...node, accept: 'checkout' } : node) };
  await assert.rejects(save(block, { ...plain, nodes: plain.nodes.map(node => ({ ...node,
    ...(node.event ? { event: ev(workshop) } : {}) })) }, 3), { message: /cannot become a normal funnel/ });
  await assert.rejects(db.query('DELETE FROM event_funnel_definition WHERE id=$1', [block]), { message: /before deleting/ });
  await assert.rejects(save(other, blockGraph(workshop), 1), { message: /cannot replace a published/ });
  // Removing every link (draft and publication) frees the block; drafts alone still hold it.
  await save(unused, blockGraph(workshop), 0, 'Spare block');
  await save(routed, { ...parentGraph('S'), nodes: parentGraph('S').nodes.map(node =>
    node.type === 'link' ? { ...node, blockId: unused } : node) }, 0, 'Draft only');
  await assert.rejects(db.query('DELETE FROM event_funnel_definition WHERE id=$1', [unused]), { message: /before deleting/ });
  await save(routed, plain, 1, 'Draft only');
  await db.query('DELETE FROM event_funnel_definition WHERE id=$1', [unused]);

  for (const role of ['anon', 'authenticated']) {
    await db.query(`SET ROLE ${role}`);
    await assert.rejects(publishBlock(3, []), { code: '42501' });
    await db.query('RESET ROLE');
  }
}
