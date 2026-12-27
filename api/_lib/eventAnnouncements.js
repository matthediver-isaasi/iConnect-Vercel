import { sampleFlag } from './sampleMarker.js';
import { createHash, createHmac, createPrivateKey, timingSafeEqual } from 'node:crypto';
import { getSession, getSessionMember, getSessionTenantUser } from './session.js';
import { getTenantContext } from './tenantContext.js';
import { conferenceViewer } from './conferenceAccess.js';
import { conferenceRows } from './conferenceService.js';
import { isResourceExcluded } from './roleVisibility.js';

export const ANNOUNCEMENTS_PERMISSION = 'events.announcements';
export const ANNOUNCEMENT_UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export const DEFAULT_APNS_BUNDLE_ID = 'app.iconn.checkin';
export const APNS_PRODUCTION_HOST = 'https://api.push.apple.com';
export const APNS_SANDBOX_HOST = 'https://api.sandbox.push.apple.com';
const APNS_ID_PATTERN = /^[A-Za-z0-9]{10}$/;
const APNS_BUNDLE_PATTERN = /^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;
const bad = (message = 'Invalid announcement request') => announcementError(400, message, 'ANNOUNCEMENT_INVALID_REQUEST');
export function announcementError(status, message, code = 'ANNOUNCEMENTS_UNAVAILABLE') {
  return Object.assign(new Error(message), { status, code });
}
export const unavailable = () => announcementError(503, 'Announcements could not be verified. Please retry.');
export const hash = s => createHash('sha256').update(s).digest('hex');

