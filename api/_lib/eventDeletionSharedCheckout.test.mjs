// Event deletion with Event Funnel shared-checkout registrations (Task #6252).
// eventDeletion.js is bundled with its database, legacy cancellation and
// approval boundaries replaced by in-memory fixtures, so the tests exercise the
// real split/grouping/idempotency/detach logic without a live database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const T = 'tenant-1';
const EVENT = 'event-deleted', OTHER_EVENT = 'event-other';

function createDb({ guardInstalled = true, reportError = null } = {}) {
  const tables = {
    event: [], complex_event: [], booking: [], complex_event_booking: [],
    booking_cancellation_request: [], event_sponsor_assignment: [], zoom_attendance: [],
    resource: [], event_cost_line: [],
  };
  const links = []; // event_funnel_order_booking
  const rpcCalls = [];
  let seq = 0;
  const funnelOwned = (table, id) => links.some(l => l.booking_source === table && l.booking_id === id);
  const db = {
    tables, links, rpcCalls,
    state: { guardInstalled, reportError },
    async rpc(name, args) {
      rpcCalls.push([name, args]);
      if (name === 'event_funnel_invoice_report') {
        if (db.state.reportError) return { error: db.state.reportError };
        return { data: links.filter(l => l.tenant_id === args.p_tenant && args.p_bookings
          .some(b => b.id === l.booking_id && b.source === l.booking_source))
          .map(l => ({ bookingId: l.booking_id, bookingSource: l.booking_source, orderId: l.order_id })) };
      }
      return { error: { code: '42883', message: `unexpected rpc ${name}` } };
    },
    from(table) {
      const q = { table, op: 'select', filters: [], payload: null, single: false };
      const match = row => q.filters.every(([col, op, val]) => {
        if (op === 'eq') return row[col] === val;
        if (op === 'in') return val.includes(row[col]);
        if (op === 'notnull') return row[col] != null;
        return true;
      });
      const exec = () => {
        const rows = tables[table];
        if (!rows) return { error: { message: `unknown table ${table}` } };
        if (q.op === 'insert') {
          const list = (Array.isArray(q.payload) ? q.payload : [q.payload]).map(r => ({ id: `${table}-${++seq}`, ...r }));
          if (table === 'booking_cancellation_request') {
            for (const r of list) {
              if (funnelOwned(r.booking_source || 'booking', r.booking_id) && r.status !== 'pending') {
                return { error: { code: 'PT409', message: 'A shared checkout cancellation must start pending' } };
              }
            }
          }
          rows.push(...list);
          return { data: list.map(r => ({ ...r })), error: null };
        }
        const hit = rows.filter(match);
        if (q.op === 'update') {
          for (const row of hit) {
            if (['booking', 'complex_event_booking'].includes(table) && funnelOwned(table, row.id)
              && 'event_id' in q.payload && q.payload.event_id !== row.event_id) {
              const parent = tables[table === 'booking' ? 'event' : 'complex_event'].find(e => e.id === row.event_id);
              const allowed = db.state.guardInstalled && row.status === 'cancelled' && q.payload.event_id === null
                && (!parent || parent.status === 'cancelling');
              if (!allowed) return { error: { code: 'PT409', message: 'Shared checkout requires allocation-aware financial changes' } };
            }
          }
          for (const row of hit) Object.assign(row, q.payload);
          return { data: hit.map(r => ({ ...r })), error: null, count: hit.length };
        }
        if (q.op === 'delete') {
          tables[table] = rows.filter(r => !hit.includes(r));
          return { data: hit, error: null, count: hit.length };
        }
        if (q.single) return { data: hit[0] ? { ...hit[0] } : null, error: null };
        return { data: hit.map(r => ({ ...r })), error: null, count: hit.length };
      };
      Object.assign(q, {
        select() { return q; },
        insert(payload) { q.op = 'insert'; q.payload = payload; return q; },
        update(payload) { q.op = 'update'; q.payload = payload; return q; },
        delete() { q.op = 'delete'; return q; },
        eq(col, val) { q.filters.push([col, 'eq', val]); return q; },
        in(col, val) { q.filters.push([col, 'in', val]); return q; },
        not(col) { q.filters.push([col, 'notnull']); return q; },
        or() { return q; },
        maybeSingle() { q.single = true; return q; },
        then(resolve, reject) { try { resolve(exec()); } catch (e) { reject(e); } },
      });
      return q;
    },
  };
  return db;
}

