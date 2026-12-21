import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import handler from '../mobile/learning/index.js';
import {
  buildSignedHlsUrl,
  getMobileLearningCapabilities,
  getMobileCoursePlayerLesson,
  getMobileVideoPlaybackToken,
} from './mobileLearningService.js';
import { buildLearningPushPayload } from './mobilePushPayloads.js';
import { runMobilePushWorker } from './mobilePushWorker.js';
import { MOBILE_DESTINATIONS } from './mobileNavigation.js';

const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const APNS_TEST_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' });
const ENABLED_ENV = {
  APNS_KEY_ID: 'ABC1234567',
  APNS_TEAM_ID: 'DEF9876543',
  APNS_BUNDLE_ID: 'com.iconnect.mobile',
  APNS_PRIVATE_KEY: APNS_TEST_KEY,
  APNS_USE_SANDBOX: 'true',
  VERCEL_ENV: 'preview',
};

const T = randomUUID();
const M1 = randomUUID();
const M2 = randomUUID();
const R1 = randomUUID();
const C1 = randomUUID();
const L1 = randomUUID();
const A1 = randomUUID();
const COMP1 = randomUUID();
const VID1 = randomUUID();
const TOKEN1 = 'a'.repeat(64);
const TOKEN2 = 'b'.repeat(64);

function makeRes() {
  const headers = {};
  const res = {
    statusCode: 200,
    headers,
    body: null,
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    status(code) { res.statusCode = code; return res; },
    json(payload) { res.body = payload; return res; },
    send(payload) { res.body = payload; return res; },
  };
  return res;
}

function createMockDb(tables = {}, rpcImpl = null) {
  const store = {
    mobile_navigation_config: [],
    role: [],
    member: [],
    video_asset: [],
    mobile_push_preference: [],
    mobile_push_cursor: [],
    mobile_push_delivery: [],
    member_resource_category: [],
    resource_category: [],
    system_settings: [],
    lms_drip_notification_log: [],
    lms_assessment_attempt: [],
    lms_assessment: [],
    lms_course: [],
    lms_lesson: [],
    lms_module: [],
    ...tables,
  };

  function makeQuery(table) {
    const filters = [];
    let pendingInsert = null;
    let pendingUpsert = null;
    let pendingUpdate = null;
    let limitN = null;

    const q = {
      select() { return q; },
      eq(col, val) { filters.push((r) => r[col] === val); return q; },
      neq(col, val) { filters.push((r) => r[col] !== val); return q; },
      is(col, val) { filters.push((r) => (r[col] ?? null) === val); return q; },
      in(col, vals) { filters.push((r) => vals.includes(r[col])); return q; },
      gte(col, val) { filters.push((r) => r[col] && Date.parse(r[col]) >= Date.parse(val)); return q; },
      or() { return q; },
      order() { return q; },
      limit(n) { limitN = n; return q; },
      insert(rows) { pendingInsert = Array.isArray(rows) ? rows : [rows]; return q; },
      upsert(rows, opts = {}) { pendingUpsert = { rows: Array.isArray(rows) ? rows : [rows], onConflict: opts.onConflict || '' }; return q; },
      update(patch) { pendingUpdate = patch; return q; },
      async maybeSingle() {
        const res = await exec();
        return { data: res.data?.[0] ?? null, error: res.error };
      },
      async single() {
        const res = await exec();
        return { data: res.data?.[0] ?? null, error: res.error };
      },
      then(resolve, reject) { return exec().then(resolve, reject); },
    };

    async function exec() {
      if (pendingInsert) {
        const inserted = [];
        for (const raw of pendingInsert) {
          const row = { id: raw.id || randomUUID(), ...raw };
          if (table === 'mobile_push_delivery') {
            const dup = store[table].find(
              (x) => x.tenant_id === row.tenant_id && x.topic === row.topic
                && x.source_id === row.source_id && x.device_id === row.device_id,
            );
            if (dup) return { data: null, error: { code: '23505', message: 'duplicate' } };
          }
          store[table].push(row);
          inserted.push(row);
        }
        return { data: inserted, error: null };
      }
      if (pendingUpsert) {
        const cols = pendingUpsert.onConflict.split(',').map((s) => s.trim()).filter(Boolean);
        const saved = [];
        for (const raw of pendingUpsert.rows) {
          const idx = cols.length > 0
            ? store[table].findIndex((x) => cols.every((c) => x[c] === raw[c]))
            : -1;
          if (idx >= 0) {
            store[table][idx] = { ...store[table][idx], ...raw };
            saved.push(store[table][idx]);
          } else {
            const row = { id: raw.id || randomUUID(), ...raw };
            store[table].push(row);
            saved.push(row);
          }
        }
        return { data: saved, error: null };
      }
      if (pendingUpdate) {
        const matched = (store[table] || []).filter((r) => filters.every((f) => f(r)));
        for (const r of matched) Object.assign(r, pendingUpdate);
        return { data: matched, error: null };
      }
      let rows = (store[table] || []).filter((r) => filters.every((f) => f(r)));
      if (limitN !== null) rows = rows.slice(0, limitN);
      return { data: rows, error: null };
    }
    return q;
  }

  return {
    from: (table) => makeQuery(table),
    rpc: async (name, args) => (rpcImpl ? rpcImpl(name, args) : { data: [], error: null }),
    store,
  };
}