export function parseApnsPrivateKey(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidates = [];
  const unescaped = trimmed.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n');
  if (unescaped.includes('-----BEGIN ')) {
    candidates.push(unescaped);
  } else if (/^[A-Za-z0-9+/=\s]+$/.test(trimmed)) {
    try {
      const decoded = Buffer.from(trimmed.replace(/\s+/g, ''), 'base64').toString('utf8').trim();
      if (decoded.includes('-----BEGIN ')) {
        candidates.push(decoded.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n'));
      }
    } catch { /* ignore malformed base64 */ }
  }
  for (const pem of candidates) {
    try {
      const key = createPrivateKey(pem);
      if (key.type === 'private' && key.asymmetricKeyType === 'ec' &&
          (!key.asymmetricKeyDetails?.namedCurve || key.asymmetricKeyDetails.namedCurve === 'prime256v1')) {
        return key;
      }
    } catch { /* ignore invalid key material */ }
  }
  return null;
}

export function pushConfiguration(env = process.env) {
  const explicitEnv = typeof env.EVENT_ANNOUNCEMENTS_APP_ENVIRONMENT === 'string'
    ? env.EVENT_ANNOUNCEMENTS_APP_ENVIRONMENT.trim() : '';
  const environmentValid = !explicitEnv || ['development', 'production'].includes(explicitEnv);
  const environment = explicitEnv
    ? (explicitEnv === 'production' ? 'production' : 'development')
    : (env.VERCEL_ENV === 'production' ? 'production' : 'development');
  const rawBundleId = typeof env.APNS_BUNDLE_ID === 'string' ? env.APNS_BUNDLE_ID.trim() : '';
  const candidateBundleId = rawBundleId || DEFAULT_APNS_BUNDLE_ID;
  const bundleIdValid = candidateBundleId.length <= 128 && APNS_BUNDLE_PATTERN.test(candidateBundleId);
  const applicationId = bundleIdValid ? candidateBundleId : '';
  const keyId = typeof env.APNS_KEY_ID === 'string' ? env.APNS_KEY_ID.trim() : '';
  const teamId = typeof env.APNS_TEAM_ID === 'string' ? env.APNS_TEAM_ID.trim() : '';
  const privateKey = parseApnsPrivateKey(env.APNS_PRIVATE_KEY);
  const useSandbox = env.APNS_USE_SANDBOX === 'true';
  const host = useSandbox ? APNS_SANDBOX_HOST : APNS_PRODUCTION_HOST;
  const configured = Boolean(
    environmentValid && bundleIdValid && APNS_ID_PATTERN.test(keyId) &&
    APNS_ID_PATTERN.test(teamId) && privateKey,
  );
  return {
    transport: 'direct_apns',
    environment,
    applicationId,
    bundleId: applicationId,
    keyId: APNS_ID_PATTERN.test(keyId) ? keyId : '',
    teamId: APNS_ID_PATTERN.test(teamId) ? teamId : '',
    privateKey,
    useSandbox,
    host,
    configured,
  };
}
export async function announcementIdentity(req, deps) {
  const session = await (deps.readSession || getSession)(req);
  if (!session?.data || !session.id) throw announcementError(401, 'Authentication required', 'AUTHENTICATION_REQUIRED');
  const context = await (deps.readContext || getTenantContext)(req);
  const tenantId = session.data.tenantId;
  const userId = session.data.tenantUserId || session.data.memberId;
  if (!context?.isAuthenticated || context.tenantMismatch || context.tenantId !== tenantId ||
      !ANNOUNCEMENT_UUID.test(tenantId || '') || !SAFE_ID.test(userId || '')) {
    throw announcementError(403, 'Announcement access denied', 'ANNOUNCEMENTS_FORBIDDEN');
  }
  const member = await (deps.readMember || getSessionMember)(req, session);
  const user = member ? null : await (deps.readUser || getSessionTenantUser)(req, session);
  if (!member && !user) throw announcementError(401, 'Authentication required', 'AUTHENTICATION_REQUIRED');
  const actual = member || user;
  if ((member ? member.tenant_id || member.organization?.tenant_id : user._sessionTenantId || user.tenant_id) !== tenantId ||
      (member && member.id !== session.data.memberId)) {
    throw announcementError(403, 'Announcement access denied', 'ANNOUNCEMENTS_FORBIDDEN');
  }
  let viewer = null;
  try {
    viewer = await (deps.readViewer || conferenceViewer)(req, {
      db: deps.db, readSession: async () => session, readMember: async () => member, readUser: async () => user,
      mobileDestination: null,
    });
  } catch (error) { if (![401, 403].includes(error.status)) throw error; }
  let canSend = false;
  const roleId = context.roleId || member?.role_id;
  if (roleId) {
    const [roleResult, itemResult] = await Promise.all([
      deps.db.from('role').select('id,tenant_id,excluded_features').eq('tenant_id', tenantId).eq('id', roleId).maybeSingle(),
      deps.db.from('role_access_item').select('id,item_key,item_type,parent_id,is_active').eq('item_key', ANNOUNCEMENTS_PERMISSION).maybeSingle(),
    ]);
    if (roleResult.error || itemResult.error) throw unavailable();
    const role = roleResult.data, item = itemResult.data;
    let configured = false;
    if (item?.is_active === true && item.item_type === 'page' && item.parent_id) {
      const parent = await deps.db.from('role_access_item').select('id,item_key,item_type,is_active').eq('id', item.parent_id).maybeSingle();
      if (parent.error) throw unavailable();
      configured = parent.data?.item_key === 'events' && parent.data.item_type === 'module' && parent.data.is_active === true;
    }
    canSend = Boolean(configured && role?.id === roleId && role?.tenant_id === tenantId
      && (role.excluded_features == null || Array.isArray(role.excluded_features))
      && (context.memberExcludedFeatures == null || Array.isArray(context.memberExcludedFeatures))
      && !isResourceExcluded([...(role.excluded_features || []), ...(context.memberExcludedFeatures || [])], ANNOUNCEMENTS_PERMISSION));
  }
  return { scope: { tenantId, userId }, session, memberId: member?.id || null, viewer, canSend,
    sessionHash: hash(session.id), email: viewer?.email || '', publisher: `${member ? 'member' : 'tenant_user'}_${userId}` };
}
export async function announcementRpc(db, action, identity, data = {}) {
  const { data: result, error } = await db.rpc('event_announcement_store', {
    p_action: action, p_tenant: identity.scope.tenantId, p_user: identity.scope.userId,
    p_member: identity.memberId, p_email: identity.email, p_session_hash: identity.sessionHash, p_data: data,
  });
  if (error) {
    if (['PGRST202', '42883', '42P01'].includes(error.code)) {
      throw announcementError(503, 'Event announcements are not installed yet.', 'ANNOUNCEMENTS_NOT_READY');
    }
    if (error.code === 'PT409') throw announcementError(409,
      /Publication ID/.test(error.message || '') ? 'Publication ID was used with different content.' : 'The request changed. Refresh and retry.',
      /Publication ID/.test(error.message || '') ? 'ANNOUNCEMENT_PUBLICATION_CONFLICT' : 'ANNOUNCEMENT_CONFLICT');
    if (error.code === 'P0002') throw announcementError(404, 'Announcement or event not found', 'ANNOUNCEMENT_NOT_FOUND');
    if (error.code === '42501') throw announcementError(403, 'Announcement access denied', 'ANNOUNCEMENTS_FORBIDDEN');
    if (['22023', '23514', '22P02'].includes(error.code)) throw bad();
    throw unavailable();
  }
  return result;
}
function sign(claims, secret) {
  if (!secret) throw unavailable();
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${payload}.${createHmac('sha256', secret).update(`announcement-v1:${payload}`).digest('base64url')}`;
}
function verify(value, secret) {
  if (typeof value !== 'string' || value.length > 2048 || !secret) throw bad('Invalid or expired continuation');
  const [payload, signature, extra] = value.split('.');
  const expected = createHmac('sha256', secret).update(`announcement-v1:${payload}`).digest('base64url');
  if (!payload || !signature || extra || !/^[A-Za-z0-9_-]+$/.test(payload) || !/^[A-Za-z0-9_-]+$/.test(signature) ||
      signature.length !== expected.length ||
      !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) throw bad('Invalid or expired continuation');
  try { return JSON.parse(Buffer.from(payload, 'base64url').toString()); } catch { throw bad(); }
}
export function continuation(claims, identity, kind, env) {
  return sign({ ...claims, kind, scope: identity.scope }, env.SESSION_SECRET);
}
export function readContinuation(value, identity, kind, env, now) {
  const claims = verify(value, env.SESSION_SECRET);
  if (claims.kind !== kind || claims.scope?.tenantId !== identity.scope.tenantId ||
      claims.scope?.userId !== identity.scope.userId || !Number.isFinite(claims.expires) || claims.expires <= now) throw bad('Invalid or expired continuation');
  return claims;
}
export function eventInput(input) {
  if (!['simple', 'complex'].includes(input.eventType) || !ANNOUNCEMENT_UUID.test(input.eventId || '')) throw bad('Choose an event');
  return { eventType: input.eventType, eventId: input.eventId };
}
export const ANNOUNCEMENT_MEDIA_BUCKET = 'private-uploads';
export const ANNOUNCEMENT_MAX_LINKS = 5;
export const ANNOUNCEMENT_MAX_ATTACHMENTS = 5;
export const ANNOUNCEMENT_MAX_COVER_BYTES = 5 * 1024 * 1024;
export const ANNOUNCEMENT_MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;

export const ANNOUNCEMENT_COVER_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);

export const ANNOUNCEMENT_ATTACHMENT_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'text/plain',
  'text/csv',
  'text/calendar',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);

export function sanitizeAnnouncementFileName(name) {
  const base = String(name || 'file').replace(/^.*[/\\]/, '').trim() || 'file';
  return base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_').slice(0, 140) || 'file';
}

export function isValidAnnouncementMediaPath(path, tenantId) {
  if (typeof path !== 'string' || !tenantId) return false;
  const prefix = `${tenantId}/announcement-media/`;
  if (!path.startsWith(prefix) || path.length > 512) return false;
  const rest = path.slice(prefix.length);
  if (!rest || rest.includes('/') || rest.includes('\\') || rest.includes('..') || /[\0-\x1f]/.test(rest)) {
    return false;
  }
  return true;
}

export function validateAnnouncementUploadInput(input) {
  const kind = input?.kind;
  if (kind !== 'cover_image' && kind !== 'attachment') {
    throw bad('Upload kind must be cover_image or attachment');
  }
  const fileName = typeof input?.fileName === 'string' ? input.fileName.trim() : '';
  if (!fileName || fileName.length > 200) throw bad('Valid fileName is required');
  const mimeType = typeof input?.mimeType === 'string' ? input.mimeType.trim().toLowerCase() : '';
  const sizeBytes = Number(input?.sizeBytes);
  const allowedMimes = kind === 'cover_image' ? ANNOUNCEMENT_COVER_MIME_TYPES : ANNOUNCEMENT_ATTACHMENT_MIME_TYPES;
  const maxBytes = kind === 'cover_image' ? ANNOUNCEMENT_MAX_COVER_BYTES : ANNOUNCEMENT_MAX_ATTACHMENT_BYTES;
  if (!allowedMimes.has(mimeType)) {
    throw bad(kind === 'cover_image'
      ? 'Cover image must be a JPEG, PNG, WebP or GIF image'
      : 'Unsupported file type for announcement attachment');
  }
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > maxBytes) {
    throw bad(kind === 'cover_image'
      ? 'Cover image must be 5 MB or smaller'
      : 'Attachment must be 15 MB or smaller');
  }
  return { kind, fileName, mimeType, sizeBytes };
}

export function normalizeAnnouncementCoverImage(raw, tenantId) {
  if (raw == null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw bad('Invalid cover image');
  const bucket = raw.bucket || ANNOUNCEMENT_MEDIA_BUCKET;
  if (bucket !== ANNOUNCEMENT_MEDIA_BUCKET) throw bad('Invalid cover image storage bucket');
  if (!isValidAnnouncementMediaPath(raw.path, tenantId)) throw bad('Invalid cover image storage path');
  const fileName = typeof raw.fileName === 'string' ? raw.fileName.trim() : '';
  const mimeType = typeof raw.mimeType === 'string' ? raw.mimeType.trim().toLowerCase() : '';
  const sizeBytes = Number(raw.sizeBytes);
  if (!fileName || fileName.length > 200 || !ANNOUNCEMENT_COVER_MIME_TYPES.has(mimeType) ||
      !Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > ANNOUNCEMENT_MAX_COVER_BYTES) {
    throw bad('Invalid cover image metadata');
  }
  return { bucket, path: raw.path, fileName, mimeType, sizeBytes };
}

export function normalizeAnnouncementLinks(raw) {
  if (raw == null) return [];
  if (!Array.isArray(raw) || raw.length > ANNOUNCEMENT_MAX_LINKS) {
    throw bad(`You can attach up to ${ANNOUNCEMENT_MAX_LINKS} links`);
  }
  return raw.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw bad('Invalid link attachment');
    const label = typeof item.label === 'string' ? item.label.trim() : '';
    const rawUrl = typeof item.url === 'string' ? item.url.trim() : '';
    if (!label || label.length > 80) throw bad('Each link needs a label (1–80 characters)');
    if (!rawUrl || rawUrl.length > 2000) throw bad('Each link needs a valid http(s) URL');
    let parsed;
    try { parsed = new URL(rawUrl); } catch { throw bad('Each link needs a valid http(s) URL'); }
    if (!['https:', 'http:'].includes(parsed.protocol)) throw bad('Links must start with https:// or http://');
    return { label, url: parsed.toString() };
  });
}

export function normalizeAnnouncementAttachments(raw, tenantId) {
  if (raw == null) return [];
  if (!Array.isArray(raw) || raw.length > ANNOUNCEMENT_MAX_ATTACHMENTS) {
    throw bad(`You can attach up to ${ANNOUNCEMENT_MAX_ATTACHMENTS} files`);
  }
  const seenIds = new Set();
  return raw.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw bad('Invalid file attachment');
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (!ANNOUNCEMENT_UUID.test(id) || seenIds.has(id)) throw bad('Each attachment requires a unique UUID');
    seenIds.add(id);
    const bucket = item.bucket || ANNOUNCEMENT_MEDIA_BUCKET;
    if (bucket !== ANNOUNCEMENT_MEDIA_BUCKET) throw bad('Invalid attachment storage bucket');
    if (!isValidAnnouncementMediaPath(item.path, tenantId)) throw bad('Invalid attachment storage path');
    const fileName = typeof item.fileName === 'string' ? item.fileName.trim() : '';
    const mimeType = typeof item.mimeType === 'string' ? item.mimeType.trim().toLowerCase() : '';
    const sizeBytes = Number(item.sizeBytes);
    if (!fileName || fileName.length > 200 || !ANNOUNCEMENT_ATTACHMENT_MIME_TYPES.has(mimeType) ||
        !Number.isSafeInteger(sizeBytes) || sizeBytes < 1 || sizeBytes > ANNOUNCEMENT_MAX_ATTACHMENT_BYTES) {
      throw bad('Invalid attachment metadata');
    }
    return { id, bucket, path: item.path, fileName, mimeType, sizeBytes };
  });
}

export function publicationInput(input, tenantId = null) {
  const scope = eventInput(input);
  if (typeof input.title !== 'string' || typeof input.body !== 'string' ||
      !input.title.trim() || input.title.trim().length > 160 || !input.body.trim() || input.body.trim().length > 4000 ||
      !ANNOUNCEMENT_UUID.test(input.publicationId || '')) throw bad('Enter a title, message and publication UUID');
  const hasRich = input.coverImage != null || (Array.isArray(input.links) && input.links.length > 0)
    || (Array.isArray(input.attachments) && input.attachments.length > 0);
  if (!hasRich) {
    return { ...scope, title: input.title.trim(), body: input.body.trim(), publicationId: input.publicationId };
  }
  return {
    ...scope,
    title: input.title.trim(),
    body: input.body.trim(),
    publicationId: input.publicationId,
    coverImage: normalizeAnnouncementCoverImage(input.coverImage, tenantId),
    links: normalizeAnnouncementLinks(input.links),
    attachments: normalizeAnnouncementAttachments(input.attachments, tenantId),
  };
}
export async function announcementEvents(db, tenantId) {
  const read = table => conferenceRows(() => db.from(table).select(`id,title,start_date,location${table === 'event' ? ',is_complex,is_sample' : ''}`)
    .eq('tenant_id', tenantId));
  const [simple, complex] = await Promise.all([read('event'), read('complex_event')]);
  return { events: [...simple.filter(e => !e.is_complex).map(({ is_sample, ...e }) => ({ ...e, ...sampleFlag({ is_sample }), type: 'simple' })),
    ...complex.map(e => ({ ...e, type: 'complex' }))] };
}
