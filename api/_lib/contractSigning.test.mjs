import test from 'node:test';
import assert from 'node:assert/strict';
import { recordContractSignature } from './contractSigning.js';
import { planCorrection } from '../../scripts/backfill-contract-signature-status.mjs';

const agreement = { id: 'agreement', fields: [{ id: 's', type: 'signature' }] };
const reference = { id: 'reference', fields: [{ id: 't', type: 'textarea' }] };
const signature = { s: { type: 'signature', data: 'x', signed_at: '2026-01-01' } };

function fakeDb(instance) {
  const writes = [];
  const db = {
    from() {
      const query = {
        select: () => query,
        eq: () => query,
        single: async () => ({ data: instance, error: null }),
        update(values) {
          writes.push(values);
          const done = { eq: () => done, then: (resolve) => resolve({ error: null }) };
          return done;
        },
      };
      return query;
    },
  };
  return { db, writes };
}

const record = (form, submissionData, signers, formId = form.id) => {
  const { db, writes } = fakeDb({ id: 'c', form_id: formId, signers });
  return recordContractSignature(db, {
    contractInstanceId: 'c', tenantId: 't', form, submissionId: 'sub', submissionData,
  }).then(result => ({ result, writes }));
};

test('a signature marks the contract received, writing only existing columns', async () => {
  const { writes } = await record(agreement, { ...signature, signer_email: 'A@x.test' }, [{ email: 'a@x.test' }]);
  assert.deepEqual(Object.keys(writes[0]).sort(), ['signers', 'status', 'updated_at']);
  assert.equal(writes[0].status, 'received');
  assert.equal(writes[0].signers[0].signed, true);
});

test('a reference without a signature object completes the matching signer', async () => {
  const { writes } = await record(reference, { signer_email: 'b@x.test', t: 'ok' },
    [{ email: 'a@x.test' }, { email: 'b@x.test' }]);
  assert.equal(writes[0].status, 'received');
  assert.deepEqual(writes[0].signers.map(s => Boolean(s.signed)), [false, true]);
});

test('no update without a required signature, for another form, or an unknown signer', async () => {
  const one = [{ email: 'a@x.test' }];
  const two = [{ email: 'a@x.test' }, { email: 'b@x.test' }];
  for (const { writes } of [
    await record(agreement, { signer_email: 'a@x.test' }, one),
    await record(reference, { signer_email: 'a@x.test' }, one, 'agreement'),
    await record(reference, { signer_email: 'z@x.test' }, two),
  ]) assert.equal(writes.length, 0);
});

test('correction dates the signature from the submission and respects a later demotion', () => {
  const instance = { form_id: 'reference', tenant_id: 't', signers: [{ email: 'a@x.test' }] };
  const submission = {
    id: 'sub', form_id: 'reference', tenant_id: 't', created_date: '2026-02-01T00:00:00Z',
    submission_data: { signer_email: 'a@x.test' },
  };
  const change = planCorrection(instance, reference, [submission]);
  assert.equal(change.signers[0].signed_at, '2026-02-01T00:00:00.000Z');
  const demoted = { ...instance, signers: [{ email: 'a@x.test', demoted_at: '2026-03-01T00:00:00Z' }] };
  assert.equal(planCorrection(demoted, reference, [submission]), null);
});
