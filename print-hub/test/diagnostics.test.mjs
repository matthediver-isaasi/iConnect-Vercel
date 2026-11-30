import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { hostAllowed, isPrivateAddress } from '../src/diagnostics/server.js';
import { FakeIconnect } from './support/fakeIconnect.mjs';
import { hubConfig, removeDir, startPairedHub, tempDir, waitFor } from './support/harness.mjs';

describe('diagnostics access rules', () => {
  it('serves only loopback and private networks', () => {
    for (const ip of ['127.0.0.1', '::1', '::ffff:192.168.1.20', '10.1.2.3', '172.20.0.1', '169.254.3.3', 'fd00::1', 'fe80::1']) {
      assert.equal(isPrivateAddress(ip), true, ip);
    }
    for (const ip of ['8.8.8.8', '172.32.0.1', '2001:4860::8888', '::ffff:1.1.1.1', '']) assert.equal(isPrivateAddress(ip), false, ip);
  });

  it('rejects foreign Host headers (DNS rebinding)', () => {
    assert.equal(hostAllowed('localhost:8787'), true);
    assert.equal(hostAllowed('127.0.0.1:8787'), true);
    assert.equal(hostAllowed('evil.example.com:8787'), false);
  });
});

describe('diagnostics page', () => {
  let fake; let dir; let hub; let base;
  before(async () => {
    fake = await new FakeIconnect().start();
    dir = tempDir();
    const config = hubConfig(dir, fake.url, { diagnostics: { enabled: true, bind: 'localhost', port: 0, allowMockControls: true, allowDevActions: false } });
    ({ hub } = await startPairedHub(fake, config));
    base = `http://127.0.0.1:${hub.diagnostics.port}`;
  });
  after(async () => {
    await hub.stop('test');
    await fake.stop();
    removeDir(dir);
  });

  const post = (path, body, headers = { 'x-icph-diagnostics': '1' }) => fetch(`${base}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

  it('shows hub, connection, station, printer and queue', async () => {
    const page = await (await fetch(`${base}/`)).text();
    assert.match(page, /iConnect Print Hub/);
    const status = await (await fetch(`${base}/api/status`)).json();
    assert.equal(status.hubId, hub.identity.hubId);
    assert.equal(status.version, '0.1.0');
    assert.equal(status.station.name, 'Registration Desk 1');
    assert.equal(status.printer.state, 'READY');
    assert.equal(typeof status.uptimeSeconds, 'number');
    assert.equal(status.queue.depth, 0);
    assert.equal(status.controls.mock, true);
    assert.ok(!JSON.stringify(status).includes('icph_'), 'no credential in diagnostics');
  });

  it('changes mock printer state only with the diagnostics header and JSON', async () => {
    assert.equal((await post('/api/mock/state', { state: 'OFFLINE' }, {})).status, 403);
    const form = await fetch(`${base}/api/mock/state`, { method: 'POST', headers: { 'x-icph-diagnostics': '1', 'content-type': 'application/x-www-form-urlencoded' }, body: 'state=OFFLINE' });
    assert.equal(form.status, 415);
    assert.equal((await post('/api/mock/state', { state: 'BOGUS' })).status, 400);
    const ok = await post('/api/mock/state', { state: 'LOW_INK' });
    assert.equal(ok.status, 200);
    await waitFor(async () => (await (await fetch(`${base}/api/status`)).json()).printer.state === 'LOW_INK', { message: 'status updated' });
    assert.equal((await post('/api/mock/simulation', { mode: 'slow', slowMs: 10 })).status, 200);
    assert.equal((await post('/api/mock/simulation', { mode: 'normal' })).status, 200);
    assert.equal((await post('/api/mock/state', { state: 'READY' })).status, 200);
  });

  it('runs a local test print and serves virtual prints', async () => {
    const result = await (await post('/api/test-print', {})).json();
    assert.equal(result.ok, true);
    assert.match(result.files.png, /^TEST-.+\.png$/);
    const job = fake.createJob({ values: { full_name: 'Grace Hopper' } });
    await waitFor(() => fake.job(job.id).status === 'PRINTED', { message: 'printed' });
    const prints = (await (await fetch(`${base}/api/prints`)).json()).prints.map(p => p.name);
    const png = `JOB-${String(job.job_number).padStart(6, '0')}.png`;
    assert.ok(prints.includes(png));
    const image = await fetch(`${base}/prints/${png}`);
    assert.equal(image.headers.get('content-type'), 'image/png');
    assert.equal((await fetch(`${base}/prints/..%2Fsecure%2Fcredential.json`)).status, 404);
    assert.equal((await fetch(`${base}/prints/prints.log`)).status, 404);
    const jobs = (await (await fetch(`${base}/api/jobs`)).json()).jobs;
    assert.equal(jobs[0].display_name, 'Grace Hopper');
  });

  it('keeps developer actions disabled unless configured', async () => {
    assert.equal((await post('/api/dev/redeliver', { jobId: '00000000-0000-4000-8000-000000000000' })).status, 403);
  });
});
