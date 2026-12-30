import { randomUUID } from 'node:crypto';
import { supabase } from './database.js';
import { ANNOUNCEMENT_POLL_INTERVAL_MS } from '../../shared/announcementInbox.js';
import {
  announcementIdentity, announcementRpc, announcementError, unavailable, announcementEvents,
  ANNOUNCEMENT_UUID, ANNOUNCEMENT_MEDIA_BUCKET, pushConfiguration, continuation, readContinuation,
  eventInput, publicationInput, hash, sanitizeAnnouncementFileName, isValidAnnouncementMediaPath,
  validateAnnouncementUploadInput,
} from './eventAnnouncements.js';
import { runAnnouncementPush } from './eventAnnouncementPush.js';
import { assertMobileDestinationEnabled } from './mobileNavigation.js';
import { checkStorageQuota } from './planQuota.js';
import { isSampleSubject } from './sampleGuard.js';

const APNS_HEX_TOKEN = /^[0-9a-fA-F]{64,200}$/;
const PUBLISH_DISPATCH_BUDGET_MS = 5000;
const COVER_IMAGE_TTL_SECONDS = 900;
const ATTACHMENT_DOWNLOAD_TTL_SECONDS = 60;
const MOBILE_GET = ['capabilities', 'list', 'detail', 'device', 'attachment-download'];
const MOBILE_POST = ['read', 'unread', 'read-all', 'register-device', 'unregister-device'];
const STAFF_GET = ['capabilities', 'events', 'history', 'attachment-download'];
const STAFF_POST = ['preview', 'publish', 'prepare-upload'];

