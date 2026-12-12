// Task #3287: speaker award notification emails — send leases vs delivery
// stamps, partial-failure retry, concurrent-worker interleavings, and the
// stamp-independent sweep.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sendPendingSpeakerAwardNotifications, LEASE_TTL_MS } from './speakerAwardEmails.js';

// Minimal chainable fake supabase. `tables` maps table name to handler(s):
// { select: (filters) => rows, update: (values, filters) => rows }
function makeFakeDb(tables, log = []) {
  return {
    from(table) {
      const filters = {};
      let mode = 'select';
      let updateValues = null;
      const chain = {
        select() { if (mode !== 'update') mode = 'select'; return chain; },
        update(values) { mode = 'update'; updateValues = values; return chain; },
        eq(col, val) { filters[col] = val; return chain; },
        is(col, val) { filters[`${col} is`] = val; return chain; },
        or(value) { filters.or = value; return chain; },
        order() { return chain; },
        limit() { return chain; },
        async maybeSingle() {
          const rows = await run();
          return { data: rows[0] ?? null, error: null };
        },
        then(resolve, reject) {
          return run().then(rows => resolve({ data: rows, error: null }), reject);
        },
      };
      async function run() {
        log.push({ table, mode, filters, updateValues });
        const h = tables[table] || {};
        if (mode === 'update') return (h.update ? h.update(updateValues, filters) : []) || [];
        return (h.select ? h.select(filters) : []) || [];
      }
      return chain;
    },
  };
}

function baseGrant(overrides = {}) {
  return {
    id: 'g1', tenant_id: 't1', event_type: 'event', event_id: 'ev1',
    speaker_id: 'sp1', speaker_name: 'Ada Lovelace',
    member_id: 'm1', organization_id: 'o1', status: 'granted',
    voucher_id: 'v1', voucher_value: 100, badge_id: 'b1', member_badge_id: 'mb1',
    notified_at: null,
    member_notified_at: null, org_notified_at: null,
    member_notify_lease_at: null, org_notify_lease_at: null,
    ...overrides,
  };
}

// Stateful grant table: compare-and-set updates mutate the row like the real
// DB — `.is(col, null)` and `.eq(col, value)` filters must match to update.
function grantTable(row) {
  return {
    select: (filters) => {
      if (filters.id) return row.id === filters.id ? [{ ...row }] : [];
      if (filters.lifecycle_version === 1) return row.lifecycle_version === 1
        && ['badge','voucher'].some(reward => row[`${reward}_issued_at`] && !row[`${reward}_notified_at`]) ? [{ ...row }] : [];
      if (filters['lifecycle_version is'] === null && row.lifecycle_version === 1) return [];
      return row.status === 'granted' && !row.notified_at ? [{ ...row }] : [];
    },
    update: (values, filters) => {
      for (const [key, val] of Object.entries(filters)) {
        if (key.endsWith(' is')) {
          if (row[key.slice(0, -3)] !== val) return [];
        } else if (key === 'id') {
          if (row.id !== val) return [];
        } else if (row[key] !== val) {
          return [];
        }
      }
      Object.assign(row, values);
      return [{ id: row.id }];
    },
  };
}

function standardTables(grantRow) {
  return {
    speaker_award_grant: grantTable(grantRow),
    event: { select: () => [{ id: 'ev1', tenant_id: 't1', title: 'Annual Summit & Expo' }] },
    tenant: { select: () => [{ slug: 'acme' }] },
    voucher: { select: () => [{ id: 'v1', value: 100, expires_at: '2027-01-31', code: 'SPK-X' }] },
    badge: { select: () => [{ id: 'b1', name: 'Speaker 2026' }] },
    member: {
      select: (filters) => {
        if ('is_primary_contact' in filters) throw new Error('column member.is_primary_contact does not exist');
        return [{ id: 'm1', email: 'ada@example.com', first_name: 'Ada' }];
      },
    },
    organization: { select: () => [{ id: 'o1', name: 'Acme Ltd', invoicing_email: 'invoices@acme.example', email: null }] },
  };
}

