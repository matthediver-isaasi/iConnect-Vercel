import { packageGate } from './packageGate.js';
import { createHash, sign as cryptoSign, timingSafeEqual } from 'node:crypto';
import http2 from 'node:http2';
import { announcementIdentity, announcementRpc, pushConfiguration, unavailable } from './eventAnnouncements.js';
import { conferenceOwnBookings } from './conferenceService.js';

const APNS_JWT_TTL_MS = 45 * 60 * 1000;
const APNS_REQUEST_TIMEOUT_MS = 8000;
const APNS_DEVICE_TOKEN_PATTERN = /^[0-9a-f]{64,200}$/;
const APNS_ID_HEADER_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const SAFE_APNS_REASONS = new Set([
  'Unregistered',
  'BadDeviceToken',
  'DeviceTokenNotForTopic',
  'InvalidProviderToken',
  'ExpiredProviderToken',
  'TooManyRequests',
  'TooManyProviderTokenUpdates',
  'InternalServerError',
  'ServiceUnavailable',
  'Shutdown',
  'PayloadTooLarge',
  'BadExpirationDate',
  'BadMessageId',
  'BadPriority',
  'BadTopic',
  'TopicDisallowed',
  'IdleTimeout',
  'MissingDeviceToken',
  'MissingTopic',
]);

let cachedJwt = null;

export function clearApnsJwtCache() {
  cachedJwt = null;
}

function keyFingerprint(privateKey) {
  return createHash('sha256').update(privateKey.export({ type: 'pkcs8', format: 'der' })).digest('hex');
}

export function getApnsJwt(config, now = Date.now) {
  if (!config?.configured || !config.privateKey || !config.keyId || !config.teamId) {
    throw unavailable();
  }
  const nowMs = now();
  const cacheKey = `${config.keyId}:${config.teamId}:${keyFingerprint(config.privateKey)}`;
  if (cachedJwt && cachedJwt.cacheKey === cacheKey && (nowMs - cachedJwt.issuedAtMs) < APNS_JWT_TTL_MS) {
    return cachedJwt.token;
  }
  const header = Buffer.from(JSON.stringify({ alg: 'ES256', kid: config.keyId })).toString('base64url');
  const claims = Buffer.from(JSON.stringify({ iss: config.teamId, iat: Math.floor(nowMs / 1000) })).toString('base64url');
  const signingInput = `${header}.${claims}`;
  const signature = cryptoSign('sha256', Buffer.from(signingInput), {
    key: config.privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url');
  const token = `${signingInput}.${signature}`;
  cachedJwt = { cacheKey, token, issuedAtMs: nowMs };
  return token;
}

export async function pushWorkerRpc(db, config, action, data = {}) {
  const result = await db.rpc('event_announcement_worker_store', {
    p_action: action, p_environment: config.environment, p_application: config.applicationId, p_data: data,
  });
  if (result.error) throw unavailable();
  return result.data;
}

const ALERT_TITLE_MAX_CHARS = 100;
const ALERT_SUBTITLE_MAX_CHARS = 100;
const ALERT_BODY_MAX_CHARS = 160;
const DEFAULT_ALERT_TITLE = 'iConnect';
const DEFAULT_ALERT_BODY = 'You have a new event announcement.';

function normalizeAlertText(raw, maxChars) {
  if (typeof raw !== 'string') return '';
  const plain = raw
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
  if (!plain || plain.length <= maxChars) return plain;
  const slice = plain.slice(0, maxChars - 1);
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace >= Math.floor(maxChars * 0.6) ? slice.slice(0, lastSpace) : slice;
  return `${cut.trimEnd()}…`;
}

export function announcementPushPayload(announcementId, content = null) {
  const title = normalizeAlertText(content?.title, ALERT_TITLE_MAX_CHARS) || DEFAULT_ALERT_TITLE;
  const subtitle = normalizeAlertText(content?.eventTitle, ALERT_SUBTITLE_MAX_CHARS);
  const body = normalizeAlertText(content?.body, ALERT_BODY_MAX_CHARS) || DEFAULT_ALERT_BODY;

  const alert = { title };
  if (subtitle && subtitle.toLowerCase() !== title.toLowerCase()) {
    alert.subtitle = subtitle;
  }
  alert.body = body;

  return {
    aps: {
      alert,
      sound: 'default',
    },
    kind: 'event_announcement',
    version: 1,
    announcementId,
  };
}

export function genericPush(announcementId) {
  return announcementPushPayload(announcementId);
}

function safeApnsReason(reason, status) {
  if (typeof reason === 'string' && SAFE_APNS_REASONS.has(reason)) return reason;
  return Number.isInteger(status) ? `APNS_HTTP_${status}` : 'PROVIDER_REJECTED';
}

export function createApnsHttp2Sender(config, { connect = http2.connect, connectOptions, now = Date.now } = {}) {
  let session = null;

  function ensureSession() {
    if (session && !session.closed && !session.destroyed) return session;
    session = connectOptions ? connect(config.host, connectOptions) : connect(config.host);
    session.on('error', () => {
      if (session) {
        try { session.destroy(); } catch { /* ignore */ }
        session = null;
      }
    });
    session.on('goaway', () => {
      session = null;
    });
    session.on('close', () => {
      session = null;
    });
    return session;
  }

  async function send({ token, announcementId, title, eventTitle, body: messageBody, payload: explicitPayload }) {
    const normalizedToken = typeof token === 'string' ? token.toLowerCase() : '';
    if (!APNS_DEVICE_TOKEN_PATTERN.test(normalizedToken)) {
      return { status: 400, reason: 'BadDeviceToken', apnsId: '' };
    }
    const jwt = getApnsJwt(config, now);
    const expiration = Math.floor(now() / 1000) + 3600;
    const payload = explicitPayload || announcementPushPayload(announcementId, { title, eventTitle, body: messageBody });
    const body = Buffer.from(JSON.stringify(payload));
    const client = ensureSession();

    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (fn, value) => {
        if (settled) return;
        settled = true;
        fn(value);
      };

      let req;
      try {
        req = client.request({
          ':method': 'POST',
          ':path': `/3/device/${normalizedToken}`,
          authorization: `bearer ${jwt}`,
          'apns-topic': config.bundleId,
          'apns-push-type': 'alert',
          'apns-priority': '10',
          'apns-expiration': String(expiration),
          'content-type': 'application/json',
        });
      } catch (error) {
        done(reject, error);
        return;
      }

      let status = 0;
      let apnsId = '';
      const chunks = [];

      req.setTimeout(APNS_REQUEST_TIMEOUT_MS, () => {
        try { req.close(http2.constants.NGHTTP2_CANCEL); } catch { /* ignore */ }
        done(reject, new Error('APNS_TIMEOUT'));
      });

      req.on('response', headers => {
        status = Number(headers[':status'] || 0);
        const rawApnsId = headers['apns-id'];
        apnsId = typeof rawApnsId === 'string' ? rawApnsId.trim() : '';
      });

      req.on('data', chunk => {
        if (chunks.length < 16) chunks.push(chunk);
      });

      req.on('end', () => {
        let reason = '';
        if (chunks.length > 0) {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            if (typeof parsed?.reason === 'string') reason = parsed.reason;
          } catch { /* ignore non-JSON body */ }
        }
        done(resolve, { status, reason, apnsId });
      });

      req.on('error', error => {
        done(reject, error);
      });

      req.end(body);
    });
  }

  function close() {
    if (session && !session.closed && !session.destroyed) {
      try { session.close(); } catch { /* ignore */ }
    }
    session = null;
  }

  return { send, close };
}