const stubs = {
  'database.js': `export const supabase=new Proxy({}, {get:(_,k)=>globalThis.__del.db[k]});`,
  'memberContentIndexer.js': `export const deleteMemberContentChunks=async()=>{};`,
  'bookingLookup.js': `export const BOOKING_SOURCE_REGULAR='booking';export const BOOKING_SOURCE_COMPLEX='complex_event_booking';
    export const normalizeComplexBooking=b=>b;`,
  'bookingCancellation.js': `export const CANCELLATION_REASON_EVENT_DELETED='event_deleted';
    export async function cancelBookingForEventDeletion({booking,source}){
      const s=globalThis.__del;s.legacyCalls.push(booking.id);
      if(s.db.links.some(l=>l.booking_source===source&&l.booking_id===booking.id))
        return {success:false,error:'This booking belongs to a shared checkout and requires an allocation-aware cancellation. No reversal was started.'};
      if(booking.status==='cancelled')return {success:true,alreadyCancelled:true,reversalResults:{}};
      const row=s.db.tables[source].find(r=>r.id===booking.id);row.status='cancelled';
      return {success:true,reversalResults:{}};
    }
    export async function sendEventDeletionCancellationEmail({booking}){globalThis.__del.emails.push(booking.id);}`,
  'eventFunnelJourneyHandler.js': `export function requireSameOriginJson(req){
      if(!/^application\\/json/i.test(req?.headers?.['content-type']||'')||req?.headers?.['sec-fetch-site']==='cross-site')
        throw Object.assign(new Error('Same-origin JSON request required.'),{status:403});
    }`,
  // Mirrors approveFunnelCancellation's contract: deterministic operation ID
  // over the request set, pending -> approved atomically with the booking
  // cancellation, and refusal to re-approve reviewed requests.
  'eventFunnelCancellationApproval.js': `import {createHash} from 'node:crypto';
    export function funnelCancellationOperationId(tenantId,requestIds){
      const hex=createHash('sha256').update(JSON.stringify(['event-funnel-cancellation',tenantId,[...requestIds].sort()])).digest('hex');
      return hex.slice(0,8)+'-'+hex.slice(8,12)+'-5'+hex.slice(13,16)+'-a'+hex.slice(17,20)+'-'+hex.slice(20,32);
    }
    export async function approveFunnelCancellation(args){
      const s=globalThis.__del;s.approvals.push(args);
      if(!await args.hasAdminAccess(args.ctx))throw Object.assign(new Error('Administrator access required'),{status:403});
      if(s.approvalFailure){const f=s.approvalFailure;s.approvalFailure=null;throw f;}
      const orders=new Set(args.requests.map(r=>s.db.links.find(l=>l.booking_id===r.booking_id)?.order_id));
      if(orders.size!==1)throw Object.assign(new Error('mixed checkouts'),{status:409});
      if(args.requests.some(r=>r.status!=='pending'))throw Object.assign(new Error('Cancellation request already reviewed'),{status:409});
      const operationId=funnelCancellationOperationId(args.ctx.tenantId,args.requests.map(r=>r.id));
      if(s.operations.has(operationId))throw new Error('duplicate refund operation');
      s.operations.set(operationId,{order:[...orders][0],requests:args.requests.map(r=>r.id),suppressEmails:args.suppressEmails});
      for(const r of args.requests){
        Object.assign(s.db.tables.booking_cancellation_request.find(x=>x.id===r.id),{status:'approved',reviewed_by:args.reviewerName});
        s.db.tables[r.booking_source].find(b=>b.id===r.booking_id).status='cancelled';
      }
      return {operationId,orderId:[...orders][0],recovery:s.recovery||'queued',reviewedAt:'now'};
    }`,
};