function stagedGrant(first) {
  const row = baseGrant({ lifecycle_version: 1, status: 'pending',
    badge_issued_at: first === 'badge' ? new Date().toISOString() : null,
    voucher_issued_at: first === 'voucher' ? new Date().toISOString() : null,
    voucher_id: first === 'voucher' ? 'v1' : null,
    member_badge_id: first === 'badge' ? 'mb1' : null,
  });
  for (const reward of ['badge','voucher']) for (const suffix of [
    'notified_at','member_notified_at','org_notified_at','member_notify_lease_at','org_notify_lease_at',
  ]) row[`${reward}_${suffix}`] = null;
  return row;
}

for (const first of ['badge','voucher']) test(`${first} notifies while other reward waits; later stage never repeats it`, async () => {
  const row=stagedGrant(first), sent=[];
  const db=makeFakeDb(standardTables(row));
  const send=async message=>{ sent.push(message); return {success:true}; };
  const summary=await sendPendingSpeakerAwardNotifications({db,send});
  assert.equal(summary.failed,0);
  assert.equal(sent.length,first==='badge'?1:2);
  assert.ok(row[`${first}_notified_at`]);
  const firstBody=sent[0].html;
  assert.equal(firstBody.includes('Speaker 2026'),first==='badge');
  assert.equal(firstBody.includes('£100.00'),first==='voucher');
  const later=first==='badge'?'voucher':'badge';
  row[`${later}_issued_at`]=new Date().toISOString();
  row.voucher_id='v1'; row.member_badge_id='mb1'; row.status='granted';
  sent.length=0;
  await sendPendingSpeakerAwardNotifications({db,send});
  assert.equal(sent.length,later==='badge'?1:2);
  assert.equal(sent[0].html.includes('Speaker 2026'),later==='badge');
  assert.equal(sent[0].html.includes('£100.00'),later==='voucher');
  sent.length=0;
  await sendPendingSpeakerAwardNotifications({db,send});
  assert.equal(sent.length,0);
});

test('stage retries retain successful recipients without blocking the other reward',async()=>{
  const row=stagedGrant('voucher');
  row.badge_issued_at=new Date().toISOString(); row.member_badge_id='mb1';
  const db=makeFakeDb(standardTables(row)), sent=[];
  await sendPendingSpeakerAwardNotifications({db,send:async message=>{
    sent.push(message);
    return {success: message.to!=='invoices@acme.example'};
  }});
  assert.ok(row.badge_notified_at);
  assert.ok(row.voucher_member_notified_at);
  assert.equal(row.voucher_notified_at,null);
  assert.equal(row.voucher_org_notify_lease_at,null);
  sent.length=0;
  await sendPendingSpeakerAwardNotifications({db,send:async message=>{sent.push(message);return {success:true};}});
  assert.equal(sent.length,1);
  assert.equal(sent[0].to,'invoices@acme.example');
  assert.ok(row.voucher_notified_at);
});

test('concurrent staged sweeps claim each reward and recipient independently',async()=>{
  const row=stagedGrant('badge');
  row.voucher_issued_at=new Date().toISOString();row.voucher_id='v1';
  const db=makeFakeDb(standardTables(row)), sent=[];
  const send=async message=>{sent.push(message);await Promise.resolve();return {success:true};};
  await Promise.all([
    sendPendingSpeakerAwardNotifications({db,send}),
    sendPendingSpeakerAwardNotifications({db,send}),
  ]);
  assert.equal(sent.length,3,'one badge member, one voucher member and one voucher organisation send');
  assert.ok(row.badge_notified_at);assert.ok(row.voucher_notified_at);
  assert.equal(sent.filter(message=>message.html.includes('Speaker 2026')).length,1);
  assert.equal(row.badge_member_notify_lease_at,null);
  assert.equal(row.voucher_member_notify_lease_at,null);
  assert.equal(row.voucher_org_notify_lease_at,null);
});