function classifyApnsResponse(response) {
  const status = Number(response?.status || 0);
  const reason = typeof response?.reason === 'string' ? response.reason : '';
  const apnsId = typeof response?.apnsId === 'string' ? response.apnsId.trim() : '';

  if (status === 200) {
    if (APNS_ID_HEADER_PATTERN.test(apnsId)) {
      return { outcome: { status: 'accepted', ticketId: apnsId }, markReceiptOk: true };
    }
    return { outcome: { status: 'unknown', errorCode: 'INVALID_PROVIDER_RESPONSE' } };
  }

  if (status === 410 || (status === 400 && (reason === 'BadDeviceToken' || reason === 'DeviceTokenNotForTopic'))) {
    // Existing SQL worker hook deactivates the device on errorCode === 'DeviceNotRegistered'.
    return { outcome: { status: 'failed', errorCode: 'DeviceNotRegistered' } };
  }

  if (status === 403) {
    clearApnsJwtCache();
    const code = safeApnsReason(reason, status);
    console.error('[event-announcements] APNs provider token rejected:', code);
    return { outcome: { status: 'queued', errorCode: code } };
  }

  if (status === 429 || status === 500 || status === 503) {
    return { outcome: { status: 'queued', errorCode: safeApnsReason(reason, status) } };
  }

  if (status >= 400 && status < 500) {
    return { outcome: { status: 'failed', errorCode: safeApnsReason(reason, status) } };
  }

  return { outcome: { status: 'unknown', errorCode: 'INVALID_PROVIDER_RESPONSE' } };
}

async function eligibleContext(context, db, deps) {
  const req = { headers: { authorization: `Bearer ${context.sessionId}` } };
  const identity = await (deps.identity || announcementIdentity)(req, { ...deps, db });
  if (identity.scope.tenantId !== context.tenantId || identity.scope.userId !== context.userId || !identity.viewer) {
    return { eligible: false, identity: null };
  }
  const bookings = await (deps.ownBookings || conferenceOwnBookings)(db, identity.viewer, context.eventType, { eventId: context.eventId });
  return { eligible: bookings.some(b => b.status === 'confirmed'), identity };
}