async function loadDeletion() {
  const output = await build({
    stdin: { contents: `export * from './api/_lib/eventDeletion.js';`, resolveDir: process.cwd() },
    platform: 'node', format: 'esm', bundle: true, write: false,
    plugins: [{ name: 'deletion-boundaries', setup(b) {
      b.onResolve({ filter: /\.js$/ }, args => { const name = args.path.split('/').at(-1); if (stubs[name]) return { path: name, namespace: 'stub' }; });
      b.onLoad({ filter: /.*/, namespace: 'stub' }, args => ({ contents: stubs[args.path], loader: 'js' }));
    } }],
  });
  return import(`data:text/javascript;base64,${Buffer.from(output.outputFiles[0].text).toString('base64')}`);
}
const mod = await loadDeletion();

function setup(options) {
  const db = createDb(options);
  globalThis.__del = { db, legacyCalls: [], emails: [], approvals: [], operations: new Map(), approvalFailure: null, recovery: null };
  db.tables.event.push({ id: EVENT, tenant_id: T, title: 'Deleted Event', status: 'published' },
    { id: OTHER_EVENT, tenant_id: T, title: 'Other Event', status: 'published' });
  return db;
}
function addBooking(db, { id, event = EVENT, order = null, status = 'confirmed', table = 'booking' }) {
  db.tables[table].push({ id, tenant_id: T, event_id: event, status, booking_reference: id.toUpperCase(), attendee_email: `${id}@example.test` });
  if (order) db.links.push({ tenant_id: T, booking_source: table, booking_id: id, order_id: order, event_id: event });
}
const adminAuthority = (overrides = {}) => ({
  ctx: { isAuthenticated: true, tenantId: T, tenantUserId: 'user-1' },
  req: { headers: { 'content-type': 'application/json', host: 'admin.test' } },
  hasAdminAccess: async () => true,
  hasFeatureAccess: async () => true,
  ...overrides,
});
const run = (authority = adminAuthority(), extra = {}) => mod.deleteEventWithCancellations({
  eventId: EVENT, tenantId: T, eventTable: 'event', adminLabel: 'admin@example.test', authority, ...extra,
});

test('mixed event: legacy bookings keep the per-booking path; shared-checkout bookings go through one allocation-aware operation', async () => {
  const db = setup();
  addBooking(db, { id: 'legacy-1' });
  addBooking(db, { id: 'ef-a82f', order: 'order-A' });
  addBooking(db, { id: 'ef-b599', order: 'order-A' });
  // Same checkout, different event: must never be part of the operation.
  addBooking(db, { id: 'ef-other-event', event: OTHER_EVENT, order: 'order-A' });

  const result = await run(adminAuthority(), { suppressEmails: false });
  assert.equal(result.status, 'deleted', result.error);
  assert.deepEqual(globalThis.__del.legacyCalls, ['legacy-1']);
  assert.deepEqual(globalThis.__del.emails, ['legacy-1'], 'funnel notifications are owned by the reversal worker');
  assert.equal(globalThis.__del.approvals.length, 1);
  const approval = globalThis.__del.approvals[0];
  assert.deepEqual(approval.requests.map(r => r.booking_id).sort(), ['ef-a82f', 'ef-b599']);
  assert.ok(approval.requests.every(r => r.reason === `event_deleted:${EVENT}` && r.booking_source === 'booking'));
  assert.equal(approval.reviewerName, 'admin@example.test');
  assert.equal(approval.suppressEmails, false);
  assert.equal(approval.amountsByRequest, undefined, 'full refundable amounts (default choices)');
  assert.equal(result.totalBookings, 3);
  assert.equal(result.succeeded, 3);
  assert.equal(result.sharedCheckouts.length, 1);
  assert.equal(result.sharedCheckouts[0].status, 'cancelled');
  assert.equal(result.sharedCheckouts[0].refunds, 'queued');
  const sibling = db.tables.booking.find(b => b.id === 'ef-other-event');
  assert.equal(sibling.status, 'confirmed');
  assert.equal(sibling.event_id, OTHER_EVENT);
  assert.ok(!db.tables.event.some(e => e.id === EVENT), 'event removed');
  for (const id of ['legacy-1', 'ef-a82f', 'ef-b599']) {
    const row = db.tables.booking.find(b => b.id === id);
    assert.equal(row.event_id, null);
    assert.equal(row.event_name, 'Deleted Event');
  }
});

