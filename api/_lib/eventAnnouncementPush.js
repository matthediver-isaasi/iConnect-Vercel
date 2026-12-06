import { timingSafeEqual } from 'node:crypto';
import { announcementIdentity, pushConfiguration, unavailable } from './eventAnnouncements.js';
import { conferenceOwnBookings } from './conferenceService.js';

export async function pushWorkerRpc(db, config, action, data = {}) {
  const result = await db.rpc('event_announcement_worker_store', {
    p_action: action, p_environment: config.environment, p_application: config.applicationId, p_data: data,
  });
  if (result.error) throw unavailable();
  return result.data;
}
export function genericPush(token, announcementId) {
  return { to: token, title: 'iConnect', body: 'You have a new event announcement.',
    channelId: 'event-announcements', ttl: 3600, sound: 'default',
    data: { kind: 'event_announcement', version: 1, announcementId } };
}
function safeError(value) {
  return ['DeviceNotRegistered', 'MessageRateExceeded', 'MessageTooBig', 'MismatchSenderId', 'InvalidCredentials']
    .includes(value) ? value : 'PROVIDER_REJECTED';
}
async function expoRequest(fetcher, path, payload, env) {
  return fetcher(`https://exp.host/--/api/v2/push/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json',
      Authorization: `Bearer ${env.EXPO_ACCESS_TOKEN}` },
    body: JSON.stringify(payload), signal: AbortSignal.timeout(8000), redirect: 'error',
  });
}
async function eligibleContext(context, db, deps) {
  const req = { headers: { authorization: `Bearer ${context.sessionId}` } };
  const identity = await (deps.identity || announcementIdentity)(req, { ...deps, db });
  if (identity.scope.tenantId !== context.tenantId || identity.scope.userId !== context.userId || !identity.viewer) return false;
  const bookings = await (deps.ownBookings || conferenceOwnBookings)(db, identity.viewer, context.eventType, { eventId: context.eventId });
  return bookings.some(b => b.status === 'confirmed');
}
export async function runAnnouncementPush({ db, env = process.env, fetch: fetcher = fetch, ...deps }) {
  const config = pushConfiguration(env);
  if (!config.configured) return { enabled: false, processed: 0 };
  const rpc = (action, data) => pushWorkerRpc(db, config, action, data);
  const deadline = Date.now() + 20000;
  // Receipt reconciliation gets a reserved turn even while the send queue is busy.
  const receipts = await rpc('receipts');
  if (!Array.isArray(receipts)) throw unavailable();
  if (receipts.length) {
    let body;
    try {
      const response = await expoRequest(fetcher, 'getReceipts', { ids: receipts.map(r => r.ticketId) }, env);
      if (!response.ok) throw unavailable();
      body = await response.json();
      if (!body.data || typeof body.data !== 'object' || Array.isArray(body.data)) throw unavailable();
    } catch { throw unavailable(); /* Receipts remain durable; failure must not refresh readiness. */ }
    await rpc('receipt-batch', { receipts: receipts.map(receipt => {
      const value = body.data[receipt.ticketId];
      return { ...receipt, receiptStatus: ['ok', 'error'].includes(value?.status) ? value.status : null,
        ...(value?.status === 'error' ? { errorCode: safeError(value.details?.error) } : {}) };
    }) });
  }
  const claims = await rpc('claim');
  if (!Array.isArray(claims)) throw unavailable();
  let processed = 0;
  for (const claim of claims) {
    // Claims not started within this invocation are explicitly safe to release.
    if (Date.now() >= deadline) {
      await rpc('complete', { ...claim, status: 'queued', errorCode: 'BUDGET_BEFORE_SEND' });
      continue;
    }
    let context = await rpc('context', claim);
    if (!context) continue;
    let eligible;
    try { eligible = await eligibleContext(context, db, deps); }
    catch (error) {
      if (![401, 403, 404].includes(error.status)) {
        await rpc('complete', { ...claim, status: 'queued', errorCode: 'AUTHORITY_UNAVAILABLE' });
        continue;
      }
      eligible = false;
    }
    if (!eligible) { await rpc('complete', { ...claim, status: 'cancelled', errorCode: 'ACCESS_REVOKED' }); continue; }
    // Final consent/revision/session fence after the asynchronous authority reads.
    context = await rpc('context', claim);
    if (!context) continue;
    let outcome;
    try {
      const response = await expoRequest(fetcher, 'send', genericPush(context.token, context.announcementId), env);
      if (response.status === 429) outcome = { status: 'queued', errorCode: 'PROVIDER_RATE_LIMIT' };
      else if (!response.ok) outcome = { status: response.status >= 500 ? 'unknown' : 'failed', errorCode: `PROVIDER_HTTP_${response.status}` };
      else {
        const result = await response.json();
        const ticket = Array.isArray(result.data) ? result.data[0] : result.data;
        if (ticket?.status === 'ok' && /^[A-Za-z0-9_-]{1,128}$/.test(ticket.id || '')) outcome = { status: 'accepted', ticketId: ticket.id };
        else if (ticket?.status === 'error') {
          const code = safeError(ticket.details?.error);
          outcome = { status: code === 'MessageRateExceeded' ? 'queued' : 'failed', errorCode: code };
        } else outcome = { status: 'unknown', errorCode: 'INVALID_PROVIDER_RESPONSE' };
      }
    } catch {
      // Expo has no publication idempotency key. Never silently resend an uncertain POST.
      outcome = { status: 'unknown', errorCode: 'PROVIDER_OUTCOME_UNKNOWN' };
    }
    await rpc('complete', { ...claim, ...outcome });
    processed++;
  }
  // Capability advertising requires a successfully completed worker invocation.
  await rpc('heartbeat');
  return { enabled: true, processed };
}
export function createAnnouncementPushHandler(defaults = {}) {
  return async (req, res) => {
    const env = defaults.env || process.env;
    res.setHeader('Cache-Control', 'private, no-store');
    const expected = `Bearer ${env.CRON_SECRET || ''}`;
    const actual = req.headers?.authorization || '';
    if (!env.CRON_SECRET || typeof actual !== 'string' || Buffer.byteLength(actual) !== Buffer.byteLength(expected) ||
        !timingSafeEqual(Buffer.from(actual), Buffer.from(expected))) return res.status(401).json({ error: 'Unauthorised' });
    if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ error: 'Method not allowed' });
    try { return res.status(200).json(await runAnnouncementPush(defaults)); }
    catch { return res.status(503).json({ error: 'Announcement worker temporarily unavailable' }); }
  };
}