test('learning destination is registered in MOBILE_DESTINATIONS with learner RBAC gates', () => {
  const dest = MOBILE_DESTINATIONS.find((d) => d.key === 'learning');
  assert.ok(dest);
  assert.equal(dest.defaultSection, 'member');
  assert.deepEqual(
    dest.roleManagementGates.map((g) => g.key),
    ['learning.catalogue', 'learning.my-learning'],
  );
});

test('GET /api/mobile/learning enforces auth, destination toggle, RBAC, and returns capabilities with Stripe learning key', async () => {
  const db = createMockDb({
    role: [{ id: R1, tenant_id: T, excluded_features: [], is_admin: false }],
  });
  const baseDeps = {
    db,
    readSession: async () => ({ id: 'sid-1', data: { authMethod: 'bearer', tenantId: T, memberId: M1 } }),
    readMember: async () => ({ id: M1, tenant_id: T, role_id: R1, email: 'learner@example.org', first_name: 'Gina', last_name: 'Black', member_excluded_features: [] }),
    readUser: async () => null,
    getStripeCredentials: async (_tenantId, feature) => {
      assert.equal(feature, 'learning');
      return { is_enabled: true, publishable_key: 'pk_test_123', secret_key: 'sk_test_456', mode: 'test' };
    },
  };

  // Unauthenticated -> 401
  const res401 = makeRes();
  await handler({ method: 'GET', query: { action: 'capabilities' } }, res401, {
    ...baseDeps,
    readSession: async () => null,
  });
  assert.equal(res401.statusCode, 401);

  // Authenticated capabilities -> 200 with Stripe publishableKey
  const resOk = makeRes();
  await handler({ method: 'GET', query: { action: 'capabilities' } }, resOk, baseDeps);
  assert.equal(resOk.statusCode, 200);
  assert.equal(resOk.body.data.learningV1, true);
  assert.equal(resOk.body.data.paidCheckoutMode, 'stripe_payment_sheet');
  assert.equal(resOk.body.data.stripe.configured, true);
  assert.equal(resOk.body.data.stripe.publishableKey, 'pk_test_123');
  assert.equal(resOk.body.data.stripe.mode, 'test');

  // Both learner RBAC features excluded -> 403
  const dbExcluded = createMockDb({
    role: [{ id: R1, tenant_id: T, excluded_features: ['learning.catalogue', 'learning.my-learning'], is_admin: false }],
  });
  const res403 = makeRes();
  await handler({ method: 'GET', query: { action: 'capabilities' } }, res403, { ...baseDeps, db: dbExcluded });
  assert.equal(res403.statusCode, 403);
  assert.equal(res403.body.code, 'MOBILE_LEARNING_ACCESS_FORBIDDEN');
});