test('new award emails use escaped organisation terminology without changing recipients', async () => {
  const sent = [];
  const row = baseGrant();
  const tables = standardTables(row);
  tables.system_settings = { select: filters => {
    assert.equal(filters.tenant_id, row.tenant_id);
    assert.equal(filters.setting_key, 'organization_voucher_display_name');
    return [{ setting_value: ' Credit & Learning ' }];
  } };
  await sendPendingSpeakerAwardNotifications({
    db: makeFakeDb(tables), send: async msg => { sent.push(msg); return { success: true }; },
  });
  assert.equal(sent.length, 2);
  for (const message of sent) assert.match(message.html, /Credit &amp; Learning/);
  assert.equal(sent[0].to, 'ada@example.com');
  assert.equal(sent[1].to, 'invoices@acme.example');
});

test('sends member + org billing emails, stamps deliveries and notified_at, clears leases', async () => {
  const sent = [];
  const row = baseGrant();
  const log = [];
  const db = makeFakeDb(standardTables(row), log);
  const summary = await sendPendingSpeakerAwardNotifications({
    db, send: async (msg) => { sent.push(msg); return { success: true }; },
  });
  assert.equal(summary.notified, 1);
  assert.equal(summary.failed, 0);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].to, 'ada@example.com');
  assert.equal(sent[1].to, 'invoices@acme.example');
  assert.match(sent[0].subject, /Annual Summit & Expo/);
  assert.match(sent[0].html, /Annual Summit &amp; Expo/); // escaped in body
  assert.match(sent[0].html, /£100\.00/);
  assert.match(sent[0].html, /31 January 2027/);
  assert.match(sent[0].html, /Speaker 2026/);
  assert.match(sent[0].html, /Balances/);
  assert.match(sent[1].html, /Ada Lovelace/);
  assert.ok(row.member_notified_at && row.org_notified_at && row.notified_at);
  assert.equal(row.member_notify_lease_at, null);
  assert.equal(row.org_notify_lease_at, null);
  for (const table of ['event', 'voucher', 'badge', 'member', 'organization', 'speaker_award_grant']) {
    const relevant = log.filter(entry => entry.table === table && entry.table !== 'speaker_award_grant' || entry.table === table && entry.filters.id === 'g1');
    assert.ok(relevant.length > 0, `${table} was accessed`);
    assert.ok(relevant.every(entry => entry.filters.tenant_id === 't1'), `${table} access is tenant-scoped`);
  }
});

test('foreign-tenant event data is never used for notifications', async () => {
  const sent = [];
  const log = [];
  const row = baseGrant();
  const tables = standardTables(row);
  tables.event = {
    select: filters => filters.tenant_id === 'foreign'
      ? [{ id: 'ev1', tenant_id: 'foreign', title: 'Foreign Secret Event' }]
      : [],
  };
  const summary = await sendPendingSpeakerAwardNotifications({
    db: makeFakeDb(tables, log),
    send: async message => { sent.push(message); return { success: true }; },
  });
  assert.equal(summary.failed, 1);
  assert.equal(sent.length, 0);
  assert.equal(row.notified_at, null);
  assert.equal(log.find(entry => entry.table === 'event')?.filters.tenant_id, 't1');
});

test('partial failure keeps delivered recipient, retries only the failed one', async () => {
  const row = baseGrant();
  const db = makeFakeDb(standardTables(row));
  const summary = await sendPendingSpeakerAwardNotifications({
    db,
    send: async (msg) => (msg.to === 'ada@example.com' ? { success: true } : { success: false, error: 'mailgun down' }),
  });
  assert.equal(summary.notified, 0);
  assert.equal(summary.failed, 1);
  assert.ok(row.member_notified_at, 'member delivery persisted');
  assert.equal(row.org_notified_at, null);
  assert.equal(row.org_notify_lease_at, null, 'failed lease released for retry');
  assert.equal(row.notified_at, null, 'overall not stamped while a recipient is owed');

  // Retry: only the org email is resent.
  const resent = [];
  const summary2 = await sendPendingSpeakerAwardNotifications({
    db, send: async (msg) => { resent.push(msg); return { success: true }; },
  });
  assert.equal(resent.length, 1);
  assert.equal(resent[0].to, 'invoices@acme.example');
  assert.equal(summary2.notified, 1);
  assert.ok(row.notified_at);
});

