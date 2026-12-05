import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {exerciseSequentialInvoices} from './eventFunnelSequentialInvoices.postgres.scenarios.mjs';

// Mid-journey checkout: the company pays for the conference ticket, then the
// attendee pays separately for the linked dinner, as two independent orders.
export async function exerciseFunnelStagedCheckout({ db, uuid, tenant, member, sql }) {
  if (!(await db.query(`SELECT to_regprocedure('public.event_funnel_release_session(uuid,uuid,uuid,text)') r`)).rows[0].r) {
    await db.query(await sql('202711280002_event_funnel_release_session.sql'));
  }
  await db.query(await sql('202712070001_event_funnel_staged_checkout.sql'));
  const conference = uuid(9960), dinner = uuid(9961), definition = uuid(9962), session = uuid(9963);
  const plain = uuid(9964), b1 = uuid(9965), b2 = uuid(9966), b3 = uuid(9967), left = uuid(9968), b4 = uuid(9969);
  for (const id of [conference, dinner]) {
    await db.query(`INSERT INTO event(id,tenant_id,pricing_config,available_seats,is_unlimited_registration)
      VALUES($1,$2,'{"ticket_classes":[{"id":"T"}]}',0,true)`, [id, tenant]);
  }
  const graph = { version: 1, tenantId: tenant, entry: 'source', reservationSeconds: 900, invoiceMode: 'per_event', nodes: [
    { id: 'source', type: 'source', event: { id: conference, kind: 'simple', tenantId: tenant }, ticketIds: ['T'], requires: [], accept: 'pay-company' },
    { id: 'pay-company', type: 'checkout_stage', accept: 'dinner', name: 'Company payment' },
    { id: 'dinner', type: 'event', event: { id: dinner, kind: 'simple', tenantId: tenant }, ticketIds: ['T'], requires: ['source'], accept: 'checkout', skip: 'checkout' },
    { id: 'checkout', type: 'checkout' },
  ] };
  await db.query(`SELECT event_funnel_save_definition($1,$2,'fixture',0,'Staged fixture',$3,'{"positions":{}}')`, [tenant, definition, graph]);
  const version = (await db.query(`INSERT INTO event_funnel_version(tenant_id,definition_id,definition_revision,graph,commercial_snapshot)
    VALUES($1,$2,1,$3,'{}') RETURNING id`, [tenant, definition, graph])).rows[0].id;
  const open = id => db.query(`INSERT INTO event_funnel_session(id,tenant_id,version_id,member_id,access_expires_at,retain_until)
    VALUES($1,$2,$3,$4,now()+interval '1 day',now()+interval '7 days')`, [id, tenant, version, member]);
  await open(session);
  const read = async () => (await db.query('SELECT * FROM event_funnel_session WHERE id=$1', [session])).rows[0];
  const purchaser = { first_name: 'Stage', last_name: 'Fixture', email: 'stage@example.test' };
  const price = { version: 1, unitMinor: 0, currency: 'GBP', purchaser, paymentMethods: ['card'] };
  const journey = { version: 1, decisions: {}, checkoutNow: false };
  const apply = (lines, rev, id = session) => db.query(`SELECT event_funnel_apply_journey($1,$2,$3,NULL,$4,$5,$6)`,
    [tenant, id, member, rev, JSON.stringify(lines), journey]);
  const line = nodeId => ({ nodeId, ticketId: 'T', quantity: 1, priceSnapshot: price });
  const terms = (nodeId, eventId, booking, extra = {}) => ({ version: 1, submissionAccepted: true, purchaser, invoiceMode: 'per_event',
    currency: 'GBP', paymentMethod: 'free', payableMinor: 0, ...extra,
    lines: [{ nodeId, ticketId: 'T', eventId, eventKind: 'simple', quantity: 1, places: 1, priceSnapshot: price, amountMinor: 0, payableMinor: 0,
      registrations: [{ id: booking, places: 1, grossMinor: 0, payableMinor: 0, row: { id: booking, tenant_id: tenant, event_id: eventId,
        member_id: member, ticket_class_id: 'T', status: 'confirmed', payment_method: 'free', booking_reference: `EF-${booking.slice(-4)}` } }] }] });
  const prepare = async (t, id = session) => {
    const s = (await db.query('SELECT revision FROM event_funnel_session WHERE id=$1', [id])).rows[0];
    return (await db.query('SELECT event_funnel_prepare_order($1,$2,$3,NULL,$4,$5) r', [tenant, id, member, s.revision, t])).rows[0].r;
  };
  const finalize = id => db.query(`SELECT event_funnel_finalize_order($1,$2,'{"method":"free"}')`, [tenant, id]);

  await apply([line('source')], 1);
  // A stage id must name a real checkout step.
  await assert.rejects(prepare(terms('source', conference, b1, { stageNodeId: 'dinner' })), { code: '22023' });
  const first = await prepare(terms('source', conference, b1, { stageNodeId: 'pay-company' }));
  const before = await read();
  await finalize(first.id);
  await finalize(first.id); // idempotent: settles once
  const after = await read();
  assert.equal(after.state, 'held');
  assert.ok(new Date(after.expires_at) > new Date(before.expires_at), 'a fresh timer starts after a paid stage');
  assert.equal(after.first_reserved_at.getTime(), before.first_reserved_at.getTime());
  const settled = (await db.query('SELECT * FROM event_funnel_settled_line WHERE session_id=$1', [session])).rows;
  assert.equal(settled.length, 1); assert.equal(settled[0].order_id, first.id); assert.equal(settled[0].stage_node_id, 'pay-company');
  assert.equal((await db.query('SELECT count(*)::int n FROM event_funnel_hold WHERE session_id=$1', [session])).rows[0].n, 0);
  assert.equal((await db.query(`SELECT state FROM event_funnel_order WHERE id=$1`, [first.id])).rows[0].state, 'confirmed');
  await assert.rejects(db.query('DELETE FROM event_funnel_settled_line WHERE session_id=$1', [session]), { code: '23514' });

  const snapshot = (await db.query('SELECT event_funnel_read_session($1,$2,$3,NULL) r', [tenant, session, member])).rows[0].r;
  assert.equal(snapshot.settled.length, 1); assert.equal(snapshot.settled[0].node_id, 'source');
  assert.equal(snapshot.settled[0].settled_xid, undefined);
  assert.equal((await db.query('SELECT event_funnel_session_order($1,$2,$3,NULL) r', [tenant, session, member])).rows[0].r, null);

  // Paid items are locked; source-only checkout is no longer possible.
  await assert.rejects(apply([line('source'), line('dinner')], after.revision), { code: 'PT409' });
  await assert.rejects(db.query(`SELECT event_funnel_apply_journey($1,$2,$3,NULL,$4,$5,'{"version":1,"decisions":{},"checkoutNow":true}')`,
    [tenant, session, member, after.revision, JSON.stringify([])]), { code: 'PT409' });
  // The dinner is reserved on its own; the settled source satisfies the source requirement.
  await apply([line('dinner')], after.revision);
  // Final checkout: the purchaser evidence comes from the settled source line.
  const second = await prepare(terms('dinner', dinner, b2));
  assert.notEqual(second.id, first.id);
  await finalize(second.id);
  const done = await read();
  assert.equal(done.state, 'confirmed');
  assert.equal((await db.query('SELECT count(*)::int n FROM event_funnel_settled_line WHERE session_id=$1', [session])).rows[0].n, 1);
  assert.equal((await db.query(`SELECT count(*)::int n FROM event_funnel_order WHERE session_id=$1 AND state='confirmed'`, [session])).rows[0].n, 2);
  assert.equal((await db.query('SELECT count(*)::int n FROM booking WHERE id IN ($1,$2)', [b1, b2])).rows[0].n, 2);

  // A paid stage stands when the customer leaves the rest of the journey.
  await open(left);
  await apply([line('source')], 1, left);
  const kept = await prepare(terms('source', conference, b4, { stageNodeId: 'pay-company' }), left);
  await finalize(kept.id);
  const released = (await db.query('SELECT event_funnel_release_session($1,$2,$3,NULL) r', [tenant, left, member])).rows[0].r;
  assert.equal(released.state, 'cancelled');
  assert.equal((await db.query('SELECT state FROM event_funnel_order WHERE id=$1', [kept.id])).rows[0].state, 'confirmed');
  assert.equal((await db.query(`SELECT count(*)::int n FROM booking WHERE id=$1`, [b4])).rows[0].n, 1);
  assert.equal((await db.query('SELECT count(*)::int n FROM event_funnel_settled_line WHERE session_id=$1', [left])).rows[0].n, 1);

  // An ordinary single-checkout session is unchanged and allows one final order.
  await open(plain);
  await apply([line('source')], 1, plain);
  const only = await prepare(terms('source', conference, b3), plain);
  await finalize(only.id);
  const p = (await db.query('SELECT * FROM event_funnel_session WHERE id=$1', [plain])).rows[0];
  assert.equal(p.state, 'confirmed');
  assert.equal((await db.query('SELECT count(*)::int n FROM event_funnel_settled_line WHERE session_id=$1', [plain])).rows[0].n, 0);
  assert.equal((await db.query('SELECT event_funnel_staged_checkout_ready() r')).rows[0].r, true);

  await exerciseSequentialInvoices({db,uuid,tenant,member,open,prepare,conference,dinner,purchaser});
  await exerciseStagedReversals({ db, uuid, tenant, session, conference, dinner, first, second, b1, b2, open, apply, line, terms, prepare, finalize, sql });
}