test('player-lesson enriches Mux video blocks with ready-to-play signed hlsUrl and video-playback-token returns hlsUrl', async () => {
  const viewer = {
    tenantId: T,
    userId: M1,
    memberId: M1,
    isPrivileged: false,
    canAccessCatalogue: true,
    canAccessMyLearning: true,
    actor: { kind: 'member', id: M1, name: 'Gina Black' },
  };

  const lessonRes = await getMobileCoursePlayerLesson(
    createMockDb(),
    viewer,
    { courseId: C1, lessonId: L1 },
    {
      getCoursePlayerLesson: async () => ({
        ok: true,
        lesson: {
          id: L1,
          title: 'Welcome Video',
          blocks: [
            {
              id: randomUUID(),
              block_type: 'video',
              video_playback: {
                playbackId: 'pb_abc123',
                tokens: { playback: 'jwt.tok.here', thumbnail: 'thumb.tok' },
              },
            },
          ],
        },
      }),
    },
  );
  assert.equal(
    lessonRes.lesson.blocks[0].video_playback.hlsUrl,
    buildSignedHlsUrl('pb_abc123', 'jwt.tok.here'),
  );

  const db = createMockDb({
    video_asset: [
      {
        id: VID1,
        tenant_id: T,
        title: 'Module 1 Intro',
        status: 'ready',
        mux_playback_id: 'pb_xyz789',
        duration_seconds: 120,
        aspect_ratio: '16:9',
        max_stored_resolution: '1080p',
        caption_tracks: [],
        deleted_at: null,
      },
    ],
  });
  const tokenRes = await getMobileVideoPlaybackToken(db, ENABLED_ENV, viewer, { videoId: VID1 }, {
    createSignedPlaybackTokens: (pid) => ({
      playbackId: pid,
      tokens: { playback: 'signed-jwt', thumbnail: 'thumb-jwt', storyboard: 'sb-jwt' },
      expiresAt: '2026-12-21T12:00:00Z',
      ttlSeconds: 3600,
      thumbnailUrl: 'https://image.mux.com/pb_xyz789/thumbnail.jpg?token=thumb-jwt',
    }),
    recordTenantVideoUsageDelta: async () => {},
  });
  assert.equal(tokenRes.hlsUrl, 'https://stream.mux.com/pb_xyz789.m3u8?token=signed-jwt');
  assert.equal(tokenRes.allowDownload, false);
});

test('certificate action returns raw PDF binary or base64 JSON', async () => {
  const db = createMockDb({
    role: [{ id: R1, tenant_id: T, excluded_features: [], is_admin: false }],
  });
  const pdfBytes = Buffer.from('%PDF-1.4 fake cert');
  const deps = {
    db,
    readSession: async () => ({ id: 'sid-1', data: { authMethod: 'bearer', tenantId: T, memberId: M1 } }),
    readMember: async () => ({ id: M1, tenant_id: T, role_id: R1, email: 'learner@example.org', member_excluded_features: [] }),
    readUser: async () => null,
    getIssuedLmsCertificatePdf: async () => ({ ok: true, filename: 'Gina-Certificate.pdf', buffer: pdfBytes }),
  };

  const resPdf = makeRes();
  await handler({ method: 'GET', query: { action: 'certificate', completionId: COMP1 } }, resPdf, deps);
  assert.equal(resPdf.statusCode, 200);
  assert.equal(resPdf.headers['content-type'], 'application/pdf');
  assert.deepEqual(resPdf.body, pdfBytes);

  const resB64 = makeRes();
  await handler({ method: 'GET', query: { action: 'certificate', completionId: COMP1, format: 'base64' } }, resB64, deps);
  assert.equal(resB64.statusCode, 200);
  assert.equal(resB64.body.data.filename, 'Gina-Certificate.pdf');
  assert.equal(resB64.body.data.pdfBase64, pdfBytes.toString('base64'));
});