test('all sends failing releases every lease and leaves grant retryable', async () => {
  const row = baseGrant();
  const db = makeFakeDb(standardTables(row));
  const summary = await sendPendingSpeakerAwardNotifications({
    db, send: async () => ({ success: false, error: 'mailgun down' }),
  });
  assert.equal(summary.notified, 0);
  assert.equal(summary.failed, 1);
  assert.equal(row.member_notified_at, null);
  assert.equal(row.org_notified_at, null);
  assert.equal(row.member_notify_lease_at, null);
  assert.equal(row.org_notify_lease_at, null);
  assert.equal(row.notified_at, null);
});

test('a live lease held by another worker is skipped and NOT treated as delivered', async () => {
  const sent = [];
  // Worker A holds a fresh (unexpired) lease on the org email and has not
  // sent yet; worker B (this run) delivers the member email.
  const row = baseGrant({ org_notify_lease_at: new Date().toISOString() });
  const db = makeFakeDb(standardTables(row));
  const summary = await sendPendingSpeakerAwardNotifications({
    db, send: async (msg) => { sent.push(msg); return { success: true }; },
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'ada@example.com');
  assert.ok(row.member_notified_at);
  assert.equal(row.org_notified_at, null);
  assert.equal(row.notified_at, null, 'must not stamp overall done off another worker\'s lease');
  assert.equal(summary.failed, 0, 'not a failure — the other worker owns the send');

  // Worker A then crashes without sending: after the lease expires the sweep
  // recovers the abandoned claim and delivers the org email.
  row.org_notify_lease_at = new Date(Date.now() - LEASE_TTL_MS - 60_000).toISOString();
  const recovered = [];
  const summary2 = await sendPendingSpeakerAwardNotifications({
    db, send: async (msg) => { recovered.push(msg); return { success: true }; },
  });
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].to, 'invoices@acme.example');
  assert.equal(summary2.notified, 1);
  assert.ok(row.org_notified_at && row.notified_at);
});

