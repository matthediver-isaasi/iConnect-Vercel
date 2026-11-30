// Print timeouts must never cause a second badge for the same job.
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { createMemoryLogger } from '../src/logger.js';
import { MockPrinterAdapter } from '../src/printers/MockPrinterAdapter.js';
import { PrinterAdapter } from '../src/printers/PrinterAdapter.js';
import { PrintProcessor } from '../src/queue/processor.js';
import { QueueStore } from '../src/queue/store.js';
import { removeDir, tempDir, waitFor } from './support/harness.mjs';
import { sampleRenderPayload } from './support/fakeIconnect.mjs';

const JOB_ID = '00000000-0000-4000-8000-000000000001';
const options = { maxAttempts: 4, retryBaseMs: 20, retryMaxMs: 50, printTimeoutMs: 100, idlePollMs: 10 };
let cleanups = [];
afterEach(async () => { for (const fn of cleanups.reverse()) await fn(); cleanups = []; });

function setup(adapter) {
  const store = new QueueStore(':memory:');
  store.acceptJob({ jobId: JOB_ID, jobNumber: 1, jobType: 'badge', renderPayload: sampleRenderPayload(), credentialId: 'c' });
  const processor = new PrintProcessor({ store, adapter, log: createMemoryLogger(), options });
  cleanups.push(async () => { await processor.stop(); store.close(); });
  return { store, processor };
}

/** An adapter whose print ignores cancellation and finishes after `finishAfterMs`. */
class LateAdapter extends PrinterAdapter {
  constructor(finishAfterMs, { knowsOutcome = true } = {}) {
    super({});
    this.finishAfterMs = finishAfterMs;
    this.knowsOutcome = knowsOutcome;
    this.outputs = [];
    this.calls = 0;
  }
  get type() { return 'late'; }
  async getStatus() { return { state: 'READY' }; }
  async printBadge(request) {
    this.calls += 1;
    this.inFlight = request.jobId;
    await new Promise(resolve => setTimeout(resolve, this.finishAfterMs));
    this.inFlight = null;
    this.outputs.push(request.jobId);
    return { ok: true, outputs: { files: { png: 'late.png' } } };
  }
  async cancelJob() { return { cancelled: false }; }
  async getJobOutcome(jobId) {
    if (!this.knowsOutcome || this.inFlight === jobId) return 'unknown';
    return this.outputs.includes(jobId) ? 'printed' : 'not_printed';
  }
}

describe('print timeouts', () => {
  it('accepts a print that completes after the timeout without printing again', async () => {
    const adapter = new LateAdapter(300);
    const { store, processor } = setup(adapter);
    processor.start();
    await waitFor(() => ['PRINTED', 'FAILED'].includes(store.getJob(JOB_ID).status), { message: 'job finished' });
    assert.equal(store.getJob(JOB_ID).status, 'PRINTED');
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(adapter.calls, 1);
    assert.deepEqual(adapter.outputs, [JOB_ID]);
  });

  it('fails an unconfirmable print instead of retrying it', async () => {
    const adapter = new LateAdapter(3000, { knowsOutcome: false });
    const { store, processor } = setup(adapter);
    processor.start();
    await waitFor(() => store.getJob(JOB_ID).status === 'FAILED', { timeout: 5000, message: 'job failed' });
    assert.equal(store.getJob(JOB_ID).last_error_code, 'PRINT_UNCONFIRMED');
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(adapter.calls, 1, 'never re-sent to the printer');
  });

  it('retries a slow mock print only after cancelling it, producing exactly one badge', async () => {
    const dir = tempDir();
    cleanups.push(() => removeDir(dir));
    const adapter = new MockPrinterAdapter({ stateDir: dir, outputDir: dir });
    await adapter.initialise();
    adapter.setState('READY');
    adapter.setSimulation({ mode: 'slow', slowMs: 400 });
    const { store, processor } = setup(adapter);
    processor.start();
    await waitFor(() => store.getJob(JOB_ID).last_error_code === 'PRINT_TIMEOUT', { timeout: 5000, message: 'timed out and cancelled' });
    adapter.setSimulation({ mode: 'normal' });
    await waitFor(() => store.getJob(JOB_ID).status === 'PRINTED', { timeout: 5000, message: 'printed on retry' });
    assert.equal(adapter.listOutputs().filter(o => o.name.endsWith('.png')).length, 1);
  });
});