// Refunds and cancellations are per order: reversing one checkout of a
// multi-checkout journey never touches another checkout's registrations,
// payment, settled lines or reversal history.
async function exerciseStagedReversals({ db, uuid, tenant, session, conference, dinner, first, second, b1, b2, open, apply, line, terms, prepare, finalize, sql }) {
  await db.query(await sql('202712080001_event_funnel_session_orders.sql'));
  const status = async id => (await db.query('SELECT status FROM booking WHERE id=$1', [id])).rows[0].status;
  const orderState = async id => (await db.query('SELECT state FROM event_funnel_order WHERE id=$1', [id])).rows[0].state;
  const reversals = async id => (await db.query('SELECT count(*)::int n FROM event_funnel_reversal WHERE order_id=$1', [id])).rows[0].n;
  const settledCount = async id => (await db.query('SELECT count(*)::int n FROM event_funnel_settled_line WHERE session_id=$1', [id])).rows[0].n;
  const listing = async orders => {
    await db.query('SET ROLE service_role');
    try { return (await db.query('SELECT event_funnel_session_orders($1,$2) r', [tenant, orders])).rows[0].r; }
    finally { await db.query('RESET ROLE'); }
  };
  const request = async booking => {
    const id = randomUUID();
    await db.query('INSERT INTO booking_cancellation_request(id,tenant_id,booking_id) VALUES($1,$2,$3)', [id, tenant, booking]);
    return id;
  };
  const approve = async (orderId, requestId, booking, operation = randomUUID()) => {
    await db.query('SET ROLE service_role');
    try {
      return (await db.query('SELECT event_funnel_approve_cancellation($1,$2,$3,$4,$5,$6,$7) r', [tenant, orderId, operation, [requestId],
        JSON.stringify([{ source: 'booking', id: booking, cardMinor: 0, invoiceMinor: 0, trainingFundMinor: 0, voucherMinor: 0 }]), {},
        { actor: `user:${randomUUID()}`, reviewer: 'Staged reviewer', reviewNotes: null, suppressEmails: true }])).rows[0].r;
    } finally { await db.query('RESET ROLE'); }
  };

  // Every checkout of the journey is listed, from either order.
  const before = await listing([second.id]);
  assert.deepEqual(before.map(o => [o.orderId, o.position, o.total, o.kind, o.state]),
    [[first.id, 1, 2, 'stage', 'confirmed'], [second.id, 2, 2, 'final', 'confirmed']]);
  assert.equal(before[0].stageName, 'Company payment');
  assert.equal(before[1].stageName, null);
  assert.deepEqual(await listing([first.id, second.id]), before);
  assert.equal(JSON.stringify(before).includes('stage@example.test'), false, 'purchaser details are not exposed');
  for (const role of ['anon', 'authenticated']) {
    await db.query(`SET ROLE ${role}`);
    await assert.rejects(db.query('SELECT event_funnel_session_orders($1,$2)', [tenant, [first.id]]), { code: '42501' });
    await db.query('RESET ROLE');
  }

  // A registration cannot be reversed through another checkout of the journey.
  const stageRequest = await request(b1);
  await assert.rejects(approve(second.id, stageRequest, b1), { code: 'PT409' });
  assert.equal(await status(b1), 'confirmed');

  // 1. Reverse the STAGE order: the final order stays paid and untouched.
  const stageReversal = await approve(first.id, stageRequest, b1);
  assert.equal(stageReversal.order_id, first.id);
  assert.ok(stageReversal.cancelled_at);
  assert.equal(await status(b1), 'cancelled');
  assert.equal(await status(b2), 'confirmed');
  assert.equal(await orderState(first.id), 'confirmed', 'the stage order keeps its paid evidence');
  assert.equal(await orderState(second.id), 'confirmed', 'the final order must not look unpaid');
  assert.equal(await reversals(second.id), 0);
  assert.equal(await settledCount(session), 1, 'settled stage lines remain purchase evidence');
  assert.equal((await db.query('SELECT state FROM event_funnel_session WHERE id=$1', [session])).rows[0].state, 'confirmed');
  const afterStage = await listing([second.id]);
  assert.deepEqual(afterStage.map(o => [o.kind, o.state, o.registrations, o.cancelledRegistrations]),
    [['stage', 'confirmed', 1, 1], ['final', 'confirmed', 1, 0]]);

  // 2. Reverse the FINAL order of another journey: the earlier paid stage stands.
  const s2 = uuid(9970), c1 = uuid(9971), c2 = uuid(9972);
  await open(s2);
  await apply([line('source')], 1, s2);
  const stage2 = await prepare(terms('source', conference, c1, { stageNodeId: 'pay-company' }), s2);
  await finalize(stage2.id);
  const held = (await db.query('SELECT revision FROM event_funnel_session WHERE id=$1', [s2])).rows[0];
  await apply([line('dinner')], held.revision, s2);
  const final2 = await prepare(terms('dinner', dinner, c2), s2);
  await finalize(final2.id);
  const finalRequest = await request(c2);
  await assert.rejects(approve(stage2.id, finalRequest, c2), { code: 'PT409' });
  const finalReversal = await approve(final2.id, finalRequest, c2);
  assert.equal(finalReversal.order_id, final2.id);
  assert.equal(await status(c2), 'cancelled');
  assert.equal(await status(c1), 'confirmed', 'reversing the final order never undoes an earlier paid stage');
  assert.equal(await orderState(stage2.id), 'confirmed');
  assert.equal(await reversals(stage2.id), 0);
  assert.equal(await settledCount(s2), 1);
  const afterFinal = await listing([stage2.id]);
  assert.deepEqual(afterFinal.map(o => [o.orderId, o.kind, o.registrations, o.cancelledRegistrations]),
    [[stage2.id, 'stage', 1, 0], [final2.id, 'final', 1, 1]]);
  // Journeys stay separate in a combined listing.
  const combined = await listing([first.id, stage2.id]);
  assert.equal(combined.length, 4);
  assert.deepEqual(new Set(combined.map(o => o.sessionId)), new Set([session, s2]));
}
