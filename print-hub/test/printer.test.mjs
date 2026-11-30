import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import sharp from 'sharp';
import { createMemoryLogger } from '../src/logger.js';
import { MockPrinterAdapter } from '../src/printers/MockPrinterAdapter.js';
import { PRINTER_STATES, PrinterAdapter, REQUIRED_METHODS, assertPrinterAdapter } from '../src/printers/PrinterAdapter.js';
import { availablePrinterAdapters, createPrinterAdapter } from '../src/printers/registry.js';
import { renderForPrinter } from '../src/render.js';
import { removeDir, tempDir } from './support/harness.mjs';
import { sampleRenderPayload } from './support/fakeIconnect.mjs';

const dir = tempDir();
after(() => removeDir(dir));
let counter = 0;

async function makeAdapter(extra = {}) {
  counter += 1;
  const adapter = createPrinterAdapter('mock', { log: createMemoryLogger(), stateDir: path.join(dir, `state-${counter}`),
    outputDir: path.join(dir, `prints-${counter}`), ...extra });
  await adapter.initialise();
  return adapter;
}

async function request(adapter, n, values = { full_name: 'Jane Smith', organisation: 'Example Trust' }) {
  const renders = await renderForPrinter(sampleRenderPayload(values), await adapter.getCapabilities());
  return { jobId: `job-${n}`, jobNumber: n, jobType: 'badge', copies: 1, attempt: 1, renders, source: null };
}

describe('printer adapter contract', () => {
  it('registers the mock adapter and validates the interface', async () => {
    assert.deepEqual(availablePrinterAdapters(), ['mock']);
    const adapter = await makeAdapter();
    assert.equal(assertPrinterAdapter(adapter), adapter);
    for (const method of REQUIRED_METHODS) assert.equal(typeof adapter[method], 'function', method);
    assert.throws(() => assertPrinterAdapter({ type: 'x', initialise() {} }), /missing/);
    assert.throws(() => createPrinterAdapter('epson-c4000', {}), /Unknown printer adapter/);
    assert.equal((await new PrinterAdapter({}).printBadge({})).ok, false);
    const capabilities = await adapter.getCapabilities();
    assert.deepEqual(capabilities.renderFormats, ['png', 'pdf']);
    assert.equal(capabilities.confirmsPrint, true);
    assert.equal((await adapter.discover()).length, 1);
  });
});

describe('mock printer', () => {
  it('writes JOB-<id>.png and .pdf with the shared renderer at the badge size', async () => {
    const adapter = await makeAdapter();
    const result = await adapter.printBadge(await request(adapter, 42));
    assert.equal(result.ok, true);
    assert.deepEqual(result.outputs.files, { png: 'JOB-000042.png', pdf: 'JOB-000042.pdf', json: 'JOB-000042.json' });
    const png = readFileSync(path.join(adapter.outputDir, 'JOB-000042.png'));
    const meta = await sharp(png).metadata();
    assert.equal(meta.width, Math.round(86 / 25.4 * 300));
    assert.equal(meta.height, Math.round(120 / 25.4 * 300));
    assert.equal(readFileSync(path.join(adapter.outputDir, 'JOB-000042.pdf')).subarray(0, 5).toString(), '%PDF-');
    assert.equal(await adapter.getJobOutcome('job-42'), 'printed');
    assert.equal(await adapter.getJobOutcome('job-43'), 'not_printed');
  });

  it('refuses to print in every non-printable state and reports each state', async () => {
    const adapter = await makeAdapter();
    for (const state of PRINTER_STATES) {
      adapter.setState(state);
      assert.equal((await adapter.getStatus()).state, state);
      const result = await adapter.printBadge(await request(adapter, 100 + PRINTER_STATES.indexOf(state)));
      if (state === 'READY' || state === 'LOW_INK') assert.equal(result.ok, true, state);
      else assert.deepEqual([result.ok, result.retryable, result.code], [false, true, `PRINTER_${state}`]);
    }
    assert.throws(() => adapter.setState('JAMMED'), RangeError);
  });

  it('simulates slow, temporary, permanent and random failures', async () => {
    const adapter = await makeAdapter({ random: () => 0.1 });
    adapter.setSimulation({ mode: 'temporary_failure', temporaryFailures: 2 });
    assert.equal((await adapter.printBadge(await request(adapter, 1))).code, 'MOCK_TEMPORARY_FAILURE');
    assert.equal((await adapter.printBadge(await request(adapter, 1))).code, 'MOCK_TEMPORARY_FAILURE');
    assert.equal((await adapter.printBadge(await request(adapter, 1))).ok, true, 'recovers after the configured failures');
    assert.equal(adapter.getControlState().simulation.mode, 'normal');

    adapter.setSimulation({ mode: 'permanent_failure' });
    const permanent = await adapter.printBadge(await request(adapter, 2));
    assert.deepEqual([permanent.ok, permanent.retryable, permanent.code], [false, false, 'MOCK_PERMANENT_FAILURE']);

    adapter.setSimulation({ mode: 'normal', randomFailurePercent: 50 });
    assert.equal((await adapter.printBadge(await request(adapter, 3))).code, 'MOCK_RANDOM_FAILURE');
    adapter.setSimulation({ randomFailurePercent: 0 });

    adapter.setSimulation({ mode: 'slow', slowMs: 150 });
    const started = Date.now();
    const pending = adapter.printBadge(await request(adapter, 4));
    assert.equal((await adapter.getStatus()).state, 'BUSY');
    assert.equal((await pending).ok, true);
    assert.ok(Date.now() - started >= 140);
    assert.throws(() => adapter.setSimulation({ mode: 'explode' }), RangeError);
  });

  it('disconnects mid-print and reconnects automatically', async () => {
    const adapter = await makeAdapter();
    adapter.setSimulation({ mode: 'slow', slowMs: 2000 });
    const pending = adapter.printBadge(await request(adapter, 7));
    adapter.disconnect(100);
    const result = await pending;
    assert.deepEqual([result.ok, result.retryable], [false, true]);
    assert.equal(existsSync(path.join(adapter.outputDir, 'JOB-000007.png')), false, 'no badge from an interrupted print');
    assert.equal((await adapter.getStatus()).state, 'OFFLINE');
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal((await adapter.getStatus()).state, 'READY');
  });

  it('keeps its state across restarts', async () => {
    const adapter = await makeAdapter();
    adapter.setState('OUT_OF_MEDIA');
    const again = new MockPrinterAdapter({ log: createMemoryLogger(), stateDir: adapter.stateDir, outputDir: adapter.outputDir });
    await again.initialise();
    assert.equal((await again.getStatus()).state, 'OUT_OF_MEDIA');
  });
});
