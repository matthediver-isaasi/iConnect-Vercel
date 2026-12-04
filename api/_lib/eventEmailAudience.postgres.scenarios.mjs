import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { exerciseFunnelInventoryEvidence } from './eventFunnelInventoryEvidence.postgres.scenarios.mjs';

export async function exerciseEventEmailAudiences({ db, sql, tenant, member, fixtureOrder = null }) {
  await db.query(await sql('202712170001_event_email_ticket_audiences.sql'));
  const order = fixtureOrder || (await exerciseFunnelInventoryEvidence({ db, sql, tenant, member, install: false,
    variants: ['total'], bookingCount: 2, email: 'same-address@example.test' }))[0];
  await db.query(`UPDATE event SET pricing_config='{"ticket_classes":[{"id":"A"},{"id":"B"}]}' WHERE id=$1`, [order.event]);
  await db.query("SET session_replication_role='replica'");
  await db.query(`UPDATE booking SET ticket_class_id='B' WHERE id=$1`, [order.bookingIds[1]]);
  await db.query("SET session_replication_role='origin'");
  const selected = randomUUID(), all = randomUUID(), reminder = randomUUID();
  await db.query(`INSERT INTO event_email(id,event_id,email_type,is_enabled,subject,body,ticket_audience) VALUES
    ($1,$4,'confirmation',true,'Selected','Selected','{"mode":"selected","ticket_ids":["A"]}'),
    ($2,$4,'confirmation',true,'All','All',NULL),
    ($3,$4,'reminder',true,'Selected','Selected','{"mode":"selected","ticket_ids":["A"]}')`,
  [selected, all, reminder, order.event]);

  const lease = async kind => {
    const token = randomUUID();
    await db.query(`UPDATE event_funnel_delivery SET state='running',lease_token=$3,lease_until=now()+interval '2 minutes'
      WHERE tenant_id=$1 AND order_id=$2 AND kind=$4`, [tenant, order.order, token, kind]);
    return token;
  };
  const integrationToken = await lease('integrations');
  const integration = async (action = 'read', id = null, rows = null) => (await db.query(
    'SELECT event_funnel_integration_operation($1,$2,$3,$4,$5,$6) r',
    [tenant, order.order, integrationToken, action, id, rows === null ? null : JSON.stringify(rows)])).rows[0].r;
  const steps = (await integration()).jobs;
  for (const step of steps.filter(s => s.step !== 'notifications')) {
    if (step.step === 'providers' && !fixtureOrder) await db.query('SELECT event_funnel_zoom_operation($1,$2,$3,$4,$5,$6,$7)',
      [tenant, order.order, integrationToken, step.id, 'plan', null, '[]']);
    await integration('finish', step.id);
  }
  for (const step of steps.filter(s => s.step === 'notifications')) {
    await integration('finish', step.id, [{ event_email_id: reminder, booking_id: step.booking_id,
      attendee_email: 'same-address@example.test', scheduled_send_time: '2099-01-01T00:00:00Z', status: 'pending' }]);
  }
  assert.equal((await integration()).status, 'delivered');
  assert.deepEqual((await db.query('SELECT booking_id FROM scheduled_email WHERE event_email_id=$1', [reminder])).rows,
    [{ booking_id: order.bookingIds[0] }], 'Database publication independently rejects the excluded shared-address booking');
  await db.query("UPDATE event_funnel_delivery SET state='delivered' WHERE tenant_id=$1 AND order_id=$2 AND kind='integrations'", [tenant, order.order]);

  const token = await lease('confirmations');
  const operation = async (action = 'read', item = null, payload = null) => (await db.query(
    'SELECT event_funnel_confirmation_operation($1,$2,$3,$4,$5,$6) r',
    [tenant, order.order, token, action, item, payload === null ? null : JSON.stringify(payload)])).rows[0].r;
  await db.query('SET ROLE service_role');
  const plan = await operation();
  await db.query('RESET ROLE');
  assert.equal(plan.jobs.length, 3, 'Two legacy/all confirmations plus one eligible selected confirmation');
  const targeted = plan.jobs.find(j => j.template_id === selected);
  assert.equal(targeted.booking_id, order.bookingIds[0]);
  const envelope = { tenantId: tenant, to: 'same-address@example.test', html: 'Stored original' };
  assert.equal((await operation('begin', targeted.id, envelope)).status, 'send');
  await operation('finish', targeted.id, { outcome: 'not_submitted' });
  const before = (await db.query('SELECT * FROM event_funnel_confirmation WHERE id=$1', [targeted.id])).rows[0];
  await db.query(`UPDATE event_email SET ticket_audience='{"mode":"selected","ticket_ids":["B"]}' WHERE id=$1`, [selected]);
  await operation();
  const after = (await db.query('SELECT * FROM event_funnel_confirmation WHERE id=$1', [targeted.id])).rows[0];
  assert.equal(after.state, 'cancelled');
  assert.deepEqual(after.payload, before.payload, 'Suppression keeps the immutable stored envelope');
  assert.equal(after.receipt_token, before.receipt_token);

  const uncertain = plan.jobs.find(j => j.template_id === all && j.booking_id === order.bookingIds[0]);
  assert.equal((await operation('begin', uncertain.id, envelope)).status, 'send');
  await operation('finish', uncertain.id, { outcome: 'unknown' });
  await db.query(`UPDATE event_email SET ticket_audience='{"mode":"selected","ticket_ids":[]}' WHERE id=$1`, [all]);
  const pending = plan.jobs.find(j => j.template_id === all && j.booking_id === order.bookingIds[1]);
  assert.equal((await operation('begin', pending.id, envelope)).status, 'cancelled', 'Admission rechecks edits after read');
  await operation();
  assert.equal((await db.query('SELECT state FROM event_funnel_confirmation WHERE id=$1', [uncertain.id])).rows[0].state, 'needs_review');
  assert.equal((await operation()).status, 'needs_review', 'An uncertain provider outcome never becomes resendable');

  const booking = { tenant_id: tenant, ticket_class_id: 'A' };
  const match = async audience => (await db.query('SELECT event_email_ticket_matches($1,$2,$3,false) value',
    [{ ticket_audience: audience }, booking, order.event])).rows[0].value;
  for (const value of [null, { mode: 'all' }]) assert.equal(await match(value), true);
  for (const value of [{}, false, { mode: 'selected', ticket_ids: [] }, { mode: 'selected', ticket_ids: ['foreign'] },
    { mode: 'selected', ticket_ids: ['A', null] }]) assert.equal(await match(value), false);
  assert.equal(await match({ mode: 'selected', ticket_ids: ['A'] }), true);
  await db.query(`UPDATE event SET pricing_config='{"ticket_classes":[{"id":"B"}]}' WHERE id=$1`, [order.event]);
  assert.equal(await match({ mode: 'selected', ticket_ids: ['A'] }), false);
  for (const role of ['anon', 'authenticated']) {
    await db.query(`SET ROLE ${role}`);
    await assert.rejects(match(null), { code: '42501' });
    await db.query('RESET ROLE');
  }
}
