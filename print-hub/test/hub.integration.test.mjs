// End-to-end behaviour of a real PrintHub against the fake iConnect server.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { FakeIconnect } from './support/fakeIconnect.mjs';
import { hubConfig, removeDir, startHub, startPairedHub, tempDir, waitFor } from './support/harness.mjs';

let cleanups = [];
afterEach(async () => {
  for (const fn of cleanups.reverse()) await fn();
  cleanups = [];
});

async function setup({ realtime = true, overrides } = {}) {
  const fake = await new FakeIconnect({ realtime }).start();
  const dir = tempDir();
  const config = hubConfig(dir, fake.url, overrides);
  cleanups.push(() => fake.stop(), () => removeDir(dir));
  return { fake, dir, config };
}

function track(hub) {
  cleanups.push(() => hub.stop('test'));
  return hub;
}

const printLog = hub => {
  const file = path.join(hub.paths.virtualPrintsDir, 'prints.log');
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
};

describe('pairing and connection', () => {
  it('pairs, stores the credential privately, never logs secrets and reports heartbeats', async () => {
    const { fake, config } = await setup();
    const { hub, log } = await startPairedHub(fake, config);
    track(hub);
    const credentialFile = hub.paths.credentialFile;
    assert.equal(statSync(credentialFile).mode & 0o777, 0o600);
    const { credential } = JSON.parse(readFileSync(credentialFile, 'utf8'));
    const secret = credential.split('_').at(-1);
    const allLogs = JSON.stringify(log.entries);
    assert.ok(!allLogs.includes(secret), 'credential secret never appears in logs');
    assert.ok(log.entries.some(e => e.event === 'pairing.code_issued' && /\w{4}-\w{4}/.test(e.pairingCode)), 'pairing code is logged for display');
    assert.ok(log.entries.some(e => e.event === 'pairing.completed'));

    await waitFor(() => fake.realtimeClients === 1, { message: 'realtime subscription' });
    await waitFor(() => fake.heartbeats.some(h => h.connection_state === 'realtime'), { message: 'realtime heartbeat' });
    const beat = fake.heartbeats.at(-1);
    for (const key of ['softwareVersion', 'printerName', 'printerType', 'printerStatus', 'uptime_seconds', 'connection_state',
      'local_queue_depth', 'storage_free_bytes']) assert.ok(key in beat, `heartbeat has ${key}`);
    assert.equal(beat.printerStatus, 'READY');
    assert.equal(beat.printerType, 'mock');
    assert.equal(hub.status().station.name, 'Registration Desk 1');
  });

  it('keeps its identity and pairing across restarts', async () => {
    const { fake, config } = await setup();
    const first = await startPairedHub(fake, config);
    const hubId = first.hub.identity.hubId;
    await first.hub.stop('restart');
    const { hub } = await startHub(config);
    track(hub);
    assert.equal(hub.identity.hubId, hubId);
    await waitFor(() => hub.connection.snapshot().connection === 'realtime', { message: 'reconnected without pairing' });
    assert.equal(fake.pairings.size, 1, 'no new pairing request');
  });

  it('falls back to periodic reconciliation when realtime is unavailable', async () => {
    const { fake, config } = await setup({ realtime: false });
    const { hub } = await startPairedHub(fake, config);
    track(hub);
    const job = fake.createJob({ values: { full_name: 'Polling Person' } });
    await waitFor(() => fake.job(job.id).status === 'PRINTED', { message: 'printed via polling' });
    assert.equal(hub.connection.snapshot().realtime, 'unavailable');
  });

  it('reconnects realtime with backoff and refreshes the realtime token', async () => {
    const fake = await new FakeIconnect({ tokenRefreshAfterSeconds: 1 }).start();
    const dir = tempDir();
    cleanups.push(() => fake.stop(), () => removeDir(dir));
    const { hub, log } = await startPairedHub(fake, hubConfig(dir, fake.url));
    track(hub);
    await waitFor(() => fake.realtimeClients === 1, { message: 'subscribed' });
    await waitFor(() => log.entries.some(e => e.event === 'auth.realtime_token_refreshed'), { timeout: 10000, message: 'token refresh' });
    const refreshed = [...fake.clients][0].accessToken;
    assert.notEqual(refreshed, 'token-1');
    fake.dropRealtime();
    await waitFor(() => log.entries.some(e => e.event === 'connection.realtime_disconnected'), { message: 'disconnect noticed' });
    await waitFor(() => fake.realtimeClients === 1 && hub.connection.realtime === 'connected', { message: 'resubscribed' });
  });

  it('re-pairs after the credential is revoked and never prints old jobs', async () => {
    const { fake, config } = await setup();
    const { hub } = await startPairedHub(fake, config);
    track(hub);
    hub.adapter.setState('OFFLINE');
    const job = fake.createJob();
    await waitFor(() => hub.store.getJob(job.id), { message: 'job queued' });
    fake.revoke();
    await waitFor(() => fake.pendingPairingCode(), { message: 'new pairing code' });
    assert.equal(hub.store.getJob(job.id).status, 'CANCELLED');
    assert.equal(existsSync(hub.paths.credentialFile), false);
    hub.adapter.setState('READY');
    fake.approvePairing();
    await waitFor(() => hub.connection.snapshot().paired, { message: 're-paired' });
    assert.equal(printLog(hub).length, 0);
  });
});

