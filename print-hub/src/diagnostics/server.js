// Local diagnostics page (developers and support engineers).
//
// Bound to 127.0.0.1 ('localhost') or to all interfaces ('lan'), but in LAN
// mode only private/link-local source addresses are served, so the page is
// never exposed publicly even if the Pi is given a public address. The hub
// never depends on this page being open.
//
// State-changing requests (mock controls) require the X-ICPH-Diagnostics
// header and a JSON body, which a cross-site form or image cannot send, plus
// a Host header naming this hub (DNS-rebinding protection).
import { createReadStream, existsSync } from 'node:fs';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';

const PAGE = readFileSync(new URL('./page.html', import.meta.url), 'utf8');
const MAX_BODY = 16 * 1024;

export function isPrivateAddress(address) {
  let ip = String(address || '');
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip === '::1' || ip.startsWith('127.')) return true;
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  if (net.isIPv6(ip)) return /^(fe8|fe9|fea|feb|fc|fd)/i.test(ip);
  return false;
}

function localHostNames() {
  const names = new Set(['localhost', '127.0.0.1', '[::1]', os.hostname().toLowerCase(), `${os.hostname().toLowerCase()}.local`]);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list || []) names.add(item.family === 'IPv6' ? `[${item.address}]` : item.address);
  }
  return names;
}

export function hostAllowed(hostHeader) {
  const host = String(hostHeader || '').toLowerCase().replace(/:\d+$/, '');
  return localHostNames().has(host);
}

const CONTENT_TYPES = { png: 'image/png', pdf: 'application/pdf', json: 'application/json' };

export class DiagnosticsServer {
  constructor({ hub, config, log }) {
    this.hub = hub;
    this.config = config;
    this.log = log;
    this.server = http.createServer((req, res) => this.handle(req, res).catch(error => {
      this.send(res, 500, { error: error.message });
    }));
  }

  listen() {
    const host = this.config.bind === 'lan' ? '0.0.0.0' : '127.0.0.1';
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(Number(this.config.port), host, () => {
        this.server.off('error', reject);
        this.port = this.server.address().port;
        this.log.info('diagnostics.listening', { host, port: this.port, bind: this.config.bind });
        resolve(this.port);
      });
    });
  }

  close() {
    return new Promise(resolve => {
      this.server.closeAllConnections?.();
      this.server.close(() => resolve());
    });
  }

  send(res, status, body, headers = {}) {
    const isJson = typeof body !== 'string';
    res.writeHead(status, {
      'content-type': isJson ? 'application/json; charset=utf-8' : 'text/html; charset=utf-8',
      'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'self'; img-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'",
      ...headers,
    });
    res.end(isJson ? JSON.stringify(body) : body);
  }

  async readJson(req) {
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw Object.assign(new Error('JSON body required'), { status: 415 });
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) throw Object.assign(new Error('Body too large'), { status: 413 });
      chunks.push(chunk);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }); }
  }

  mockAdapter() {
    const adapter = this.hub.adapter;
    return adapter?.type === 'mock' ? adapter : null;
  }

  async handle(req, res) {
    if (!isPrivateAddress(req.socket.remoteAddress)) {
      res.destroy();
      return;
    }
    if (!hostAllowed(req.headers.host)) return this.send(res, 421, { error: 'Unknown host' });
    const url = new URL(req.url, 'http://hub.local');
    const route = `${req.method} ${url.pathname}`;

    if (route === 'GET /') return this.send(res, 200, PAGE);
    if (route === 'GET /api/status') {
      const mock = this.mockAdapter();
      return this.send(res, 200, {
        ...this.hub.status(),
        mock: mock ? mock.getControlState() : null,
        controls: { mock: !!mock && this.config.allowMockControls, dev: !!this.config.allowDevActions },
      });
    }
    if (route === 'GET /api/jobs') {
      return this.send(res, 200, { jobs: this.hub.store.recentJobs(Math.min(200, Number(url.searchParams.get('limit')) || 50)) });
    }
    if (route === 'GET /api/prints') {
      const mock = this.mockAdapter();
      return this.send(res, 200, { prints: mock ? mock.listOutputs() : [] });
    }
    if (req.method === 'GET' && url.pathname.startsWith('/prints/')) {
      const mock = this.mockAdapter();
      const file = mock?.resolveOutput(decodeURIComponent(url.pathname.slice('/prints/'.length)));
      if (!file || !existsSync(file)) return this.send(res, 404, { error: 'Not found' });
      const ext = file.split('.').pop();
      res.writeHead(200, { 'content-type': CONTENT_TYPES[ext], 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
        'content-security-policy': "default-src 'none'", 'content-disposition': `inline; filename="${file.split('/').pop()}"` });
      createReadStream(file).pipe(res);
      return undefined;
    }

    if (req.method === 'POST') {
      if (req.headers['x-icph-diagnostics'] !== '1') return this.send(res, 403, { error: 'Missing X-ICPH-Diagnostics header' });
      let body;
      try { body = await this.readJson(req); } catch (error) { return this.send(res, error.status || 400, { error: error.message }); }
      try {
        if (url.pathname.startsWith('/api/mock/')) {
          const mock = this.mockAdapter();
          if (!mock || !this.config.allowMockControls) return this.send(res, 403, { error: 'Mock printer controls are disabled' });
          let state;
          if (url.pathname === '/api/mock/state') state = mock.setState(body.state);
          else if (url.pathname === '/api/mock/simulation') state = mock.setSimulation(body);
          else if (url.pathname === '/api/mock/disconnect') state = mock.disconnect(body.durationMs);
          else if (url.pathname === '/api/mock/reconnect') state = mock.reconnect();
          else return this.send(res, 404, { error: 'Not found' });
          this.log.info('diagnostics.mock_changed', { action: url.pathname.slice('/api/mock/'.length), state: state.state, simulation: state.simulation });
          await this.hub.pollPrinter();
          return this.send(res, 200, { mock: state });
        }
        if (route === 'POST /api/test-print') {
          const result = await this.hub.localTestPrint();
          return this.send(res, result.ok ? 200 : 409, result.ok ? { ok: true, files: result.outputs?.files } : { ok: false, code: result.code, message: result.message });
        }
        if (route === 'POST /api/dev/redeliver') {
          if (!this.config.allowDevActions) return this.send(res, 403, { error: 'Developer actions are disabled' });
          if (!/^[0-9a-f-]{36}$/i.test(String(body.jobId || ''))) return this.send(res, 400, { error: 'jobId required' });
          return this.send(res, 200, await this.hub.redeliver(body.jobId));
        }
      } catch (error) {
        return this.send(res, error instanceof RangeError ? 400 : 500, { error: error.message });
      }
    }
    return this.send(res, 404, { error: 'Not found' });
  }
}
