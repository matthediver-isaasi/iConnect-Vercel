import test from 'node:test';
import assert from 'node:assert/strict';

import { createAnnouncementsHandler } from './eventAnnouncementsApi.js';
import {
  normalizeAnnouncementLinks,
  normalizeAnnouncementCoverImage,
  normalizeAnnouncementAttachments,
  validateAnnouncementUploadInput,
} from './eventAnnouncements.js';

const TENANT_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_TENANT = '99999999-9999-4999-8999-999999999999';
const EVENT_ID = '22222222-2222-4222-8222-222222222222';
const PUB_ID = '33333333-3333-4333-8333-333333333333';
const ANN_ID = '44444444-4444-4444-8444-444444444444';
const ATT_ID = '55555555-5555-4555-8555-555555555555';

function mockRes() {
  const headers = {};
  let statusCode = 200;
  let body = null;
  return {
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    status(c) { statusCode = c; return this; },
    json(p) { body = p; return this; },
    get result() { return { statusCode, headers, body }; },
  };
}

function createFakeDb({ richContentV1 = true } = {}) {
  const announcements = [];
  return {
    announcements,
    storage: {
      from(bucket) {
        return {
          async createSignedUploadUrl(path) {
            return { data: { signedUrl: `https://storage.invalid/upload/${bucket}/${path}`, token: 'tok-1' }, error: null };
          },
          async createSignedUrl(path, ttl, opts = {}) {
            return {
              data: { signedUrl: `https://storage.invalid/signed/${bucket}/${path}?ttl=${ttl}&dl=${opts.download ? 1 : 0}` },
              error: null,
            };
          },
        };
      },
    },
    async rpc(name, params) {
      assert.equal(name, 'event_announcement_store');
      const { p_action: action, p_tenant: tenant, p_data: data } = params;
      if (action === 'ready') {
        return { data: { ready: true, richContentV1, pushWorkerReady: false }, error: null };
      }
      if (action === 'preview') {
        return { data: { eligibleDelegates: 12, optedInDevices: 0, fingerprint: 'aud-fp-1' }, error: null };
      }
      if (action === 'replay') {
        return { data: null, error: null };
      }
      if (action === 'publish') {
        const row = {
          id: ANN_ID,
          tenant_id: tenant,
          eventId: data.eventId,
          eventType: data.eventType,
          eventTitle: 'Spring Meeting',
          title: data.title,
          body: data.body,
          coverImage: data.coverImage ?? null,
          links: data.links ?? [],
          attachments: data.attachments ?? [],
          publishedAt: '2027-01-10T10:00:00.000Z',
          isRead: false,
          counts: { eligibleDelegates: 12, optedInDevices: 0, queued: 0, accepted: 0, failed: 0, unknown: 0, cancelled: 0, read: 0 },
        };
        announcements.push(row);
        return { data: { announcementId: row.id, counts: row.counts, replayed: false }, error: null };
      }
      if (action === 'history') {
        return { data: { items: announcements.filter((a) => a.tenant_id === tenant) }, error: null };
      }
      if (action === 'list') {
        return { data: { items: announcements.filter((a) => a.tenant_id === tenant), unreadCount: announcements.length }, error: null };
      }
      if (action === 'detail') {
        const found = announcements.find((a) => a.id === data.announcementId && a.tenant_id === tenant);
        if (!found) return { data: null, error: { code: 'P0002', message: 'Not found' } };
        return { data: { announcement: found }, error: null };
      }
      return { data: null, error: { code: '22023', message: 'Unknown action' } };
    },
  };
}

const staffIdentity = async () => ({
  scope: { tenantId: TENANT_ID, userId: 'staff-1' },
  session: { id: 'sess-staff', data: { tenantId: TENANT_ID, authMethod: 'cookie' } },
  memberId: null,
  viewer: null,
  canSend: true,
  sessionHash: 'hash-staff',
  email: 'staff@example.org',
  publisher: 'tenant_user_staff-1',
});

const mobileIdentity = async () => ({
  scope: { tenantId: TENANT_ID, userId: 'member-1' },
  session: { id: 'sess-mob', data: { tenantId: TENANT_ID, authMethod: 'bearer' } },
  memberId: 'member-1',
  viewer: { email: 'delegate@example.org' },
  canSend: false,
  sessionHash: 'hash-mob',
  email: 'delegate@example.org',
  publisher: 'member_member-1',
});

const env = { SESSION_SECRET: 'test-secret-key-for-announcements' };

test('rich-content validators block unsafe URLs, cross-tenant storage paths, and oversized files', () => {
  assert.throws(() => normalizeAnnouncementLinks([{ label: 'Bad', url: 'javascript:alert(1)' }]));
  assert.throws(() => normalizeAnnouncementLinks([{ label: '', url: 'https://example.org' }]));
  assert.throws(() => normalizeAnnouncementCoverImage({
    bucket: 'private-uploads',
    path: `${OTHER_TENANT}/announcement-media/hero.jpg`,
    fileName: 'hero.jpg',
    mimeType: 'image/jpeg',
    sizeBytes: 1024,
  }, TENANT_ID));
  assert.throws(() => normalizeAnnouncementAttachments([{
    id: ATT_ID,
    bucket: 'private-uploads',
    path: `${TENANT_ID}/announcement-media/../secret.pdf`,
    fileName: 'secret.pdf',
    mimeType: 'application/pdf',
    sizeBytes: 1024,
  }], TENANT_ID));
  assert.throws(() => validateAnnouncementUploadInput({
    kind: 'cover_image',
    fileName: 'huge.jpg',
    mimeType: 'image/jpeg',
    sizeBytes: 6 * 1024 * 1024,
  }));
  assert.throws(() => validateAnnouncementUploadInput({
    kind: 'attachment',
    fileName: 'evil.exe',
    mimeType: 'application/x-msdownload',
    sizeBytes: 1024,
  }));
});