async function projectAnnouncementRichContent(db, item, tenantId, richContentReady) {
  if (!item || typeof item !== 'object') return item;
  const hasRichFields = richContentReady
    || item.coverImage !== undefined
    || item.links !== undefined
    || item.attachments !== undefined;
  if (!hasRichFields) return item;

  let coverImage = null;
  if (item.coverImage && typeof item.coverImage === 'object'
      && isValidAnnouncementMediaPath(item.coverImage.path, tenantId)
      && db?.storage?.from) {
    try {
      const { data: signed, error } = await db.storage
        .from(ANNOUNCEMENT_MEDIA_BUCKET)
        .createSignedUrl(item.coverImage.path, COVER_IMAGE_TTL_SECONDS);
      if (!error && signed?.signedUrl) {
        coverImage = {
          url: signed.signedUrl,
          fileName: item.coverImage.fileName || 'cover',
          mimeType: item.coverImage.mimeType || 'image/jpeg',
        };
      }
    } catch {
      coverImage = null;
    }
  }

  const links = Array.isArray(item.links)
    ? item.links
      .filter((l) => l && typeof l.label === 'string' && typeof l.url === 'string')
      .map((l) => ({ label: l.label, url: l.url }))
    : [];

  const attachments = Array.isArray(item.attachments)
    ? item.attachments
      .filter((a) => a && typeof a.id === 'string' && typeof a.fileName === 'string')
      .map((a) => ({
        id: a.id,
        fileName: a.fileName,
        mimeType: a.mimeType || 'application/octet-stream',
        sizeBytes: Number(a.sizeBytes) || 0,
      }))
    : [];

  return { ...item, coverImage, links, attachments };
}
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
      const richContentReady = Boolean(ready?.ready === true && ready?.richContentV1 === true);
      const readActionsReady = Boolean(ready?.ready === true && ready?.readActionsV1 === true);
      const respond = data => res.status(200).json({ data: { ...data, ...(mobile ? { scope: identity.scope } : {}) } });
      if (input.action === 'capabilities') return respond({
        eventAnnouncementsV1: ready?.ready === true,
        pushRegistrationV1: pushReady,
        announcementRichContentV1: richContentReady,
        announcementReadActionsV1: readActionsReady,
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
      if (input.action === 'history') {
        const hist = await announcementRpc(deps.db, 'history', identity, eventInput(input));
        const items = Array.isArray(hist?.items)
          ? await Promise.all(hist.items.map((item) => projectAnnouncementRichContent(deps.db, item, identity.scope.tenantId, richContentReady)))
          : [];
        return respond({ ...hist, items });
      }
      if (input.action === 'prepare-upload') {
        if (!richContentReady) {
          throw announcementError(503, 'Announcement media attachments are not enabled yet.', 'ANNOUNCEMENTS_NOT_READY');
        }
        const upload = validateAnnouncementUploadInput(input);
        if (deps.checkQuota !== false) {
          try {
            const quota = await (deps.checkStorageQuota || checkStorageQuota)(identity.scope.tenantId, upload.sizeBytes);
            if (quota && quota.allowed === false) {
              throw announcementError(400, quota.message || 'Storage quota exceeded.', 'ANNOUNCEMENT_STORAGE_QUOTA');
            }
          } catch (quotaErr) {
            if (quotaErr?.status) throw quotaErr;
          }
        }
        const safeName = sanitizeAnnouncementFileName(upload.fileName);
        const storagePath = `${identity.scope.tenantId}/announcement-media/${now}-${randomUUID().slice(0, 8)}-${safeName}`;
        const { data: signed, error: signErr } = await deps.db.storage
          .from(ANNOUNCEMENT_MEDIA_BUCKET)
          .createSignedUploadUrl(storagePath);
        if (signErr || !signed?.signedUrl) throw unavailable();
        return respond({
          bucket: ANNOUNCEMENT_MEDIA_BUCKET,
          path: storagePath,
          uploadUrl: signed.signedUrl,
          token: signed.token || null,
          fileName: upload.fileName,
          mimeType: upload.mimeType,
          sizeBytes: upload.sizeBytes,
          ...(upload.kind === 'attachment' ? { id: randomUUID() } : {}),
        });
      }
      if (input.action === 'attachment-download') {
        if (!ANNOUNCEMENT_UUID.test(input.announcementId || '') || !ANNOUNCEMENT_UUID.test(input.attachmentId || '')) {
          throw announcementError(400, 'Invalid announcement or attachment ID', 'INVALID_ID');
        }
        let targetAnnouncement = null;
        if (mobile) {
          const detail = await announcementRpc(deps.db, 'detail', identity, { announcementId: input.announcementId });
          targetAnnouncement = detail?.announcement || null;
        } else {
          const hist = await announcementRpc(deps.db, 'history', identity, eventInput(input));
          targetAnnouncement = (hist?.items || []).find((row) => row?.id === input.announcementId) || null;
        }
        if (!targetAnnouncement) {
          throw announcementError(404, 'Announcement or attachment not found', 'ANNOUNCEMENT_NOT_FOUND');
        }
        const att = (Array.isArray(targetAnnouncement.attachments) ? targetAnnouncement.attachments : [])
          .find((a) => a?.id === input.attachmentId);
        if (!att || !isValidAnnouncementMediaPath(att.path, identity.scope.tenantId)) {
          throw announcementError(404, 'Announcement attachment not found', 'ANNOUNCEMENT_NOT_FOUND');
        }
        const { data: signed, error: signErr } = await deps.db.storage
          .from(ANNOUNCEMENT_MEDIA_BUCKET)
          .createSignedUrl(att.path, ATTACHMENT_DOWNLOAD_TTL_SECONDS, { download: att.fileName || true });
        if (signErr || !signed?.signedUrl) throw unavailable();
        return respond({
          announcementId: targetAnnouncement.id,
          attachmentId: att.id,
          fileName: att.fileName,
          mimeType: att.mimeType || 'application/octet-stream',
          sizeBytes: Number(att.sizeBytes) || 0,
          downloadUrl: signed.signedUrl,
          expiresInSeconds: ATTACHMENT_DOWNLOAD_TTL_SECONDS,
        });
      }
      if (['preview', 'publish'].includes(input.action)) {
        const fields = publicationInput(input, identity.scope.tenantId);
        const hasRichPayload = fields.coverImage !== undefined || fields.links !== undefined || fields.attachments !== undefined;
        if (hasRichPayload && !richContentReady) {
          throw announcementError(503, 'Announcement media attachments are not enabled yet.', 'ANNOUNCEMENTS_NOT_READY');
        }
        const payload = { ...base, ...fields, applicationId: pushReady ? config.applicationId : '' };
        if (input.action === 'publish' && await isSampleSubject(deps.db, { eventId: fields.eventId })) {
          throw announcementError(409, 'This is a sample event, so announcements are not sent.', 'SAMPLE_RECORD');
        }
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
        let unreadOnly = false;
        if (input.unreadOnly !== undefined && input.unreadOnly !== null && input.unreadOnly !== '') {
          if (input.unreadOnly === true || input.unreadOnly === 'true') {
            unreadOnly = true;
          } else if (input.unreadOnly === false || input.unreadOnly === 'false') {
            unreadOnly = false;
          } else {
            throw announcementError(400, 'unreadOnly must be true or false', 'INVALID_UNREAD_ONLY');
          }
        }
        if (unreadOnly && !readActionsReady) {
          throw announcementError(503, 'Announcement read actions are not enabled yet.', 'ANNOUNCEMENTS_NOT_READY');
        }
        const limit = Number(input.limit) || 20;
        const cursorKind = unreadOnly ? 'feed-unread' : 'feed';
        const before = input.cursor ? readContinuation(input.cursor, identity, cursorKind, deps.env, now) : {};
        const result = await announcementRpc(deps.db, 'list', identity, {
          beforeAt: before.at,
          beforeId: before.id,
          ...(unreadOnly ? { unreadOnly: true } : {}),
        });
        if (!Array.isArray(result?.items) || !Number.isSafeInteger(result.unreadCount)) throw unavailable();
        const sliced = result.items.slice(0, limit);
        const items = await Promise.all(
          sliced.map((item) => projectAnnouncementRichContent(deps.db, item, identity.scope.tenantId, richContentReady)),
        );
        const last = items.at(-1);
        return respond({ items, unreadCount: result.unreadCount, nextCursor: result.items.length > limit
          ? continuation({ at: last.publishedAt, id: last.id, expires: now + 86400000 }, identity, cursorKind, deps.env) : null });
      }
      if (['detail', 'read'].includes(input.action)) {
        if (!ANNOUNCEMENT_UUID.test(input.announcementId || '')) throw announcementError(400, 'Invalid announcement ID', 'INVALID_ID');
        const rpcRes = await announcementRpc(deps.db, input.action, identity, { announcementId: input.announcementId });
        if (input.action === 'detail' && rpcRes?.announcement) {
          return respond({
            ...rpcRes,
            announcement: await projectAnnouncementRichContent(
              deps.db, rpcRes.announcement, identity.scope.tenantId, richContentReady,
            ),
          });
        }
        return respond(rpcRes);
      }
      if (input.action === 'unread') {
        if (!readActionsReady) {
          throw announcementError(503, 'Announcement read actions are not enabled yet.', 'ANNOUNCEMENTS_NOT_READY');
        }
        if (!ANNOUNCEMENT_UUID.test(input.announcementId || '')) throw announcementError(400, 'Invalid announcement ID', 'INVALID_ID');
        const rpcRes = await announcementRpc(deps.db, 'unread', identity, { announcementId: input.announcementId });
        if (!rpcRes?.announcementId || rpcRes.isRead !== false || !Number.isSafeInteger(rpcRes.unreadCount) || rpcRes.unreadCount < 0) {
          throw unavailable();
        }
        return respond(rpcRes);
      }
      if (input.action === 'read-all') {
        if (!readActionsReady) {
          throw announcementError(503, 'Announcement read actions are not enabled yet.', 'ANNOUNCEMENTS_NOT_READY');
        }
        const rpcRes = await announcementRpc(deps.db, 'read-all', identity, {});
        if (!Number.isSafeInteger(rpcRes?.markedCount) || rpcRes.markedCount < 0 ||
            !Number.isSafeInteger(rpcRes?.unreadCount) || rpcRes.unreadCount < 0) {
          throw unavailable();
        }
        return respond(rpcRes);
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
