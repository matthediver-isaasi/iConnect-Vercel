#!/usr/bin/env node
// Phase 1 acceptance harness – brief section 45, tests 1–10.
//
//   node acceptance/run.mjs --target simulated     (default; no credentials)
//   node acceptance/run.mjs --target dev           (real iConnect dev environment, see RUNBOOK.md)
//   node acceptance/run.mjs --only 2,6             (run selected tests)
//
// The real hub runs as a child process with the mock printer. Steps that need
// real hardware (power-cycling the Pi, phones scanning QR codes) are printed
// as manual steps and are listed in acceptance/RUNBOOK.md.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { renderBadge } from '../vendor/badgeRenderer/index.js';
import { HubProcess, waitFor } from './hubProcess.mjs';
import { DevTarget, SimulatedTarget } from './targets.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const targetName = option('--target') || 'simulated';
const only = option('--only') ? new Set(option('--only').split(',').map(Number)) : null;
const PRINT_TIMEOUT = targetName === 'dev' ? 120000 : 60000;

class Skip extends Error {}
const assert = (condition, message) => { if (!condition) throw new Error(message); };

const MANUAL = {
  1: 'On a phone: open the event check-in, scan an attendee QR code, confirm the badge appears as JOB-<n>.png and the check-in screen shows Printed.',
  3: 'Create pending jobs with the mock printer OFFLINE, run `sudo reboot`, set the printer READY on the diagnostics page after boot; all jobs print once.',
  4: 'Unplug the Ethernet cable / disable Wi-Fi, check in 3 attendees, reconnect; all 3 print automatically.',
  8: 'Power-cycle the Pi (pull the USB-C power). Without touching it, iConnect → Print Stations must show Hub Online and Printer Ready.',
  9: 'Use two or more phones/tablets on the same Print Station and check in attendees simultaneously; every badge prints once.',
};

