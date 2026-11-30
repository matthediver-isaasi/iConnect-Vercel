// HTTPS client for the iConnect Print Hub machine API (protocol v1, see
// api/print-hub/PROTOCOL.md in the iConnect repository). This module is the
// only place that knows URL shapes and field names, so the transport can be
// changed without touching the queue or printer code.
//
// The machine credential is sent only in the X-Print-Hub-Credential header
// and never logged.

export class HubApiError extends Error {
  constructor(message, { status = 0, code = null, network = false } = {}) {
    super(message);
    this.name = 'HubApiError';
    this.status = status;
    this.code = code;
    this.network = network;
  }

  /** The server rejected the machine credential (revoked or unknown). */
  get unauthorized() { return this.status === 401; }
  /** Worth retrying later (network trouble or server-side failure). */
  get transient() { return this.network || this.status === 0 || this.status === 408 || this.status === 429 || this.status >= 500; }
}

export class HubApiClient {
  /**
   * @param {{ serverUrl: string, timeoutMs?: number, fetchImpl?: typeof fetch,
   *           getCredential?: () => string|null, userAgent?: string }} options
   */
  constructor({ serverUrl, timeoutMs = 15000, fetchImpl = globalThis.fetch, getCredential = () => null, userAgent = 'iconnect-print-hub' }) {
    this.base = `${serverUrl.replace(/\/$/, '')}/api/print-hub`;
    this.timeoutMs = timeoutMs;
    this.fetch = fetchImpl;
    this.getCredential = getCredential;
    this.userAgent = userAgent;
  }

  async request(method, action, { body, query = {}, auth = true } = {}) {
    const url = new URL(this.base);
    url.searchParams.set('action', action);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
    const headers = { accept: 'application/json', 'user-agent': this.userAgent };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (auth) {
      const credential = this.getCredential();
      if (!credential) throw new HubApiError('This Print Hub is not paired', { status: 401, code: 'NOT_PAIRED' });
      headers['x-print-hub-credential'] = credential;
    }
    let response;
    try {
      response = await this.fetch(url, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs), redirect: 'error',
      });
    } catch (error) {
      const reason = error?.name === 'TimeoutError' ? 'timed out' : (error?.cause?.code || error?.message || 'failed');
      throw new HubApiError(`iConnect request ${action} ${reason}`, { network: true, code: 'NETWORK' });
    }
    let json = null;
    try { json = await response.json(); } catch { /* non-JSON error page */ }
    if (!response.ok) {
      const error = new HubApiError(json?.error || `iConnect returned HTTP ${response.status}`, { status: response.status, code: json?.code || null });
      error.data = json?.data;
      throw error;
    }
    return json?.data;
  }

  protocol() { return this.request('GET', 'protocol', { auth: false }); }
  requestPairing({ hubId, softwareVersion }) { return this.request('POST', 'pairing-request', { body: { hubId, softwareVersion }, auth: false }); }
  pollPairing({ pairingId, pollSecret }) { return this.request('POST', 'pairing-poll', { body: { pairingId, pollSecret }, auth: false }); }
  heartbeat(report) { return this.request('POST', 'heartbeat', { body: report }); }
  realtimeToken() { return this.request('POST', 'realtime-token', { body: {} }); }
  outstanding(limit = 100) { return this.request('GET', 'outstanding', { query: { limit } }); }
  /** Fetches the immutable payload; the server moves QUEUED -> DISPATCHED. */
  claim(jobId) { return this.request('POST', 'claim', { body: { jobId } }); }
  ack(jobId) { return this.request('POST', 'ack', { body: { jobId } }); }
  reportStatus({ jobId, status, attempt = null, errorCode = null, errorMessage = null }) {
    return this.request('POST', 'status', { body: { jobId, status, attempt, errorCode, errorMessage } });
  }
}
