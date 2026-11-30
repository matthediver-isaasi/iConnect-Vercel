// Outbound realtime wake-up channel (Supabase Realtime postgres_changes over
// the Phoenix websocket protocol, vsn 1.0.0).
//
// Realtime only tells the hub "something changed"; the HTTPS API remains the
// source of truth and the hub reconciles on every signal. This class knows
// nothing about jobs or queues. To change transport later, provide another
// object with the same surface: connect(session), updateToken(token), close(),
// and the events 'ready', 'signal', 'closed'.
import { EventEmitter } from 'node:events';

const PHOENIX_HEARTBEAT_MS = 25000;
const JOIN_TIMEOUT_MS = 15000;

export class RealtimeTransport extends EventEmitter {
  /**
   * @param {{ WebSocketImpl?: typeof WebSocket, heartbeatMs?: number, joinTimeoutMs?: number }} options
   */
  constructor({ WebSocketImpl = globalThis.WebSocket, heartbeatMs = PHOENIX_HEARTBEAT_MS, joinTimeoutMs = JOIN_TIMEOUT_MS } = {}) {
    super();
    this.WebSocketImpl = WebSocketImpl;
    this.heartbeatMs = heartbeatMs;
    this.joinTimeoutMs = joinTimeoutMs;
    this.ws = null;
    this.ref = 0;
    this.joinRef = null;
    this.topic = null;
    this.pendingHeartbeat = null;
    this.timers = new Set();
    this.isReady = false;
    this.closed = true;
  }

  nextRef() {
    this.ref += 1;
    return String(this.ref);
  }

  send(message) {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(message));
  }

  timer(fn, ms, repeat = false) {
    const handle = (repeat ? setInterval : setTimeout)(fn, ms);
    handle.unref?.();
    this.timers.add(handle);
    return handle;
  }

  /**
   * @param {{ url: string, apiKey: string, accessToken: string,
   *           subscription: { schema: string, table: string, event: string, filter: string } }} session
   */
  connect(session) {
    if (!this.WebSocketImpl) throw new Error('WebSocket is not available in this Node.js runtime (Node 22+ required)');
    this.close('reconnect');
    this.closed = false;
    this.isReady = false;
    const url = new URL(session.url);
    url.searchParams.set('apikey', session.apiKey);
    url.searchParams.set('vsn', '1.0.0');
    this.topic = `realtime:print-hub-${session.subscription.filter.replace(/[^A-Za-z0-9_-]/g, '')}`;
    this.accessToken = session.accessToken;
    const ws = new this.WebSocketImpl(url.toString());
    this.ws = ws;
    let joinTimer = null;

    ws.onopen = () => {
      this.joinRef = this.nextRef();
      this.send({
        topic: this.topic, event: 'phx_join', ref: this.joinRef, join_ref: this.joinRef,
        payload: {
          config: {
            broadcast: { ack: false, self: false }, presence: { key: '' }, private: false,
            postgres_changes: [{ event: session.subscription.event, schema: session.subscription.schema,
              table: session.subscription.table, filter: session.subscription.filter }],
          },
          access_token: this.accessToken,
        },
      });
      joinTimer = this.timer(() => this.fail('join timed out'), this.joinTimeoutMs);
      this.timer(() => this.heartbeat(), this.heartbeatMs, true);
    };
    ws.onmessage = event => {
      let message;
      try { message = JSON.parse(typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8')); } catch { return; }
      this.handleMessage(message, () => { if (joinTimer) clearTimeout(joinTimer); });
    };
    ws.onerror = () => { /* 'close' follows and carries the outcome */ };
    ws.onclose = event => {
      if (this.ws !== ws) return;
      this.finish(`socket closed${event?.code ? ` (${event.code})` : ''}`);
    };
  }

  handleMessage(message, clearJoinTimer) {
    const { topic, event, payload, ref } = message || {};
    if (topic === 'phoenix' && event === 'phx_reply') {
      if (ref === this.pendingHeartbeat) this.pendingHeartbeat = null;
      return;
    }
    if (topic !== this.topic) return;
    if (event === 'phx_reply' && ref === this.joinRef) {
      clearJoinTimer();
      if (payload?.status === 'ok') {
        this.isReady = true;
        this.emit('ready');
      } else {
        this.fail(`subscription rejected: ${payload?.response?.reason || payload?.response?.message || 'unknown reason'}`);
      }
      return;
    }
    if (event === 'system' && payload?.status === 'error') {
      this.fail(`realtime error: ${payload?.message || 'unknown'}`);
      return;
    }
    if (event === 'phx_error' || event === 'phx_close') {
      this.fail(event === 'phx_error' ? 'channel error' : 'channel closed by server');
      return;
    }
    if (event === 'postgres_changes') {
      const record = payload?.data?.record || payload?.record || null;
      this.emit('signal', record ? {
        jobId: record.print_job_id || null,
        jobNumber: record.job_number ?? null,
        kind: record.signal || 'job',
      } : { kind: 'unknown' });
    }
  }

  heartbeat() {
    if (this.pendingHeartbeat) {
      // Previous heartbeat never answered: the connection is dead even if TCP has not noticed.
      this.fail('heartbeat timeout');
      return;
    }
    this.pendingHeartbeat = this.nextRef();
    this.send({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: this.pendingHeartbeat });
  }

  /** Swap in a refreshed hub-scoped token without reconnecting. */
  updateToken(accessToken) {
    this.accessToken = accessToken;
    if (this.isReady) this.send({ topic: this.topic, event: 'access_token', payload: { access_token: accessToken }, ref: this.nextRef(), join_ref: this.joinRef });
  }

  fail(reason) {
    this.finish(reason);
  }

  finish(reason) {
    if (this.closed) return;
    this.closed = true;
    this.isReady = false;
    for (const handle of this.timers) { clearTimeout(handle); clearInterval(handle); }
    this.timers.clear();
    this.pendingHeartbeat = null;
    const ws = this.ws;
    this.ws = null;
    try { ws?.close(); } catch { /* ignore */ }
    this.emit('closed', { reason });
  }

  close(reason = 'closed') {
    if (!this.closed) {
      // Intentional close: still emit so owners can clean up, flagged as intentional.
      this.closed = true;
      this.isReady = false;
      for (const handle of this.timers) { clearTimeout(handle); clearInterval(handle); }
      this.timers.clear();
      const ws = this.ws;
      this.ws = null;
      try { ws?.close(); } catch { /* ignore */ }
      this.emit('closed', { reason, intentional: true });
    }
  }
}