test('stale (abandoned) lease is stolen via CAS on its exact value', async () => {
  const staleLease = new Date(Date.now() - LEASE_TTL_MS - 60_000).toISOString();
  const row = baseGrant({
    member_notified_at: '2026-08-01T00:00:00Z',
    org_notify_lease_at: staleLease,
  });
  const sent = [];
  const log = [];
  const db = makeFakeDb(standardTables(row), log);
  const summary = await sendPendingSpeakerAwardNotifications({
    db, send: async (msg) => { sent.push(msg); return { success: true }; },
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'invoices@acme.example');
  assert.equal(summary.notified, 1);
  assert.ok(row.notified_at);
  const steal = log.find(l => l.table === 'speaker_award_grant' && l.mode === 'update' && l.filters.org_notify_lease_at === staleLease);
  assert.ok(steal, 'steal must CAS against the exact stale lease value');
});

test('lease theft while original send is in flight: original stamp never clobbers thief lease, thief skips delivered recipient', async () => {
  // Single-recipient (badge-only) grant. The THIEF (this sweep) steals a
  // stale lease. Mid-send (inside the send callback) we simulate the
  // ORIGINAL worker's slow send finally completing: it stamps delivery
  // (CAS on IS NULL) and CAS-releases ITS old lease value.
  const staleLease = new Date(Date.now() - LEASE_TTL_MS - 60_000).toISOString();
  const row = baseGrant({
    voucher_id: null, voucher_value: null, organization_id: null,
    member_notify_lease_at: staleLease,
  });
  const tables = standardTables(row);
  const grants = tables.speaker_award_grant;
  const db = makeFakeDb(tables);
  let leaseDuringOriginalFinish = null;
  const summary = await sendPendingSpeakerAwardNotifications({
    db,
    send: async () => {
      // Original worker finishes now, using the FIXED semantics:
      grants.update({ member_notified_at: '2026-08-03T10:00:00Z' }, { id: row.id, 'member_notified_at is': null });
      grants.update({ member_notify_lease_at: null }, { id: row.id, member_notify_lease_at: staleLease }); // CAS on its OWN old value
      leaseDuringOriginalFinish = row.member_notify_lease_at;
      return { success: true }; // thief's duplicate send also lands (at-least-once)
    },
  });
  // The original's CAS release must NOT have cleared the thief's newer lease.
  assert.ok(leaseDuringOriginalFinish, 'thief lease survives the original worker completion');
  // Thief's stamp is a no-op (IS NULL CAS), original's stamp stands.
  assert.equal(row.member_notified_at, '2026-08-03T10:00:00Z');
  // Thief released its own lease afterwards; grant fully settled.
  assert.equal(row.member_notify_lease_at, null);
  assert.ok(row.notified_at);
  assert.equal(summary.failed, 0);
});

test('post-acquire recheck: never sends when delivery was stamped after the sweep read', async () => {
  const row = baseGrant({ voucher_id: null, voucher_value: null, organization_id: null });
  const tables = standardTables(row);
  const snapshot = { ...row }; // stale sweep read: delivered still null
  const realSelect = tables.speaker_award_grant.select;
  tables.speaker_award_grant.select = (filters) => (filters.id ? realSelect(filters) : [snapshot]);
  // Another worker delivers between the sweep read and our lease acquisition.
  row.member_notified_at = '2026-08-03T09:00:00Z';
  const sent = [];
  const db = makeFakeDb(tables);
  const summary = await sendPendingSpeakerAwardNotifications({
    db, send: async (msg) => { sent.push(msg); return { success: true }; },
  });
  assert.equal(sent.length, 0, 'recheck must prevent a duplicate send');
  assert.equal(row.member_notify_lease_at, null, 'our lease released');
  assert.ok(row.notified_at, 'grant settled off the existing delivery stamp');
  assert.equal(summary.failed, 0);
});

test('crash after send but before delivery stamp resends after lease expiry (at-least-once)', async () => {
  // Simulated aftermath: email went out, worker died before stamping
  // member_notified_at — all that remains is a now-stale lease.
  const row = baseGrant({
    voucher_id: null, voucher_value: null, organization_id: null, // badge-only, single recipient
    member_notify_lease_at: new Date(Date.now() - LEASE_TTL_MS - 1000).toISOString(),
  });
  const sent = [];
  const db = makeFakeDb(standardTables(row));
  const summary = await sendPendingSpeakerAwardNotifications({
    db, send: async (msg) => { sent.push(msg); return { success: true }; },
  });
  assert.equal(sent.length, 1, 'owed email is resent, never lost');
  assert.equal(summary.notified, 1);
  assert.ok(row.member_notified_at && row.notified_at);
});

test('sweep works for complex_event grants (event fetched from complex_event table)', async () => {
  const sent = [];
  const row = baseGrant({ event_type: 'complex_event', event_id: 'ce1' });
  const tables = standardTables(row);
  delete tables.event;
  tables.complex_event = { select: () => [{ id: 'ce1', tenant_id: 't1', title: 'Big Conference' }] };
  const db = makeFakeDb(tables);
  const summary = await sendPendingSpeakerAwardNotifications({
    db, send: async (msg) => { sent.push(msg); return { success: true }; },
  });
  assert.equal(summary.notified, 1);
  assert.match(sent[0].subject, /Big Conference/);
});

test('badge-only grant emails only the member, no voucher wording', async () => {
  const sent = [];
  const row = baseGrant({ voucher_id: null, voucher_value: null, organization_id: null });
  const db = makeFakeDb(standardTables(row));
  const summary = await sendPendingSpeakerAwardNotifications({
    db, send: async (msg) => { sent.push(msg); return { success: true }; },
  });
  assert.equal(summary.notified, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'ada@example.com');
  assert.match(sent[0].html, /Speaker 2026/);
  assert.doesNotMatch(sent[0].html, /voucher/i);
  assert.ok(row.notified_at && !row.org_notified_at);
});

test('billing contact falls back to organization email when invoicing_email is missing, never querying member.is_primary_contact', async () => {
  const sent = [];
  const row = baseGrant();
  const tables = standardTables(row);
  tables.organization = { select: () => [{ id: 'o1', name: 'Acme Ltd', invoicing_email: '', email: 'billing@org.example' }] };
  const db = makeFakeDb(tables);
  const summary = await sendPendingSpeakerAwardNotifications({
    db, send: async (msg) => { sent.push(msg); return { success: true }; },
  });
  assert.equal(summary.failed, 0);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].to, 'billing@org.example');
});

