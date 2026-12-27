import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getDomainDnsStatus, pointingRecord } from './domainDnsStatus.js';

const provider = (attached, config, status = 200) => async (url) => ({
  ok: status === 200, status, json: async () => (url.includes('/config') ? config : attached),
});
const check = (domain, fetchImpl) => getDomainDnsStatus(domain, { token: 't', projectId: 'p', fetchImpl });

test('the record matches the domain that was entered', () => {
  assert.deepEqual(pointingRecord('example.org'), { type: 'A', name: '@', value: '76.76.21.21' });
  assert.deepEqual(pointingRecord('example.org.uk'), { type: 'A', name: '@', value: '76.76.21.21' });
  assert.deepEqual(pointingRecord('members.example.co.uk'), { type: 'CNAME', name: 'members', value: 'cname.vercel-dns.com' });
  assert.equal(pointingRecord('a.example.org', { recommendedCNAME: [{ rank: 1, value: 'x.example.net.' }] }).value, 'x.example.net');
});

test('ownership alone is not active: DNS must point to us', async () => {
  const status = await check('members.example.org', provider({ verified: true }, { misconfigured: true }));
  assert.equal(status.verified, false);
  assert.equal(status.records.length, 1);
});

test('a bare domain needs both itself and www', async () => {
  const status = await check('example.org', provider({ verified: true }, { misconfigured: true }));
  assert.deepEqual(status.records.map((record) => [record.type, record.name]), [['A', '@'], ['CNAME', 'www']]);
  const half = await check('example.org', async (url) => ({
    ok: true, status: 200,
    json: async () => (url.includes('/config') ? { misconfigured: url.includes('www.') } : { verified: true }),
  }));
  assert.equal(half.verified, false);
});

test('a working domain is active and asks for nothing', async () => {
  assert.deepEqual(await check('example.org', provider({ verified: true }, { misconfigured: false })),
    { verified: true, checked: true, records: [] });
});

test('an ownership record is listed when the provider asks for one', async () => {
  const status = await check('members.example.org', provider(
    { verified: false, verification: [{ type: 'TXT', domain: '_vercel.example.org', value: 'proof' }] },
    { misconfigured: false },
  ));
  assert.deepEqual(status.records[0], { type: 'TXT', name: '_vercel', value: 'proof' });
});

test('a failed lookup is never reported as working', async () => {
  const status = await check('members.example.org', provider({}, {}, 500));
  assert.equal(status.verified, false);
  assert.equal(status.checked, false);
  assert.equal(status.records.length, 1);
});
