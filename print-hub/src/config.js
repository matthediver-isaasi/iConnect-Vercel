// Print Hub configuration.
//
// Precedence: built-in defaults < JSON config file < ICPH_* environment
// variables. The file defaults to /etc/iconnect-print-hub/config.json (the
// installer writes it once and never overwrites it), or ICPH_CONFIG.
//
// The layout deliberately separates software (/opt/.../releases/<version>,
// replaceable), configuration (/etc, preserved) and state (/var/lib, holding
// identity, credential, queue and virtual prints) so a future appliance image
// and managed updates can swap software without touching state.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const DEFAULT_CONFIG_PATH = '/etc/iconnect-print-hub/config.json';

export const DEFAULTS = Object.freeze({
  serverUrl: 'https://iconn.app',
  // Development only: plain http is accepted solely for loopback hosts.
  allowInsecureHttp: false,
  dataDir: '/var/lib/iconnect-print-hub',
  logDir: '/var/log/iconnect-print-hub',
  log: { level: 'info', maxBytes: 5 * 1024 * 1024, maxFiles: 5, stdout: true },
  printer: { adapter: 'mock', options: {} },
  queue: {
    maxAttempts: 8,
    retryBaseMs: 2000,
    retryMaxMs: 60000,
    printTimeoutMs: 120000,
    idlePollMs: 1000,
    printerPollMs: 2000,
    payloadRetentionDays: 7,
  },
  connection: { requestTimeoutMs: 15000, backoffBaseMs: 1000, backoffMaxMs: 60000, realtimeRetryMs: 5 * 60 * 1000 },
  diagnostics: {
    enabled: true,
    // 'localhost' (127.0.0.1) or 'lan' (all interfaces, private source addresses only).
    bind: 'localhost',
    port: 8787,
    allowMockControls: true,
    // Lets the acceptance harness re-fetch a job from iConnect to prove duplicate delivery is ignored.
    allowDevActions: false,
  },
  // Future appliance image: 'developer' installs via install.sh; 'appliance' is a pre-built image.
  appliance: { profile: 'developer', imageVersion: null },
  // Managed updates are NOT implemented in Phase 1. These settings describe the
  // contract a future updater must honour: never interrupt an active event.
  updates: { channel: 'manual', automatic: false, quietMinutesBeforeUpdate: 30 },
  // Wi-Fi setup hotspot is NOT implemented in Phase 1 (reserved settings).
  network: { setupHotspot: { enabled: false, ssidPrefix: 'iConnect-PrintHub-' } },
});

const ENV_MAP = {
  ICPH_SERVER_URL: ['serverUrl', String],
  ICPH_ALLOW_INSECURE_HTTP: ['allowInsecureHttp', v => v === '1' || v === 'true'],
  ICPH_DATA_DIR: ['dataDir', String],
  ICPH_LOG_DIR: ['logDir', String],
  ICPH_LOG_LEVEL: ['log.level', String],
  ICPH_LOG_STDOUT: ['log.stdout', v => v !== '0' && v !== 'false'],
  ICPH_PRINTER_ADAPTER: ['printer.adapter', String],
  ICPH_DIAGNOSTICS_BIND: ['diagnostics.bind', String],
  ICPH_DIAGNOSTICS_PORT: ['diagnostics.port', Number],
  ICPH_DIAGNOSTICS_ENABLED: ['diagnostics.enabled', v => v !== '0' && v !== 'false'],
  ICPH_DEV_ACTIONS: ['diagnostics.allowDevActions', v => v === '1' || v === 'true'],
};

export class ConfigError extends Error {}

const isObject = value => value && typeof value === 'object' && !Array.isArray(value);

function merge(base, override) {
  const out = { ...base };
  for (const [key, value] of Object.entries(override || {})) {
    out[key] = isObject(value) && isObject(base[key]) ? merge(base[key], value) : value;
  }
  return out;
}

function setPath(target, dotted, value) {
  const keys = dotted.split('.');
  let node = target;
  for (const key of keys.slice(0, -1)) node = node[key] = { ...(node[key] || {}) };
  node[keys.at(-1)] = value;
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function validateConfig(config) {
  let url;
  try { url = new URL(config.serverUrl); } catch { throw new ConfigError(`serverUrl is not a valid URL: ${config.serverUrl}`); }
  if (url.protocol !== 'https:') {
    const devLoopback = url.protocol === 'http:' && config.allowInsecureHttp && LOOPBACK.has(url.hostname);
    if (!devLoopback) throw new ConfigError('serverUrl must use https:// (plain http is only allowed for loopback development with allowInsecureHttp)');
  }
  if (url.pathname !== '/' || url.search || url.hash) throw new ConfigError('serverUrl must be an origin such as https://iconn.app');
  if (!['localhost', 'lan'].includes(config.diagnostics.bind)) throw new ConfigError("diagnostics.bind must be 'localhost' or 'lan'");
  const port = Number(config.diagnostics.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new ConfigError('diagnostics.port must be a TCP port');
  if (!['debug', 'info', 'warn', 'error'].includes(config.log.level)) throw new ConfigError('log.level must be debug, info, warn or error');
  if (!(config.queue.maxAttempts >= 1)) throw new ConfigError('queue.maxAttempts must be at least 1');
  for (const key of ['dataDir', 'logDir']) if (!path.isAbsolute(config[key])) throw new ConfigError(`${key} must be an absolute path`);
  return { ...config, serverUrl: url.origin };
}

/**
 * @param {{ env?: object, configPath?: string|null, overrides?: object }} options
 */
export function loadConfig({ env = process.env, configPath, overrides } = {}) {
  const file = configPath !== undefined ? configPath : (env.ICPH_CONFIG || (existsSync(DEFAULT_CONFIG_PATH) ? DEFAULT_CONFIG_PATH : null));
  let fromFile = {};
  if (file) {
    try { fromFile = JSON.parse(readFileSync(file, 'utf8')); } catch (error) {
      throw new ConfigError(`Could not read config ${file}: ${error.message}`);
    }
    if (!isObject(fromFile)) throw new ConfigError(`Config ${file} must contain a JSON object`);
    // Relative paths in a config file are relative to the file.
    for (const key of ['dataDir', 'logDir']) {
      if (typeof fromFile[key] === 'string' && !path.isAbsolute(fromFile[key])) fromFile[key] = path.resolve(path.dirname(file), fromFile[key]);
    }
  }
  let config = merge(merge(DEFAULTS, fromFile), overrides || {});
  for (const [name, [dotted, cast]] of Object.entries(ENV_MAP)) {
    if (env[name] != null && env[name] !== '') setPath(config, dotted, cast(env[name]));
  }
  config = validateConfig(config);
  return { ...config, configPath: file || null };
}

/** Derived filesystem locations (all inside dataDir unless noted). */
export function hubPaths(config) {
  return {
    secureDir: path.join(config.dataDir, 'secure'),
    identityFile: path.join(config.dataDir, 'secure', 'identity.json'),
    credentialFile: path.join(config.dataDir, 'secure', 'credential.json'),
    database: path.join(config.dataDir, 'queue.sqlite'),
    statusFile: path.join(config.dataDir, 'status.json'),
    virtualPrintsDir: path.join(config.dataDir, 'virtual-prints'),
    adapterStateDir: path.join(config.dataDir, 'printer'),
    logFile: path.join(config.logDir, 'print-hub.log'),
  };
}
