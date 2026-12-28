import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPublicBespoke, saveBespoke, submitBespokeEnquiry, submitDemoRequest } from './bespoke.js';
import { readEnquiry, validateBespoke } from '../../shared/bespoke.js';

const row = {
  published: true, name: 'Bespoke', subtitle: 's', price_heading: 'Let’s talk.', price_description: 'p', description: 'd',
  benefits: ['One'], cta_text: 'Discuss', cta_url: '/saas/bespoke', revision: 1,
};
function fakeDb({ offering = row, recent = 0 } = {}) {
  const inserted = [];
  return {
    inserted,
    from: (table) => {
      let filter = '';
      const q = {
        select: () => q, order: () => q, limit: () => q, gt: () => q,
        eq: (column) => { filter ||= column; return q; },
        maybeSingle: () => q,
        insert: (value) => { inserted.push(value); return q; },
        then: (resolve, reject) => Promise.resolve({ data: table === 'bespoke_offering' ? offering
          : table === 'launch_workshop_settings' ? { notification_emails: ['team@example.test'] }
            : filter === 'email' ? Array(recent).fill({ id: 'x' }) : [] }).then(resolve, reject),
      };
      return q;
    },
  };
}
const body = { fullName: 'A', email: 'A@Example.test', organisationName: 'Org <b>', message: 'Hello', submissionKey: '11111111-1111-4111-8111-111111111111' };

test('only a complete, published offering with a safe destination is public', async () => {
  assert.equal((await loadPublicBespoke(fakeDb())).ctaUrl, '/iconnect/signature');
  assert.equal(await loadPublicBespoke(fakeDb({ offering: { ...row, published: false } })), null);
  for (const cta_url of ['javascript:alert(1)', '//evil.test', '/\\evil.test']) {
    assert.equal(await loadPublicBespoke(fakeDb({ offering: { ...row, cta_url } })), null, cta_url);
  }
  assert.match(validateBespoke({ ...(await loadPublicBespoke(fakeDb())), published: true, name: '' }), /offering name/);
  await assert.rejects(saveBespoke(fakeDb(), { offering: {} }, { by: 'x' }), /published/);
});

test('an enquiry is stored as Bespoke interest and the team and sender are told', async () => {
  const db = fakeDb();
  const sent = [];
  const result = await submitBespokeEnquiry(db, body, { ip: '1.1.1.1', email: async (m) => sent.push(m) });
  assert.match(result.reference, /^BE-[0-9A-F]{8}$/);
  assert.equal(db.inserted[0].email, 'a@example.test');
  assert.deepEqual(sent.map((m) => m.to), ['a@example.test', 'team@example.test']);
  assert.match(sent[1].html, /Org &lt;b&gt;/);
});

test('incomplete, unpublished or repeated enquiries send nothing', async () => {
  const email = async () => assert.fail('no email');
  assert.ok(readEnquiry({}).errors.message);
  await assert.rejects(submitBespokeEnquiry(fakeDb(), { ...body, company_url: 'x' }, { email }), /could not be sent/);
  await assert.rejects(submitBespokeEnquiry(fakeDb({ offering: { ...row, published: false } }), body, { email }), /not open/);
  await assert.rejects(submitBespokeEnquiry(fakeDb({ recent: 3 }), body, { email }), /Too many/);
});

test('a migration demo request records its source and does not need the Signature offering', async () => {
  const db = fakeDb({ offering: { ...row, published: false } });
  const sent = [];
  const request = { fullName: 'A', email: 'A@Example.test', organisationName: 'Org', renewalDate: 'June 2027', submissionKey: body.submissionKey };
  const result = await submitDemoRequest(db, request, { email: async (m) => sent.push(m) });
  assert.match(result.reference, /^YM-[0-9A-F]{8}$/);
  assert.equal(db.inserted[0].message, 'Source: YourMembership Migration\nRenewal date: June 2027');
  assert.equal(db.inserted[0].current_system, 'YourMembership');
  assert.deepEqual(sent.map((m) => m.to), ['a@example.test', 'team@example.test']);
  assert.match(sent[1].subject, /YourMembership Migration/);
  await assert.rejects(submitDemoRequest(db, { ...request, company_url: 'x' }, {}), /could not be sent/);
  await assert.rejects(submitDemoRequest(db, { ...request, email: 'no' }, {}), /valid email/);
});