test('buildLearningPushPayload and runMobilePushWorker dispatch drip unlocks and marked assessments while respecting topics.learning', async () => {
  const DRIP1 = randomUUID();
  const ATT1 = randomUUID();
  const D1 = randomUUID();
  const D2 = randomUUID();
  const past = new Date(Date.now() - 60_000).toISOString();
  const nowIso = new Date().toISOString();

  const dripPayload = buildLearningPushPayload({
    eventType: 'drip_unlock',
    courseId: C1,
    courseTitle: 'Clinical Leadership',
    lessonId: L1,
    targetTitle: 'Week 2: Ethics',
  });
  assert.equal(dripPayload.kind, 'learning');
  assert.equal(dripPayload.eventType, 'drip_unlock');
  assert.equal(dripPayload.courseId, C1);
  assert.equal(dripPayload.lessonId, L1);

  const db = createMockDb({
    role: [{ id: R1, tenant_id: T, excluded_features: [], is_admin: false }],
    member: [
      { id: M1, tenant_id: T, role_id: R1, member_excluded_features: [] },
      { id: M2, tenant_id: T, role_id: R1, member_excluded_features: [] },
    ],
    mobile_push_preference: [
      { tenant_id: T, user_id: M1, all_enabled: true, learning: true },
      { tenant_id: T, user_id: M2, all_enabled: true, learning: false },
    ],
    mobile_push_cursor: [
      { tenant_id: T, source_key: 'inbox_campaign', last_checked_at: past },
      { tenant_id: T, source_key: 'inbox_transactional', last_checked_at: past },
      { tenant_id: T, source_key: 'inbox_project', last_checked_at: past },
      { tenant_id: T, source_key: 'news', last_checked_at: past },
      { tenant_id: T, source_key: 'blogs', last_checked_at: past },
      { tenant_id: T, source_key: 'jobs', last_checked_at: past },
      { tenant_id: T, source_key: 'resources', last_checked_at: past },
      { tenant_id: T, source_key: 'forums', last_checked_at: past },
      { tenant_id: T, source_key: 'learning_drip', last_checked_at: past },
      { tenant_id: T, source_key: 'learning_assessment', last_checked_at: past },
    ],
    lms_course: [{ id: C1, tenant_id: T, title: 'Clinical Leadership' }],
    lms_lesson: [{ id: L1, tenant_id: T, title: 'Week 2: Ethics' }],
    lms_assessment: [{ id: A1, tenant_id: T, course_id: C1, lesson_id: L1, title: 'Final Essay' }],
    lms_drip_notification_log: [
      { id: DRIP1, tenant_id: T, course_id: C1, member_id: M1, target_type: 'lesson', target_id: L1, status: 'sent', sent_at: nowIso },
      { id: randomUUID(), tenant_id: T, course_id: C1, member_id: M2, target_type: 'lesson', target_id: L1, status: 'sent', sent_at: nowIso },
    ],
    lms_assessment_attempt: [
      { id: ATT1, tenant_id: T, assessment_id: A1, member_id: M1, status: 'graded', passed: true, score_percent: 88, marked_at: nowIso },
    ],
  }, async (name) => {
    if (name === 'mobile_push_active_devices') {
      return {
        data: [
          { id: D1, tenant_id: T, user_id: M1, member_id: M1, token: TOKEN1, platform: 'ios' },
          { id: D2, tenant_id: T, user_id: M2, member_id: M2, token: TOKEN2, platform: 'ios' },
        ],
        error: null,
      };
    }
    return { data: [], error: null };
  });

  const sent = [];
  const res = await runMobilePushWorker({
    db,
    env: ENABLED_ENV,
    sendApns: async ({ token, payload }) => {
      sent.push({ token, payload });
      return { status: 200, apnsId: randomUUID(), reason: '' };
    },
  });

  assert.equal(res.sent, 2);
  assert.equal(sent.length, 2);
  assert.ok(sent.every((s) => s.token === TOKEN1 && s.payload.kind === 'learning'));
  assert.deepEqual(
    sent.map((s) => s.payload.eventType).sort(),
    ['assessment_marked', 'drip_unlock'],
  );
});