test('blank invoicing_email and organization email still notifies the speaker without failing', async () => {
  const sent = [];
  const row = baseGrant();
  const tables = standardTables(row);
  tables.organization = { select: () => [{ id: 'o1', name: 'University of East Anglia', invoicing_email: '', email: null }] };
  const db = makeFakeDb(tables);
  const summary = await sendPendingSpeakerAwardNotifications({
    db, send: async (msg) => { sent.push(msg); return { success: true }; },
  });
  assert.equal(summary.failed, 0);
  assert.equal(summary.notified, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'ada@example.com');
  assert.ok(row.member_notified_at && row.notified_at && !row.org_notified_at);
});

test('voucher lookup error fails the attempt and leaves grant retryable (never falsely notified)', async () => {
  const row = baseGrant({ badge_id: null, member_badge_id: null }); // voucher-only
  const tables = standardTables(row);
  let failOnce = true;
  const realVoucher = tables.voucher.select;
  tables.voucher.select = (filters) => {
    if (failOnce) { failOnce = false; throw new Error('transient read outage'); }
    return realVoucher(filters);
  };
  const db = makeFakeDb(tables);
  const summary = await sendPendingSpeakerAwardNotifications({
    db, send: async () => { throw new Error('should not send during outage'); },
  });
  assert.equal(summary.notified, 0);
  assert.equal(summary.failed, 1);
  assert.equal(row.notified_at, null, 'must stay unnotified so the sweep retries');

  // Outage over: next sweep delivers.
  const sent = [];
  const summary2 = await sendPendingSpeakerAwardNotifications({
    db, send: async (msg) => { sent.push(msg); return { success: true }; },
  });
  assert.equal(summary2.notified, 1);
  assert.equal(sent.length, 2); // member + org billing
  assert.ok(row.notified_at);
});

test('badge lookup error fails the attempt and leaves grant retryable', async () => {
  const row = baseGrant({ voucher_id: null, voucher_value: null, organization_id: null }); // badge-only
  const tables = standardTables(row);
  let failOnce = true;
  const realBadge = tables.badge.select;
  tables.badge.select = (filters) => {
    if (failOnce) { failOnce = false; throw new Error('transient read outage'); }
    return realBadge(filters);
  };
  const db = makeFakeDb(tables);
  const summary = await sendPendingSpeakerAwardNotifications({
    db, send: async () => { throw new Error('should not send during outage'); },
  });
  assert.equal(summary.failed, 1);
  assert.equal(row.notified_at, null);

  const sent = [];
  const summary2 = await sendPendingSpeakerAwardNotifications({
    db, send: async (msg) => { sent.push(msg); return { success: true }; },
  });
  assert.equal(summary2.notified, 1);
  assert.equal(sent.length, 1);
  assert.ok(row.notified_at);
});

test('member lookup error on a badge-only grant is retryable, not "no recipients"', async () => {
  const row = baseGrant({ voucher_id: null, voucher_value: null, organization_id: null });
  const tables = standardTables(row);
  tables.member = { select: () => { throw new Error('transient read outage'); } };
  const db = makeFakeDb(tables);
  const summary = await sendPendingSpeakerAwardNotifications({
    db, send: async () => { throw new Error('should not send'); },
  });
  assert.equal(summary.failed, 1);
  assert.equal(row.notified_at, null);
});

test('no resolvable recipients stamps notified_at (no infinite retries)', async () => {
  const row = baseGrant({ member_id: null });
  const tables = standardTables(row);
  tables.member = { select: () => [] };
  tables.organization = { select: () => [{ id: 'o1', name: 'Acme Ltd', invoicing_email: null }] };
  const db = makeFakeDb(tables);
  const summary = await sendPendingSpeakerAwardNotifications({
    db, send: async () => { throw new Error('should not send'); },
  });
  assert.equal(summary.notified, 0);
  assert.equal(summary.failed, 0);
  assert.ok(row.notified_at, 'stamped so it never re-enters the sweep');
});