test('several checkouts on one event are cancelled as separate operations', async () => {
  const db = setup();
  addBooking(db, { id: 'ef-1', order: 'order-A' });
  addBooking(db, { id: 'ef-2', order: 'order-B' });
  addBooking(db, { id: 'ef-3', order: 'order-B' });
  globalThis.__del.recovery = 'complete';
  const result = await run();
  assert.equal(result.status, 'deleted', result.error);
  assert.equal(globalThis.__del.approvals.length, 2);
  const ops = [...globalThis.__del.operations.values()];
  assert.deepEqual(ops.map(o => o.order).sort(), ['order-A', 'order-B']);
  assert.equal(new Set(result.sharedCheckouts.map(o => o.operationId)).size, 2);
  assert.ok(result.sharedCheckouts.every(o => o.refunds === 'completed'));
  assert.deepEqual(globalThis.__del.legacyCalls, []);
});

test('re-running on an event left in cancelling reuses the same requests and never refunds twice', async () => {
  const db = setup();
  addBooking(db, { id: 'legacy-1' });
  addBooking(db, { id: 'ef-1', order: 'order-A' });
  addBooking(db, { id: 'ef-2', order: 'order-A' });
  globalThis.__del.approvalFailure = Object.assign(new Error('Please try again shortly'), { status: 429 });

  const first = await run();
  assert.equal(first.status, 'partial');
  assert.equal(db.tables.event.find(e => e.id === EVENT).status, 'cancelling');
  assert.equal(first.failed.length, 2);
  assert.match(first.failed[0].error, /Wait a moment, then re-run delete/);
  const pending = db.tables.booking_cancellation_request.filter(r => r.booking_id.startsWith('ef-'));
  assert.equal(pending.length, 2);
  assert.ok(pending.every(r => r.status === 'pending'));

  const second = await run();
  assert.equal(second.status, 'deleted', second.error);
  const requests = db.tables.booking_cancellation_request.filter(r => r.booking_id.startsWith('ef-'));
  assert.deepEqual(requests.map(r => r.id).sort(), pending.map(r => r.id).sort(), 'no duplicate requests');
  assert.equal(globalThis.__del.operations.size, 1);
  assert.equal(second.sharedCheckouts[0].operationId, [...globalThis.__del.operations.keys()][0]);
});

test('accepted refunds are not repeated when an earlier run stopped before removing the event', async () => {
  const db = setup({ guardInstalled: false });
  addBooking(db, { id: 'legacy-1' });
  addBooking(db, { id: 'ef-1', order: 'order-A' });
  const first = await run();
  assert.equal(first.status, 'partial');
  assert.match(first.failed[0].error, /refunds are queued, but the event could not be removed yet/);
  assert.equal(db.tables.booking.find(b => b.id === 'ef-1').status, 'cancelled');
  assert.equal(db.tables.booking.find(b => b.id === 'legacy-1').event_id, null, 'ordinary bookings are still snapshotted');
  assert.ok(db.tables.event.some(e => e.id === EVENT));

  db.state.guardInstalled = true;
  const second = await run();
  assert.equal(second.status, 'deleted', second.error);
  assert.equal(globalThis.__del.approvals.length, 1, 'no second approval');
  assert.equal(second.alreadyCancelled, 1);
  assert.ok(!db.tables.event.some(e => e.id === EVENT));
});

