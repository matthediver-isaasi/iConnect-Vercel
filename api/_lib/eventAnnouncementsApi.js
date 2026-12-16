import { supabase } from './database.js';
import { ANNOUNCEMENT_POLL_INTERVAL_MS } from '../../shared/announcementInbox.js';
import {
  announcementIdentity, announcementRpc, announcementError, unavailable, announcementEvents,
  ANNOUNCEMENT_UUID, pushConfiguration, continuation, readContinuation, eventInput, publicationInput, hash,
} from './eventAnnouncements.js';
import { runAnnouncementPush } from './eventAnnouncementPush.js';
import { assertMobileDestinationEnabled } from './mobileNavigation.js';

const APNS_HEX_TOKEN = /^[0-9a-fA-F]{64,200}$/;
const PUBLISH_DISPATCH_BUDGET_MS = 5000;
const MOBILE_GET = ['capabilities', 'list', 'detail', 'device'];
const MOBILE_POST = ['read', 'register-device', 'unregister-device'];
const STAFF_GET = ['capabilities', 'events', 'history'];
const STAFF_POST = ['preview', 'publish'];
export function createAnnouncementsHandler({ mobile = false, ...defaults } = {}) {
  return async (req, res, injected = {}) => {
    const deps = { db: supabase, env: process.env, ...defaults, ...injected };
    res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
    res.setHeader('Vary', 'Cookie, Authorization, Host');
    try {
      if (!['GET', 'POST'].includes(req.method)) {
        res.setHeader('Allow', 'GET, POST');
        throw announcementError(405, 'Method not allowed', 'METHOD_NOT_ALLOWED');
      }
      if (req.method === 'POST' && (!req.headers?.['content-type']?.toLowerCase().startsWith('application/json') ||
          !req.body || typeof req.body !== 'object' || Array.isArray(req.body))) {
        throw announcementError(415, 'Use application/json', 'INVALID_CONTENT_TYPE');
      }
      const input = req.method === 'GET' ? req.query || {} : req.body;
      const allowed = req.method === 'GET' ? (mobile ? MOBILE_GET : STAFF_GET) : (mobile ? MOBILE_POST : STAFF_POST);
      if (!allowed.includes(input.action)) throw announcementError(400, 'Unknown announcement action', 'INVALID_ACTION');
      const identity = await (deps.identity || announcementIdentity)(req, deps);
      if (mobile) {
        await assertMobileDestinationEnabled(deps.db, identity.scope.tenantId, 'announcements', identity.session);
      }
      const config = pushConfiguration(deps.env);
      let ready;
      try { ready = await announcementRpc(deps.db, 'ready', identity, { appEnvironment: config.environment, applicationId: config.applicationId }); }
      catch (error) { if (error.code !== 'ANNOUNCEMENTS_NOT_READY') throw error; ready = { ready: false }; }
      const pushReady = Boolean(ready?.ready === true && config.configured);
      const respond = data => res.status(200).json({ data: { ...data, ...(mobile ? { scope: identity.scope } : {}) } });
      if (input.action === 'capabilities') return respond({
        eventAnnouncementsV1: ready?.ready === true, pushRegistrationV1: pushReady,
        ...(mobile && pushReady ? { pushTransport: config.transport } : {}),
        ...(!mobile ? { canSend: identity.canSend } : {}),
        ...(mobile ? { foregroundInbox: ready?.ready === true && identity.viewer ? {
          transport: 'polling', pollIntervalSeconds: ANNOUNCEMENT_POLL_INTERVAL_MS / 1000, backgroundPolling: false,
        } : null } : {}),
      });
      if (!ready?.ready) throw announcementError(503, 'Event announcements are not installed yet.', 'ANNOUNCEMENTS_NOT_READY');
      if (!mobile && !identity.canSend) throw announcementError(403, 'Explicit announcement send permission required.', 'ANNOUNCEMENTS_FORBIDDEN');
      if (mobile && !identity.viewer) throw announcementError(403, 'Conference access required.', 'ANNOUNCEMENTS_FORBIDDEN');
      const base = { appEnvironment: config.environment, applicationId: config.applicationId };
      const now = deps.now ? deps.now() : Date.now();
      if (input.action === 'events') return respond(await announcementEvents(deps.db, identity.scope.tenantId));
      if (input.action === 'history') return respond(await announcementRpc(deps.db, 'history', identity, eventInput(input)));
      if (['preview', 'publish'].includes(input.action)) {
        const fields = publicationInput(input);
        const payload = { ...base, ...fields, applicationId: pushReady ? config.applicationId : '' };
        if (input.action === 'publish') {
          // Resolve an uncertain committed send before testing preview expiry/readiness.
          const retained = await announcementRpc(deps.db, 'replay', identity, payload);
          if (retained) return respond(retained);
          let claims;
          try { claims = readContinuation(input.previewKey, identity, 'preview', deps.env, now); }
          catch { throw announcementError(409, 'The preview expired or is invalid. Preview again.', 'ANNOUNCEMENT_PREVIEW_STALE'); }
          if (claims.fingerprint !== hash(JSON.stringify(payload))) throw announcementError(409, 'Preview again before sending.', 'ANNOUNCEMENT_PREVIEW_STALE');
          const published = await announcementRpc(deps.db, 'publish', identity, { ...payload, audienceFingerprint: claims.audience });
          if (pushReady && !published?.replayed && Number(published?.counts?.queued) > 0) {
            try {
              await (deps.dispatchPush || runAnnouncementPush)({
                db: deps.db,
                env: deps.env,
                maxDurationMs: PUBLISH_DISPATCH_BUDGET_MS,
              });
            } catch {
              // Best-effort dispatch must never fail a committed publication.
            }
          }
          return respond(published);
        }
        const audience = await announcementRpc(deps.db, 'preview', identity, payload);
        if (!audience || !Number.isSafeInteger(audience.eligibleDelegates) || !Number.isSafeInteger(audience.optedInDevices) ||
            audience.eligibleDelegates < 0 || audience.optedInDevices < 0 ||
            typeof audience.fingerprint !== 'string' || !audience.fingerprint.trim() ||
            (!pushReady && audience.optedInDevices !== 0)) throw unavailable();
        const expires = now + 300000;
        return respond({ eligibleDelegates: audience.eligibleDelegates, optedInDevices: audience.optedInDevices,
          expiresAt: new Date(expires).toISOString(),
          previewKey: continuation({ fingerprint: hash(JSON.stringify(payload)), audience: audience.fingerprint, expires }, identity, 'preview', deps.env) });
      }
      if (input.action === 'list') {
        if (input.limit != null && (!/^\d+$/.test(String(input.limit)) || Number(input.limit) < 1 || Number(input.limit) > 20)) {
          throw announcementError(400, 'limit must be between 1 and 20', 'INVALID_LIMIT');
        }
        const limit = Number(input.limit) || 20;
        const before = input.cursor ? readContinuation(input.cursor, identity, 'feed', deps.env, now) : {};
        const result = await announcementRpc(deps.db, 'list', identity, { beforeAt: before.at, beforeId: before.id });
        if (!Array.isArray(result?.items) || !Number.isSafeInteger(result.unreadCount)) throw unavailable();
        const items = result.items.slice(0, limit), last = items.at(-1);
        return respond({ items, unreadCount: result.unreadCount, nextCursor: result.items.length > limit
          ? continuation({ at: last.publishedAt, id: last.id, expires: now + 86400000 }, identity, 'feed', deps.env) : null });
      }
      if (['detail', 'read'].includes(input.action)) {
        if (!ANNOUNCEMENT_UUID.test(input.announcementId || '')) throw announcementError(400, 'Invalid announcement ID', 'INVALID_ID');
        return respond(await announcementRpc(deps.db, input.action, identity, { announcementId: input.announcementId }));
      }
      if (!ANNOUNCEMENT_UUID.test(input.installationId || '')) throw announcementError(400, 'Invalid installation UUID', 'INVALID_ID');
      if (input.action === 'device') return respond(await announcementRpc(deps.db, 'device', identity, { ...base, installationId: input.installationId }));
      if (identity.session.data.authMethod !== 'bearer') throw announcementError(403, 'A mobile bearer session is required.', 'ANNOUNCEMENTS_FORBIDDEN');
      if (!Number.isSafeInteger(input.deviceRevision) || input.deviceRevision < 1) {
        throw announcementError(400, 'deviceRevision must be a positive safe integer', 'INVALID_REVISION');
      }
      let normalizedToken;
      if (input.action === 'register-device') {
        if (!pushReady) throw announcementError(503, 'Push registration is not enabled yet.', 'PUSH_NOT_READY');
        if (input.appEnvironment !== config.environment || input.platform !== 'ios' ||
            input.pushTransport !== config.transport ||
            typeof input.devicePushToken !== 'string' || !APNS_HEX_TOKEN.test(input.devicePushToken)) {
          throw announcementError(400, 'Invalid device configuration', 'INVALID_DEVICE');
        }
        normalizedToken = input.devicePushToken.toLowerCase();
      }
      return respond(await announcementRpc(deps.db, input.action, identity, {
        ...base, installationId: input.installationId, deviceRevision: input.deviceRevision,
        // Existing SQL RPC reads the device token from p_data->>'expoPushToken'.
        ...(input.action === 'register-device' ? { expoPushToken: normalizedToken, platform: input.platform } : {}),
      }));
    } catch (error) {
      const status = [400, 401, 403, 404, 405, 409, 415, 503].includes(error.status) ? error.status : 503;
      // Never log provider errors, tokens, request bodies or bearer-session fragments.
      return res.status(status).json({ error: status === 503 ? 'Announcements are temporarily unavailable.' : error.message,
        code: error.code || 'ANNOUNCEMENTS_UNAVAILABLE' });
    }
  };
}
