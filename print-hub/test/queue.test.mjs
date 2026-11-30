import assert from 'node:assert/strict';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { QueueStore } from '../src/queue/store.js';
import { removeDir, tempDir } from './support/harness.mjs';
import { sampleRenderPayload } from './support/fakeIconnect.mjs';

const dir = tempDir();
after(() => removeDir(dir));

const job = (n, extra = {}) => ({ jobId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, jobNumber: n, jobType: 'badge',
  renderPayload: sampleRenderPayload({ full_name: `Person ${n}` }), credentialId: 'cred-1', ...extra });

describe('local queue store', () => {
  it('survives a restart with queue, ledger and unsent reports intact', () => {
    const file = path.join(dir, 'durable.sqlite');
    const store = new QueueStore(file);
    assert.equal(store.acceptJob(job(2)).outcome, 'accepted');
    assert.equal(store.acceptJob(job(1)).outcome, 'accepted');
    store.markPrinting(job(1).jobId, 1);
    store.close();

    const reopened = new QueueStore(file);
    assert.equal(reopened.queueDepth(), 2);
    assert.equal(reopened.getJob(job(1).jobId).status, 'PRINTING');
    assert.deepEqual(reopened.pendingReports().map(r => r.status), ['RECEIVED_BY_HUB', 'RECEIVED_BY_HUB', 'PRINTING']);
    assert.equal(reopened.acceptJob(job(1)).outcome, 'duplicate_job');
    reopened.close();
  });

  it('records accepted jobs permanently and rejects duplicate idempotency keys', () => {
    const store = new QueueStore(':memory:');
    assert.equal(store.acceptJob(job(1, { idempotencyKey: 'booking-1:print' })).outcome, 'accepted');
    assert.equal(store.acceptJob(job(1)).outcome, 'duplicate_job');
    assert.equal(store.acceptJob(job(9, { idempotencyKey: 'booking-1:print' })).outcome, 'duplicate_key');
    store.markPrinted(job(1).jobId, 1, null);
    // Payload retention purge removes attendee data but never the ledger.
    store.now = () => Date.now() + 30 * 86400000;
    assert.equal(store.purgeFinishedPayloads(7), 1);
    assert.equal(store.getJob(job(1).jobId).render_payload, null);
    assert.equal(store.acceptJob(job(1)).outcome, 'duplicate_job');
    store.close();
  });

  it('serves jobs strictly in iConnect order, then arrival order', () => {
    const store = new QueueStore(':memory:');
    for (const n of [5, 3, 4]) store.acceptJob(job(n));
    assert.equal(store.headJob().job_number, 3);
    store.markPrinted(job(3).jobId, 1, null);
    assert.equal(store.headJob().job_number, 4);
    store.markRetry(job(4).jobId, 1, Date.now() + 60000, 'X', 'later');
    assert.equal(store.headJob().job_number, 4, 'a retrying job keeps its place: later jobs do not overtake it');
    store.close();
  });

  it('records an invalid payload as FAILED with both reports', () => {
    const store = new QueueStore(':memory:');
    store.acceptJob({ ...job(1), renderPayload: null, invalid: { code: 'INVALID_RENDER_PAYLOAD', message: 'bad' } });
    assert.equal(store.getJob(job(1).jobId).status, 'FAILED');
    assert.deepEqual(store.pendingReports().map(r => [r.status, r.error_code]), [['RECEIVED_BY_HUB', null], ['FAILED', 'INVALID_RENDER_PAYLOAD']]);
    assert.equal(store.headJob(), null);
    store.close();
  });

  it('abandons pending work from a revoked pairing', () => {
    const store = new QueueStore(':memory:');
    store.acceptJob(job(1));
    store.acceptJob(job(2, { credentialId: 'cred-2' }));
    const result = store.abandonCredential('cred-1');
    assert.equal(result.jobs, 1);
    assert.equal(store.getJob(job(1).jobId).status, 'CANCELLED');
    assert.equal(store.getJob(job(2).jobId).status, 'QUEUED');
    assert.deepEqual(store.pendingReports().map(r => r.credential_id), ['cred-2']);
    store.close();
  });
});