test('a Group Admin cannot delete an event with shared-checkout registrations and nothing is cancelled', async () => {
  for (const authority of [
    adminAuthority({ hasAdminAccess: async () => false }),
    adminAuthority({ ctx: { isAuthenticated: true, tenantId: T, memberId: 'member-1', roleId: 'role' }, hasFeatureAccess: async () => false }),
    adminAuthority({ req: { headers: { 'content-type': 'text/plain' } } }),
    null,
  ]) {
    const db = setup();
    addBooking(db, { id: 'legacy-1' });
    addBooking(db, { id: 'ef-1', order: 'order-A' });
    const result = await run(authority);
    assert.equal(result.status, 'blocked');
    assert.equal(result.httpStatus, 403);
    assert.match(result.error, /shared checkout/);
    assert.equal(db.tables.event.find(e => e.id === EVENT).status, 'published', 'event not locked');
    assert.deepEqual(globalThis.__del.legacyCalls, []);
    assert.deepEqual(globalThis.__del.approvals, []);
    assert.equal(db.tables.booking_cancellation_request.length, 0);
  }
});

test('a Group Admin can still delete events without shared-checkout registrations', async () => {
  const db = setup();
  addBooking(db, { id: 'legacy-1' });
  const result = await run(adminAuthority({ hasAdminAccess: async () => false }));
  assert.equal(result.status, 'deleted', result.error);
  assert.deepEqual(globalThis.__del.legacyCalls, ['legacy-1']);
});

test('unavailable ownership fails closed before any cancellation; a missing reader keeps legacy behaviour', async () => {
  let db = setup({ reportError: { code: 'PGRST301', message: 'down' } });
  addBooking(db, { id: 'legacy-1' });
  let result = await run();
  assert.equal(result.status, 'partial');
  assert.match(result.error, /ownership could not be checked/);
  assert.deepEqual(globalThis.__del.legacyCalls, []);
  assert.equal(db.tables.event.find(e => e.id === EVENT).status, 'published');

  db = setup({ reportError: { code: '42883', message: 'missing' } });
  addBooking(db, { id: 'legacy-1' });
  result = await run();
  assert.equal(result.status, 'deleted', result.error);
  assert.deepEqual(globalThis.__del.legacyCalls, ['legacy-1']);
});

test('specific approval errors reach the admin instead of a generic message', async () => {
  const db = setup();
  addBooking(db, { id: 'ef-1', order: 'order-A' });
  globalThis.__del.approvalFailure = Object.assign(new Error('Original registration allocation is missing'), { code: 'FUNNEL_CANCELLATION_EVIDENCE' });
  const result = await run();
  assert.equal(result.status, 'partial');
  assert.match(result.failed[0].error, /original checkout evidence is missing \(Original registration allocation is missing\)/);
  assert.equal(result.sharedCheckouts[0].status, 'failed');
});

test('preview flags shared-checkout registrations separately from per-booking refunds', async () => {
  const db = setup();
  addBooking(db, { id: 'legacy-1' });
  addBooking(db, { id: 'ef-1', order: 'order-A' });
  addBooking(db, { id: 'ef-2', order: 'order-B' });
  addBooking(db, { id: 'ef-old', order: 'order-B', status: 'cancelled' });
  const preview = await mod.previewEventDeletion({ eventId: EVENT, tenantId: T, eventTable: 'event' });
  assert.equal(preview.activeBookings, 3);
  assert.equal(preview.sharedCheckout.status, 'ok');
  assert.equal(preview.sharedCheckout.bookingCount, 2);
  assert.equal(preview.sharedCheckout.checkoutCount, 2);
  assert.deepEqual(preview.sharedCheckout.bookings.map(b => b.bookingId).sort(), ['ef-1', 'ef-2']);
});