test('end-to-end rich announcement: prepare-upload -> preview -> publish -> mobile list/detail signed cover -> attachment-download', async () => {
  const db = createFakeDb({ richContentV1: true });
  const staffHandler = createAnnouncementsHandler({ mobile: false, db, env, identity: staffIdentity, checkQuota: false });
  const mobileHandler = createAnnouncementsHandler({
    mobile: true,
    db: {
      ...db,
      from() {
        return {
          select() { return this; },
          eq() { return this; },
          maybeSingle: async () => ({ data: null, error: null }),
        };
      },
    },
    env,
    identity: mobileIdentity,
  });

  // 1. Capabilities expose announcementRichContentV1: true
  const capRes = mockRes();
  await mobileHandler({ method: 'GET', query: { action: 'capabilities' }, headers: {} }, capRes);
  assert.equal(capRes.result.statusCode, 200);
  assert.equal(capRes.result.body.data.announcementRichContentV1, true);

  // 2. Staff prepares cover image and PDF attachment uploads
  const coverPrepRes = mockRes();
  await staffHandler({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: { action: 'prepare-upload', kind: 'cover_image', fileName: 'hero.jpg', mimeType: 'image/jpeg', sizeBytes: 42000 },
  }, coverPrepRes);
  assert.equal(coverPrepRes.result.statusCode, 200);
  const coverMeta = coverPrepRes.result.body.data;
  assert.match(coverMeta.path, new RegExp(`^${TENANT_ID}/announcement-media/`));

  const attPrepRes = mockRes();
  await staffHandler({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: { action: 'prepare-upload', kind: 'attachment', fileName: 'programme.pdf', mimeType: 'application/pdf', sizeBytes: 120000 },
  }, attPrepRes);
  assert.equal(attPrepRes.result.statusCode, 200);
  const attMeta = attPrepRes.result.body.data;

  const richBody = {
    eventType: 'complex',
    eventId: EVENT_ID,
    title: 'Keynote Room Change',
    body: 'Please see the updated floor plan and programme.',
    publicationId: PUB_ID,
    coverImage: { bucket: coverMeta.bucket, path: coverMeta.path, fileName: coverMeta.fileName, mimeType: coverMeta.mimeType, sizeBytes: coverMeta.sizeBytes },
    links: [{ label: 'Live stream', url: 'https://stream.example.org/keynote' }],
    attachments: [{ id: attMeta.id, bucket: attMeta.bucket, path: attMeta.path, fileName: attMeta.fileName, mimeType: attMeta.mimeType, sizeBytes: attMeta.sizeBytes }],
  };

  // 3. Preview audience
  const prevRes = mockRes();
  await staffHandler({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: { action: 'preview', ...richBody },
  }, prevRes);
  assert.equal(prevRes.result.statusCode, 200);
  const { previewKey } = prevRes.result.body.data;

  // 4. Tampering with links after preview fails with 409 stale preview
  const staleRes = mockRes();
  await staffHandler({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: { action: 'publish', ...richBody, links: [{ label: 'Changed', url: 'https://other.example.org' }], previewKey },
  }, staleRes);
  assert.equal(staleRes.result.statusCode, 409);

  // 5. Publish exact previewed content
  const pubRes = mockRes();
  await staffHandler({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: { action: 'publish', ...richBody, previewKey },
  }, pubRes);
  assert.equal(pubRes.result.statusCode, 200);
  assert.equal(pubRes.result.body.data.announcementId, ANN_ID);

  // 6. Mobile list & detail return signed coverImage URL (never raw storage path), links, and metadata-only attachments
  const listRes = mockRes();
  await mobileHandler({ method: 'GET', query: { action: 'list' }, headers: {} }, listRes);
  assert.equal(listRes.result.statusCode, 200);
  const item = listRes.result.body.data.items[0];
  assert.match(item.coverImage.url, /signed\/private-uploads\//);
  assert.equal(item.coverImage.path, undefined);
  assert.equal(item.links[0].label, 'Live stream');
  assert.equal(item.attachments[0].fileName, 'programme.pdf');
  assert.equal(item.attachments[0].path, undefined);

  // 7. Mobile attachment-download returns 60s signed downloadUrl
  const dlRes = mockRes();
  await mobileHandler({
    method: 'GET',
    query: { action: 'attachment-download', announcementId: ANN_ID, attachmentId: attMeta.id },
    headers: {},
  }, dlRes);
  assert.equal(dlRes.result.statusCode, 200);
  assert.equal(dlRes.result.body.data.expiresInSeconds, 60);
  assert.match(dlRes.result.body.data.downloadUrl, /ttl=60&dl=1/);
});

test('capabilities report announcementRichContentV1: false and reject prepare-upload when migration is not installed', async () => {
  const db = createFakeDb({ richContentV1: false });
  const staffHandler = createAnnouncementsHandler({ mobile: false, db, env, identity: staffIdentity, checkQuota: false });

  const capRes = mockRes();
  await staffHandler({ method: 'GET', query: { action: 'capabilities' }, headers: {} }, capRes);
  assert.equal(capRes.result.statusCode, 200);
  assert.equal(capRes.result.body.data.announcementRichContentV1, false);

  const prepRes = mockRes();
  await staffHandler({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: { action: 'prepare-upload', kind: 'cover_image', fileName: 'hero.jpg', mimeType: 'image/jpeg', sizeBytes: 1000 },
  }, prepRes);
  assert.equal(prepRes.result.statusCode, 503);
});
