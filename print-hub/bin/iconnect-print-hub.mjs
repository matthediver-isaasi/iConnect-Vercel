#!/usr/bin/env node
// iConnect Print Hub command line.
//
//   iconnect-print-hub start     run the service (systemd ExecStart)
//   iconnect-print-hub init      create state directories, identity and queue database
//   iconnect-print-hub status    print the last status written by the running service
//   iconnect-print-hub version   print the software version
//   iconnect-print-hub check-config
import { existsSync, readFileSync } from 'node:fs';
import { hubPaths, loadConfig } from '../src/config.js';
import { PrintHub, initialiseState } from '../src/hub.js';
import { createLogger } from '../src/logger.js';
import { SOFTWARE_VERSION } from '../src/version.js';

const command = process.argv[2] || 'start';

function fail(message, code = 1) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

async function main() {
  if (command === 'version' || command === '--version') {
    process.stdout.write(`${SOFTWARE_VERSION}\n`);
    return;
  }
  let config;
  try { config = loadConfig(); } catch (error) { fail(`Configuration error: ${error.message}`, 78); }

  if (command === 'check-config') {
    process.stdout.write(`${JSON.stringify({ ok: true, configPath: config.configPath, serverUrl: config.serverUrl, dataDir: config.dataDir }, null, 2)}\n`);
    return;
  }
  if (command === 'init') {
    const log = createLogger({ stdout: false, level: 'warn' });
    const result = initialiseState(config, { log });
    process.stdout.write(`${JSON.stringify({ hubId: result.identity.hubId, created: result.identity.created, database: result.paths.database, queueDepth: result.queueDepth }, null, 2)}\n`);
    return;
  }
  if (command === 'status') {
    const file = hubPaths(config).statusFile;
    if (!existsSync(file)) fail('No status yet: the service has not started.', 3);
    const status = JSON.parse(readFileSync(file, 'utf8'));
    if (process.argv.includes('--json')) { process.stdout.write(`${JSON.stringify(status, null, 2)}\n`); return; }
    const lines = [
      `Hub ID:      ${status.hubId}`,
      `Version:     ${status.version}`,
      `Running:     ${status.running !== false ? 'yes' : 'no'} (status written ${status.writtenAt})`,
      `Paired:      ${status.paired ? `yes${status.hubName ? ` (${status.hubName})` : ''}` : 'no'}`,
      status.pairing ? `Pairing code: ${status.pairing.code}  (expires ${status.pairing.expiresAt})` : null,
      `Connection:  ${status.connection?.state}`,
      `Station:     ${status.station?.name || 'not assigned'}`,
      `Printer:     ${status.printer?.name} – ${status.printer?.state}`,
      `Queue depth: ${status.queue?.depth}`,
    ].filter(Boolean);
    process.stdout.write(`${lines.join('\n')}\n`);
    return;
  }
  if (command !== 'start') fail(`Unknown command ${command}. Use start, init, status, version or check-config.`, 64);

  const hub = new PrintHub(config);
  let stopping = false;
  const shutdown = signal => {
    if (stopping) return;
    stopping = true;
    // systemd TimeoutStopSec is the hard limit; finish the current print/report first.
    hub.stop(signal).then(() => process.exit(0), () => process.exit(1));
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('unhandledRejection', error => hub.log.error('hub.unhandled_rejection', { message: error?.message || String(error) }));
  try {
    await hub.start();
  } catch (error) {
    hub.log.error('hub.start_failed', { message: error.message });
    await hub.stop('start_failed').catch(() => {});
    process.exit(1);
  }
}

main();
