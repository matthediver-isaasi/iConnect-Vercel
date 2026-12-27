import test from 'node:test';
import assert from 'node:assert/strict';
import { createTenantDeleteHandler } from '../_routes/platform/tenants/delete.js';
import { listTenantPayments, cancelPayment } from './tenantDeletionPayments.js';
import { isTenantDnsRecord } from './emailDomainService.js';
import { validateProvisionInput } from './provisionTenantService.js';

function setup({ status = 'active', payments = [], fail = [] } = {}) {
  const tenant = { id: 't1', name: 'One', slug: 'one', status, settings: {} };
  const calls = [];
  const db = {
    from: () => {
      const q = {
        select: () => q, eq: () => q, single: async () => ({ data: structuredClone(tenant) }),
        update: (values) => ({ eq: async () => { Object.assign(tenant, values); return {}; } }),
      };
      return q;
    },
    rpc: async (name, args) => {
      calls.push([name, args.p_tenant]);
      if (name === 'platform_lock_tenant') tenant.status = 'deleting';
      return { data: {} };
    },
  };
  const handler = createTenantDeleteHandler({
    db, getOwner: async () => ({ id: 'owner' }), listPayments: async () => payments,
    getClients: async () => ({}), forget: () => {}, cleanup: async () => { calls.push(['dns']); return {}; },
    cancel: async (p) => { if (fail.includes(p.id)) throw new Error('refused'); calls.push(['cancel', p.id]); },
  });
  const send = async (action, confirmSlug = 'one') => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await handler({ method: 'POST', body: { tenantId: 't1', action, confirmSlug } }, res);
    return res;
  };
  return { send, calls };
}
const pay = (id) => ({ key: `dd_mandate:${id}`, kind: 'dd_mandate', id });

test('nothing is cancelled or deleted before the tenant is locked', async () => {
  const { send, calls } = setup({ payments: [pay('a')] });
  assert.equal((await send('delete')).code, 409);
  assert.equal((await send('cancel_payments')).code, 409);
  assert.equal((await send('lock', 'wrong')).code, 400);
  assert.equal((await send(undefined)).code, 400);
  assert.deepEqual(calls, []);
});

test('delete waits until every payment is confirmed cancelled', async () => {
  const fail = ['b'];
  const { send, calls } = setup({ payments: [pay('a'), pay('b')], fail });
  await send('lock');
  const first = await send('cancel_payments');
  assert.equal(first.body.payments.remaining, 1);
  assert.equal(first.body.failures[0].id, 'b');
  assert.equal((await send('delete')).code, 409);
  fail.length = 0;
  assert.equal((await send('cancel_payments')).body.payments.remaining, 0);
  assert.deepEqual(calls.filter(([n]) => n === 'cancel').map((c) => c[1]), ['a', 'b']);
  assert.equal((await send('delete')).body.tenantDeletion, 'success');
  assert.deepEqual(calls.slice(-2), [['platform_delete_tenant', 't1'], ['dns']]);
});

test('payments come only from this tenant records, and an unreadable table is an error', async () => {
  const data = {
    tenant: [{ stripe_subscription_id: null }],
    tenant_subscription: [{ stripe_subscription_id: 'sub_p' }],
    membership_billing_agreements: [{ gocardless_mandate_id: 'MD1', stripe_checkout_session_id: 'cs_1' }],
    membership_payment_plans: [{ gocardless_mandate_id: 'MD1', gocardless_subscription_id: 'SB1' }, { gocardless_subscription_id: 'SB2' }],
    gocardless_mandates: [{ gocardless_mandate_id: 'MD2' }],
  };
  const scopes = [];
  const db = (error) => ({
    from: (table) => {
      const q = {
        select: () => q, order: () => q,
        eq: (column, value) => { scopes.push(value); return q; },
        range: async () => (error ? { error } : { data: data[table] }),
      };
      return q;
    },
  });
  const keys = (await listTenantPayments(db(), 't1')).map((p) => p.key);
  assert.deepEqual(keys.sort(), ['card_checkout:cs_1', 'dd_mandate:MD1', 'dd_mandate:MD2', 'dd_subscription:SB2', 'platform_subscription:sub_p']);
  assert.ok(scopes.every((value) => value === 't1'));
  await assert.rejects(listTenantPayments(db({ code: '57014', message: 'timeout' }), 't1'), /Could not read/);
});

test('a cancellation counts only when the provider confirms it', async () => {
  const gc = (before, after) => ({
    gocardless: async () => ({ getMandate: async () => ({ status: before }), cancelMandate: async () => ({ status: after }) }),
  });
  await cancelPayment(pay('a'), gc('active', 'cancelled'));
  await cancelPayment(pay('a'), gc('cancelled', 'never called'));
  await assert.rejects(cancelPayment(pay('a'), gc('active', 'active')), /still reports/);

  const gone = { subscriptions: { retrieve: async () => { throw Object.assign(new Error('no'), { code: 'resource_missing' }); } } };
  await assert.rejects(cancelPayment({ kind: 'card_subscription', id: 's' }, { tenantStripe: async () => [gone] }), /cannot be confirmed/);
  await assert.rejects(cancelPayment({ kind: 'platform_subscription', id: 's' }, { platform: null }), /not set/);
});

test('DNS cleanup takes only this tenant own mail records', () => {
  const rec = (name, type) => ({ name, type });
  for (const own of [rec('acme', 'TXT'), rec('acme', 'MX'), rec('email.acme', 'CNAME'), rec('pic._domainkey.acme', 'TXT')]) {
    assert.ok(isTenantDnsRecord(own, 'acme'), own.name);
  }
  for (const [name, type, slug] of [['email.other', 'CNAME', 'email'], ['bnms.dev', 'CNAME', 'dev'], ['acme', 'A', 'acme'],
    ['pic._domainkey.acme.dev', 'TXT', 'dev'], ['email.acme2', 'CNAME', 'acme'], ['acme.dev', 'CNAME', 'acme']]) {
    assert.ok(!isTenantDnsRecord(rec(name, type), slug), `${name} for ${slug}`);
  }
});

test('platform host names are reserved, for owner-created tenants too', async () => {
  for (const slug of ['email', 'dev', 'testing', 'preview', 'staging', 'pic', 'smtp']) {
    const errors = await validateProvisionInput({ tenantName: 'X', slug, adminEmail: 'a@example.invalid', adminFirstName: 'A', adminLastName: 'B', isPlatformProvision: true });
    assert.ok(errors.some((e) => e.includes('reserved')), slug);
  }
});

test('DNS cleanup reads every page of records', async () => {
  const { listVercelDnsRecords } = await import('./emailDomainService.js');
  const urls = [];
  const records = await listVercelDnsRecords(async (url) => {
    urls.push(new URL(url));
    const first = urls.length === 1;
    return { ok: true, json: async () => ({ records: [{ id: urls.length }], pagination: { next: first ? 123 : null } }) };
  });
  assert.deepEqual(records.map((r) => r.id), [1, 2]);
  assert.equal(urls[1].searchParams.get('until'), '123');
});