async function main() {
  const runDir = path.join(ROOT, '.acceptance-data', `${targetName}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  mkdirSync(runDir, { recursive: true });
  const target = targetName === 'dev' ? new DevTarget() : targetName === 'simulated' ? new SimulatedTarget() : null;
  if (!target) throw new Error('--target must be simulated or dev');
  const serverUrl = await target.start();
  const hub = await new HubProcess({ dir: path.join(runDir, 'hub'), serverUrl }).prepare();
  await hub.start();
  const ctx = { target, hub, printed: [] };
  const results = [];

  const printedCount = jobId => hub.prints().filter(p => p.jobId === jobId).length;
  const waitPrinted = (jobs, message = 'jobs to be Printed in iConnect') =>
    waitFor(async () => (await Promise.all(jobs.map(j => target.jobStatus(j.id)))).every(s => s === 'PRINTED'),
      { timeout: PRINT_TIMEOUT, interval: 250, message });
  const waitReceived = jobs => waitFor(() => jobs.every(j => hub.localJob(j.id)), { timeout: PRINT_TIMEOUT, message: 'hub to receive the jobs' });

  const tests = [
    [0, 'Setup – pairing and station assignment', async () => {
      const status = await hub.status();
      assert(/^ICPH-[0-9A-F]{8}$/.test(status.hubId), `unexpected hub id ${status.hubId}`);
      await target.pair(hub);
      await waitFor(async () => (await hub.status()).station, { timeout: 30000, message: 'station assignment in heartbeat' });
      return `Hub ${status.hubId} paired to ${(await hub.status()).station.name}`;
    }],
    [1, 'Normal check-in → Printed', async () => {
      const job = await target.createJob({ values: { full_name: 'Ada Lovelace', organisation: 'Analytical Engines Ltd' } });
      await waitPrinted([job]);
      assert(printedCount(job.id) === 1, 'expected exactly one virtual badge');
      const files = hub.prints().find(p => p.jobId === job.id).files;
      assert(files.png && files.pdf, 'PNG and PDF written');
      ctx.printed.push(job);
      return `Job #${job.jobNumber} printed as ${files.png} + ${files.pdf}`;
    }],
    [2, '20 concurrent jobs: unique, ordered, once each, none lost', async () => {
      const jobs = await Promise.all(Array.from({ length: 20 }, (_, i) => target.createJob({ values: { full_name: `Concurrent Delegate ${i + 1}` } })));
      assert(new Set(jobs.map(j => j.id)).size === 20, 'job ids are unique');
      await waitPrinted(jobs);
      for (const job of jobs) assert(printedCount(job.id) === 1, `job #${job.jobNumber} printed ${printedCount(job.id)} times`);
      const order = hub.prints().filter(p => jobs.some(j => j.id === p.jobId)).map(p => p.jobNumber);
      assert(order.every((n, i) => i === 0 || n > order[i - 1]), `printed out of order: ${order.join(',')}`);
      ctx.printed.push(...jobs);
      return '20/20 printed once, in job-number order';
    }],
    [3, 'Hub restart (graceful and crash) keeps pending jobs', async () => {
      await hub.setPrinter('OFFLINE');
      const jobs = [];
      for (let i = 0; i < 3; i += 1) jobs.push(await target.createJob({ values: { full_name: `Restart Guest ${i + 1}` } }));
      await waitReceived(jobs);
      await hub.restart({ crash: false });
      assert(jobs.every(j => hub.localJob(j.id)?.status === 'QUEUED'), 'jobs survived a graceful restart');
      await hub.restart({ crash: true });
      assert(jobs.every(j => hub.localJob(j.id)?.status === 'QUEUED'), 'jobs survived a crash (SIGKILL)');
      await hub.setPrinter('READY');
      await waitPrinted(jobs);
      for (const job of jobs) assert(printedCount(job.id) === 1, `job #${job.jobNumber} printed ${printedCount(job.id)} times`);
      ctx.printed.push(...jobs);
      return '3 pending jobs survived SIGTERM + SIGKILL restarts and printed once; reboot is manual';
    }],
    [4, 'Network loss: jobs created while offline print after reconnect', async () => {
      await target.setNetwork(false);
      await waitFor(async () => (await hub.status()).connection.state === 'offline', { timeout: 60000, message: 'hub to notice the network loss' });
      const jobs = [];
      for (let i = 0; i < 3; i += 1) jobs.push(await target.createJob({ values: { full_name: `Offline Guest ${i + 1}` } }));
      await new Promise(resolve => setTimeout(resolve, 3000));
      assert(jobs.every(j => !hub.localJob(j.id)), 'hub cannot receive jobs while offline');
      await target.setNetwork(true);
      await waitPrinted(jobs);
      for (const job of jobs) assert(printedCount(job.id) === 1, `job #${job.jobNumber} printed ${printedCount(job.id)} times`);
      ctx.printed.push(...jobs);
      return '3 jobs created during the outage printed once after reconnect';
    }],
    [5, 'Printer OFFLINE → jobs stay queued → READY resumes', async () => {
      await hub.setPrinter('OFFLINE');
      const jobs = [await target.createJob(), await target.createJob()];
      await waitReceived(jobs);
      await waitFor(async () => (await Promise.all(jobs.map(j => target.jobStatus(j.id)))).every(s => s === 'RECEIVED_BY_HUB'), { timeout: 30000, message: 'iConnect to show Received' });
      await new Promise(resolve => setTimeout(resolve, 2000));
      assert(jobs.every(j => hub.localJob(j.id).status === 'QUEUED' && hub.localJob(j.id).local_attempts === 0), 'jobs wait without using attempts');
      const view = await waitFor(async () => { const v = await target.hubView((await hub.status()).hubId); return v.printerStatus === 'OFFLINE' ? v : null; },
        { timeout: 30000, message: 'iConnect to show the printer OFFLINE' });
      await hub.setPrinter('READY');
      await waitPrinted(jobs);
      ctx.printed.push(...jobs);
      return `Queued safely while iConnect showed printer ${view.printerStatus}; resumed on READY`;
    }],
    [6, 'Duplicate delivery produces one badge', async () => {
      const job = ctx.printed[0] || await target.createJob();
      if (!ctx.printed.length) await waitPrinted([job]);
      await target.duplicateDelivery(job, hub);
      await new Promise(resolve => setTimeout(resolve, 2000));
      assert(printedCount(job.id) === 1, `job printed ${printedCount(job.id)} times`);
      assert(hub.events('job.duplicate').some(e => e.jobId === job.id), 'duplicate was recognised and logged');
      return `Job #${job.jobNumber} re-delivered repeatedly; still exactly one badge`;
    }],
    [7, 'Explicit reprint produces a second linked badge', async () => {
      if (!target.supportsReprint) throw new Skip('set ICPH_DEV_REPRINT_JOB_ID to a printed attendee badge job on the station');
      const source = target.name === 'dev' ? { id: target.reprintSourceJobId } : ctx.printed[0];
      const reprint = await target.reprint(source.id);
      assert(reprint.id !== source.id, 'a reprint is a new job');
      await waitPrinted([reprint]);
      assert(printedCount(reprint.id) === 1, 'reprint printed once');
      if (target.name === 'simulated') assert(printedCount(source.id) === 1, 'original not reprinted under its own id');
      assert(reprint.originalJobId === source.id, 'reprint is linked to the original job');
      ctx.printed.push(reprint);
      return `Reprint job #${reprint.jobNumber} printed and linked to ${source.id}`;
    }],
    [8, 'Headless startup returns to Hub Online / Printer Ready', async () => {
      await hub.stop();
      const started = Date.now();
      await hub.start();
      const hubId = (await hub.status()).hubId;
      await waitFor(async () => { const v = await target.hubView(hubId, { since: started }); return v.online && v.printerStatus === 'READY'; },
        { timeout: 60000, interval: 500, message: 'iConnect to show Hub Online + Printer Ready' });
      return `Online with printer READY ${Math.round((Date.now() - started) / 1000)} s after a cold service start, no interaction`;
    }],
    [9, 'Multiple devices on one station', async () => {
      const devices = ['iPhone-A', 'Android-B', 'iPad-C', 'Android-D'];
      const jobs = (await Promise.all(devices.map(async device => {
        const own = [];
        for (let i = 0; i < 4; i += 1) own.push(await target.createJob({ device, values: { full_name: `${device} Guest ${i + 1}` } }));
        return own;
      }))).flat();
      await waitPrinted(jobs);
      for (const job of jobs) assert(printedCount(job.id) === 1, `job #${job.jobNumber} printed ${printedCount(job.id)} times`);
      ctx.printed.push(...jobs);
      return `${jobs.length} interleaved jobs from ${devices.length} devices printed once each`;
    }],
    [10, 'Badge accuracy against template and attendee data', async () => {
      let checked = 0;
      for (const job of ctx.printed) {
        const local = hub.localJob(job.id);
        const confirmation = hub.prints().find(p => p.jobId === job.id);
        if (!local?.render_payload || !confirmation) continue;
        const payload = JSON.parse(local.render_payload);
        const meta = JSON.parse(readFileSync(path.join(hub.paths.prints, confirmation.files.json), 'utf8'));
        assert(meta.template.templateId === (payload.template.id ?? null) && meta.template.templateVersion === (payload.template.version ?? null),
          `job #${job.jobNumber} template mismatch`);
        const expected = await renderBadge(payload, { format: 'png', target: 'print' });
        const actualPng = readFileSync(path.join(hub.paths.prints, confirmation.files.png));
        const [a, b] = await Promise.all([sharp(expected.body).raw().toBuffer({ resolveWithObject: true }), sharp(actualPng).raw().toBuffer({ resolveWithObject: true })]);
        assert(a.info.width === b.info.width && a.info.height === b.info.height, `job #${job.jobNumber} size differs`);
        assert(Buffer.compare(a.data, b.data) === 0, `job #${job.jobNumber} pixels differ from the template render`);
        const pdf = readFileSync(path.join(hub.paths.prints, confirmation.files.pdf));
        assert(pdf.subarray(0, 5).toString() === '%PDF-', `job #${job.jobNumber} PDF invalid`);
        checked += 1;
      }
      assert(checked > 0, 'no printed jobs to check');
      return `${checked} badges pixel-identical to an independent render of their template + attendee data (${expectedSize()})`;
    }],
  ];

  function expectedSize() {
    const any = hub.prints()[0];
    if (!any) return '';
    const meta = JSON.parse(readFileSync(path.join(hub.paths.prints, any.files.json), 'utf8'));
    return `${meta.sizeMm?.join(' × ')} mm @ ${meta.png?.dpi} dpi`;
  }

  for (const [number, title, fn] of tests) {
    if (only && number !== 0 && !only.has(number)) continue;
    const started = Date.now();
    process.stdout.write(`\n▶ Test ${number || 'setup'}: ${title}\n`);
    try {
      const detail = await fn();
      results.push({ number, title, outcome: 'pass', detail, ms: Date.now() - started });
      process.stdout.write(`  ✔ ${detail}\n`);
    } catch (error) {
      const skipped = error instanceof Skip;
      results.push({ number, title, outcome: skipped ? 'skipped' : 'fail', detail: error.message, ms: Date.now() - started });
      process.stdout.write(`  ${skipped ? '○ skipped' : '✖'}: ${error.message}\n`);
      if (number === 0) break;
      await hub.setPrinter('READY').catch(() => {});
      await target.setNetwork(true).catch(() => {});
    }
    if (MANUAL[number]) process.stdout.write(`  ☐ manual (hardware): ${MANUAL[number]}\n`);
  }

  await hub.stop();
  await target.stop();
  const report = { target: targetName, finishedAt: new Date().toISOString(), results, manual: MANUAL };
  writeFileSync(path.join(runDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  const failed = results.filter(r => r.outcome === 'fail');
  process.stdout.write(`\n${results.filter(r => r.outcome === 'pass').length} passed, ${failed.length} failed, ${results.filter(r => r.outcome === 'skipped').length} skipped. Report: ${path.relative(process.cwd(), runDir)}/report.json\n`);
  if (!failed.length && !args.includes('--keep')) {
    // Keep only the report from successful runs (virtual prints are large).
    rmSync(path.join(runDir, 'hub'), { recursive: true, force: true });
  }
  process.exitCode = failed.length ? 1 : 0;
}

main().catch(error => {
  process.stderr.write(`Acceptance harness error: ${error.stack || error.message}\n`);
  process.exitCode = 1;
});
