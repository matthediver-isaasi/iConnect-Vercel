// Only the pre-write authentication guard emits SESSION_UNAVAILABLE. A generic
// 5xx/network failure may have happened after a write or provider operation:
// never retry those automatically.
export async function saveComplexEventSession(url, payload, { index, total, title }, {
  fetchImpl = fetch,
  wait = ms => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
  const label = `session ${index + 1} of ${total}${title ? ` (“${title}”)` : ''}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    let response;
    try {
      response = await fetchImpl(url, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch {
      throw new Error(`Connection failed while saving ${label}. Earlier changes may already be saved. Keep this editor open.`);
    }
    if (response.ok) return;
    const text = await response.text().catch(() => '');
    let body;
    try { body = JSON.parse(text); } catch { /* Hosts may return text/HTML. */ }
    if (response.status === 503 && body?.code === 'SESSION_UNAVAILABLE' && attempt === 0) {
      await wait(300);
      continue;
    }
    const invocationFailed = text.includes('FUNCTION_INVOCATION_FAILED');
    const requestId = response.headers?.get('x-vercel-id');
    const message = invocationFailed
      ? 'The server function failed'
      : typeof body?.error === 'string' ? body.error : `Server returned HTTP ${response.status}`;
    throw new Error(`Could not save ${label}: ${message}${requestId ? ` (reference: ${requestId})` : ''}. Earlier changes may already be saved. Keep this editor open.`);
  }
}