describe('job delivery and printing', () => {
  it('prints a job, reports statuses in order and writes PNG/PDF', async () => {
    const { fake, config } = await setup();
    const { hub } = await startPairedHub(fake, config);
    track(hub);
    await waitFor(() => fake.realtimeClients === 1, { message: 'subscribed' });
    const job = fake.createJob({ values: { full_name: 'Ada Lovelace', organisation: 'Analytical Engines' } });
    await waitFor(() => fake.job(job.id).status === 'PRINTED', { message: 'printed' });
    assert.deepEqual(fake.job(job.id).history, ['QUEUED', 'DISPATCHED', 'RECEIVED_BY_HUB', 'PRINTING', 'PRINTED']);
    const files = readdirSync(hub.paths.virtualPrintsDir);
    assert.ok(files.includes(`JOB-${String(job.job_number).padStart(6, '0')}.png`));
    assert.ok(files.includes(`JOB-${String(job.job_number).padStart(6, '0')}.pdf`));
    await waitFor(() => fake.heartbeats.at(-1)?.last_successful_job_id === job.id, { message: 'heartbeat reports last success' });
  });

  it('never prints a duplicate delivery twice', async () => {
    const { fake, config } = await setup();
    const { hub, log } = await startPairedHub(fake, config);
    track(hub);
    const job = fake.createJob();
    await waitFor(() => fake.job(job.id).status === 'PRINTED', { message: 'printed' });
    fake.signal(job.id);
    fake.signal(job.id);
    const outcome = await hub.redeliver(job.id);
    assert.equal(outcome.outcome, 'duplicate');
    await hub.connection.reconcile('test');
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(printLog(hub).filter(p => p.jobId === job.id).length, 1);
    assert.ok(log.entries.some(e => e.event === 'job.duplicate'));
  });

  it('prints many jobs sequentially in order', async () => {
    const { fake, config } = await setup();
    const { hub } = await startPairedHub(fake, config);
    track(hub);
    const jobs = Array.from({ length: 20 }, (_, i) => fake.createJob({ values: { full_name: `Delegate ${i + 1}` } }));
    await waitFor(() => jobs.every(j => fake.job(j.id).status === 'PRINTED'), { timeout: 60000, message: '20 printed' });
    assert.deepEqual(printLog(hub).map(p => p.jobNumber), jobs.map(j => j.job_number));
  });

  it('keeps jobs queued while the printer is offline without using attempts, then prints', async () => {
    const { fake, config } = await setup();
    const { hub } = await startPairedHub(fake, config);
    track(hub);
    hub.adapter.setState('OUT_OF_MEDIA');
    const a = fake.createJob();
    const b = fake.createJob();
    await waitFor(() => fake.job(b.id).status === 'RECEIVED_BY_HUB', { message: 'received' });
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(hub.store.getJob(a.id).status, 'QUEUED');
    assert.equal(hub.store.getJob(a.id).local_attempts, 0);
    assert.equal(hub.status().queue.waitingFor.state, 'OUT_OF_MEDIA');
    await waitFor(() => fake.heartbeats.at(-1)?.printerStatus === 'OUT_OF_MEDIA', { message: 'heartbeat printer status' });
    hub.adapter.setState('READY');
    await waitFor(() => fake.job(b.id).status === 'PRINTED', { message: 'printed after recovery' });
    assert.deepEqual(printLog(hub).map(p => p.jobId), [a.id, b.id]);
  });

  it('retries temporary failures and reports permanent failures with code and message', async () => {
    const { fake, config } = await setup();
    const { hub } = await startPairedHub(fake, config);
    track(hub);
    hub.adapter.setSimulation({ mode: 'temporary_failure', temporaryFailures: 2 });
    const retried = fake.createJob();
    await waitFor(() => fake.job(retried.id).status === 'PRINTED', { message: 'printed after retries' });
    assert.ok(fake.job(retried.id).history.includes('RETRY_WAITING'));
    assert.equal(fake.job(retried.id).attempt_count, 3);

    hub.adapter.setSimulation({ mode: 'permanent_failure' });
    const failed = fake.createJob();
    await waitFor(() => fake.job(failed.id).status === 'FAILED', { message: 'failed' });
    assert.deepEqual(fake.job(failed.id).error, { code: 'MOCK_PERMANENT_FAILURE', message: 'Simulated permanent printer failure' });
    await waitFor(() => fake.heartbeats.at(-1)?.last_failure?.code === 'MOCK_PERMANENT_FAILURE', { message: 'heartbeat failure' });

    // Exhausted temporary failures become FAILED too.
    hub.adapter.setSimulation({ mode: 'temporary_failure', temporaryFailures: 50 });
    const exhausted = fake.createJob();
    await waitFor(() => fake.job(exhausted.id).status === 'FAILED', { message: 'gave up' });
    assert.match(fake.job(exhausted.id).error.message, /gave up after 4 attempts/);
  });

  it('prints reprints as new jobs and skips jobs cancelled in iConnect', async () => {
    const { fake, config } = await setup();
    const { hub } = await startPairedHub(fake, config);
    track(hub);
    const original = fake.createJob();
    await waitFor(() => fake.job(original.id).status === 'PRINTED', { message: 'printed' });
    const reprint = fake.reprint(original.id);
    await waitFor(() => fake.job(reprint.id).status === 'PRINTED', { message: 'reprinted' });
    assert.equal(printLog(hub).length, 2);

    hub.adapter.setState('OFFLINE');
    const cancelled = fake.createJob();
    await waitFor(() => hub.store.getJob(cancelled.id)?.status === 'QUEUED', { message: 'queued' });
    fake.cancelJob(cancelled.id);
    await waitFor(() => hub.store.getJob(cancelled.id).status === 'CANCELLED', { message: 'cancelled locally' });
    hub.adapter.setState('READY');
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(printLog(hub).some(p => p.jobId === cancelled.id), false);
  });

  it('survives network loss: keeps printing and delivers status reports afterwards', async () => {
    const { fake, config } = await setup();
    const { hub } = await startPairedHub(fake, config);
    track(hub);
    hub.adapter.setState('OFFLINE');
    const job = fake.createJob();
    await waitFor(() => fake.job(job.id).status === 'RECEIVED_BY_HUB', { message: 'received' });
    fake.setOffline(true);
    hub.adapter.setState('READY');
    await waitFor(() => hub.store.getJob(job.id).status === 'PRINTED', { message: 'printed while offline' });
    await waitFor(() => hub.status().connection.state === 'offline', { message: 'offline noticed' });
    assert.equal(fake.job(job.id).status, 'RECEIVED_BY_HUB');
    fake.setOffline(false);
    await waitFor(() => fake.job(job.id).status === 'PRINTED', { timeout: 15000, message: 'reported after recovery' });
    const later = fake.createJob();
    await waitFor(() => fake.job(later.id).status === 'PRINTED', { timeout: 15000, message: 'new job after recovery' });
  });

  it('resumes the queue after a restart without reprinting', async () => {
    const { fake, config } = await setup();
    const first = await startPairedHub(fake, config);
    const done = fake.createJob();
    await waitFor(() => fake.job(done.id).status === 'PRINTED', { message: 'first printed' });
    first.hub.adapter.setState('OFFLINE');
    const pending = fake.createJob();
    await waitFor(() => first.hub.store.getJob(pending.id), { message: 'queued' });
    await first.hub.stop('restart');
    fake.setOffline(true); // restart while the network is also down

    const { hub } = await startHub(config);
    track(hub);
    assert.equal(hub.store.getJob(pending.id).status, 'QUEUED');
    hub.adapter.setState('READY');
    await waitFor(() => hub.store.getJob(pending.id).status === 'PRINTED', { message: 'printed from local queue offline' });
    fake.setOffline(false);
    await waitFor(() => fake.job(pending.id).status === 'PRINTED', { timeout: 15000, message: 'reported' });
    assert.deepEqual(printLog(hub).map(p => p.jobId), [done.id, pending.id]);
  });

  it('recovers a print interrupted by a crash without duplicating it', async () => {
    const { fake, config } = await setup();
    const first = await startPairedHub(fake, config);
    first.hub.adapter.setState('OFFLINE');
    const printedJob = fake.createJob();
    const unprintedJob = fake.createJob();
    await waitFor(() => first.hub.store.getJob(unprintedJob.id), { message: 'queued' });
    await first.hub.stop('simulated crash');
    // Simulate a crash in the middle of two prints: one completed at the printer, one not.
    const { QueueStore } = await import('../src/queue/store.js');
    const store = new QueueStore(first.hub.paths.database);
    store.markPrinting(printedJob.id, 1);
    store.close();
    const { MockPrinterAdapter } = await import('../src/printers/MockPrinterAdapter.js');
    const mock = new MockPrinterAdapter({ stateDir: first.hub.paths.adapterStateDir, outputDir: first.hub.paths.virtualPrintsDir });
    await mock.initialise();
    mock.setState('READY');
    const { renderForPrinter } = await import('../src/render.js');
    const { sampleRenderPayload } = await import('./support/fakeIconnect.mjs');
    mock.writeOutputs({ jobId: printedJob.id, jobNumber: printedJob.job_number, jobType: 'badge', copies: 1, attempt: 1,
      renders: await renderForPrinter(sampleRenderPayload(), await mock.getCapabilities()) });

    const { hub } = await startHub(config);
    track(hub);
    await waitFor(() => fake.job(unprintedJob.id).status === 'PRINTED' && fake.job(printedJob.id).status === 'PRINTED', { message: 'both done' });
    assert.equal(printLog(hub).filter(p => p.jobId === printedJob.id).length, 1, 'completed print is not repeated');
  });
});