async function resolveAnnouncementContent(db, identity, announcementId, cache) {
  if (!announcementId || !identity) return null;
  if (cache.has(announcementId)) return cache.get(announcementId);
  try {
    const detail = await announcementRpc(db, 'detail', identity, { announcementId });
    const a = detail?.announcement;
    const content = a ? { title: a.title || '', eventTitle: a.eventTitle || '', body: a.body || '' } : null;
    cache.set(announcementId, content);
    return content;
  } catch {
    return null;
  }
}

async function isEventAnnouncementPushOptedIn(db, tenantId, userId, prefCache) {
  if (!db || typeof db.from !== 'function' || !tenantId || !userId) return true;
  const key = `${tenantId}:${userId}`;
  if (prefCache.has(key)) return prefCache.get(key);
  try {
    const { data, error } = await db
      .from('mobile_push_preference')
      .select('all_enabled, event_announcements')
      .eq('tenant_id', tenantId)
      .eq('user_id', String(userId))
      .maybeSingle();
    if (error) {
      // Missing table before migration is installed: preserve existing opt-in behavior.
      if (['42P01', 'PGRST205'].includes(error.code)) {
        prefCache.set(key, true);
        return true;
      }
      return true;
    }
    const allowed = !data || (data.all_enabled !== false && data.event_announcements !== false);
    prefCache.set(key, allowed);
    return allowed;
  } catch {
    return true;
  }
}

export async function runAnnouncementPush({
  db,
  env = process.env,
  sendApns,
  now = Date.now,
  maxDurationMs = 20000,
  ...deps
} = {}) {
  const config = pushConfiguration(env);
  if (!config.configured) return { enabled: false, processed: 0 };
  const rpc = (action, data) => pushWorkerRpc(db, config, action, data);
  const deadline = now() + maxDurationMs;
  const claims = await rpc('claim');
  if (!Array.isArray(claims)) throw unavailable();

  const sender = sendApns ? { send: sendApns, close() {} } : createApnsHttp2Sender(config, { now });
  const contentCache = new Map();
  const prefCache = new Map();
  let processed = 0;

  try {
    for (const claim of claims) {
      // Claims not started within this invocation are explicitly safe to release.
      if (now() >= deadline) {
        await rpc('complete', { ...claim, status: 'queued', errorCode: 'BUDGET_BEFORE_SEND' });
        continue;
      }
      let context = await rpc('context', claim);
      if (!context) continue;
      if (!(await packageGate.allows(context.tenantId, 'conference-app', { db }))) {
        await rpc('complete', { ...claim, status: 'cancelled', errorCode: 'ACCESS_REVOKED' });
        continue;
      }
      let eligible = false;
      let identity = null;
      try {
        const checked = await eligibleContext(context, db, deps);
        eligible = checked.eligible;
        identity = checked.identity;
      } catch (error) {
        if (![401, 403, 404].includes(error.status)) {
          await rpc('complete', { ...claim, status: 'queued', errorCode: 'AUTHORITY_UNAVAILABLE' });
          continue;
        }
        eligible = false;
      }
      if (!eligible) { await rpc('complete', { ...claim, status: 'cancelled', errorCode: 'ACCESS_REVOKED' }); continue; }
      const optedIn = await isEventAnnouncementPushOptedIn(db, context.tenantId, context.userId, prefCache);
      if (!optedIn) { await rpc('complete', { ...claim, status: 'cancelled', errorCode: 'USER_OPTED_OUT' }); continue; }
      const content = await resolveAnnouncementContent(db, identity, context.announcementId, contentCache);
      // Final consent/revision/session fence after the asynchronous authority reads.
      context = await rpc('context', claim);
      if (!context) continue;

      let outcome;
      let markReceiptOk = false;
      try {
        const response = await sender.send({
          token: context.token,
          announcementId: context.announcementId,
          title: content?.title,
          eventTitle: content?.eventTitle,
          body: content?.body,
          config,
        });
        const classified = classifyApnsResponse(response);
        outcome = classified.outcome;
        markReceiptOk = Boolean(classified.markReceiptOk);
      } catch {
        // Never silently resend an uncertain APNs transport outcome.
        outcome = { status: 'unknown', errorCode: 'PROVIDER_OUTCOME_UNKNOWN' };
      }

      await rpc('complete', { ...claim, ...outcome });
      if (markReceiptOk && outcome.ticketId) {
        await rpc('receipt', { id: claim.id, ticketId: outcome.ticketId, receiptStatus: 'ok' });
      }
      processed++;
    }
  } finally {
    sender.close();
  }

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
