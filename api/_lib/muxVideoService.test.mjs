import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  resolveMuxEnvironment,
  getMuxConfig,
  getMuxStatusSummary,
} from './muxConfig.js';
import {
  createSignedPlaybackTokens,
  verifyMuxWebhookSignature,
} from './muxService.js';
import { computeTenantVideoMetrics } from './videoUsage.js';
import { handleMuxWebhook } from '../webhooks/mux.js';
import { handleCreateVideoUploadUrl } from '../videos/upload-url.js';
import { handleVideoById } from '../videos/[id].js';
import { handleVideoPlaybackToken } from '../videos/[id]/playback-token.js';
import { handleVideoCaptions } from '../videos/[id]/captions.js';
import { handlePlatformVideoUsage } from '../_routes/platform/video-usage/index.js';
import { handleUpdateTenantVideoSettings } from '../_routes/platform/video-usage/[tenantId].js';
import { parseExternalVideoUrl } from '../../client/src/lib/videoUtils.js';

function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
    end() {
      return this;
    },
  };
  return res;
}

function signWebhookHeader(rawBody, secret, timestamp = Math.floor(Date.now() / 1000)) {
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest('hex');
  return `t=${timestamp},v1=${sig}`;
}

function createInMemoryDb(seed = {}) {
  const tables = {
    tenant: [...(seed.tenant || [])],
    video_asset: [...(seed.video_asset || [])],
    video_asset_reference: [...(seed.video_asset_reference || [])],
    video_webhook_event: [...(seed.video_webhook_event || [])],
    video_usage_daily: [...(seed.video_usage_daily || [])],
    tenant_video_settings: [...(seed.tenant_video_settings || [])],
  };

  let seq = 1;
  const nextId = () => `00000000-0000-4000-8000-${String(seq++).padStart(12, '0')}`;

  function makeQuery(table) {
    const filters = [];
    let orderSpec = null;
    let rangeSpec = null;
    let op = 'select';
    let payload = null;
    let upsertOpts = null;

    const matchRow = (row) =>
      filters.every((f) => {
        const val = row[f.col];
        if (f.kind === 'eq') return val === f.val;
        if (f.kind === 'neq') return val !== f.val;
        if (f.kind === 'is') return f.val === null ? val === null || val === undefined : val === f.val;
        if (f.kind === 'in') return f.val.includes(val);
        if (f.kind === 'gte') return val >= f.val;
        if (f.kind === 'lt') return val < f.val;
        return true;
      });

    const execute = (singleMode = null) => {
      const list = tables[table];
      if (!list) return { data: null, error: { message: `Unknown table ${table}` } };

      if (op === 'insert') {
        const items = Array.isArray(payload) ? payload : [payload];
        const inserted = items.map((item) => {
          const row = {
            id: item.id || nextId(),
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            caption_tracks: [],
            retention_hold: false,
            encoding_usage_recorded: false,
            deleted_at: null,
            ...item,
          };
          list.push(row);
          return { ...row };
        });
        return singleMode
          ? { data: inserted[0] || null, error: null }
          : { data: inserted, error: null };
      }

      if (op === 'upsert') {
        const items = Array.isArray(payload) ? payload : [payload];
        const conflictCols = (upsertOpts?.onConflict || 'id').split(',').map((s) => s.trim());
        const out = [];
        for (const item of items) {
          const existingIdx = list.findIndex((r) => conflictCols.every((c) => r[c] === item[c]));
          if (existingIdx >= 0) {
            if (upsertOpts?.ignoreDuplicates) {
              continue;
            }
            list[existingIdx] = { ...list[existingIdx], ...item };
            out.push({ ...list[existingIdx] });
          } else {
            const row = { id: item.id || nextId(), ...item };
            list.push(row);
            out.push({ ...row });
          }
        }
        return singleMode ? { data: out[0] || null, error: null } : { data: out, error: null };
      }

      if (op === 'update') {
        const updated = [];
        for (let i = 0; i < list.length; i++) {
          if (matchRow(list[i])) {
            list[i] = { ...list[i], ...payload };
            updated.push({ ...list[i] });
          }
        }
        return singleMode
          ? { data: updated[0] || null, error: null }
          : { data: updated, error: null };
      }

      if (op === 'delete') {
        const kept = [];
        const removed = [];
        for (const row of list) {
          if (matchRow(row)) removed.push(row);
          else kept.push(row);
        }
        tables[table] = kept;
        return { data: removed, error: null };
      }

      // select
      let rows = list.filter(matchRow).map((r) => ({ ...r }));
      if (orderSpec) {
        rows.sort((a, b) => {
          const av = a[orderSpec.col];
          const bv = b[orderSpec.col];
          if (av === bv) return 0;
          return orderSpec.ascending ? (av > bv ? 1 : -1) : av < bv ? 1 : -1;
        });
      }
      const total = rows.length;
      if (rangeSpec) {
        rows = rows.slice(rangeSpec[0], rangeSpec[1] + 1);
      }
      if (singleMode === 'single' || singleMode === 'maybeSingle') {
        return { data: rows[0] || null, error: null };
      }
      return { data: rows, count: total, error: null };
    };

    const builder = {
      select() {
        return builder;
      },
      insert(data) {
        op = 'insert';
        payload = data;
        return builder;
      },
      upsert(data, opts) {
        op = 'upsert';
        payload = data;
        upsertOpts = opts;
        return builder;
      },
      update(data) {
        op = 'update';
        payload = data;
        return builder;
      },
      delete() {
        op = 'delete';
        return builder;
      },
      eq(col, val) {
        filters.push({ kind: 'eq', col, val });
        return builder;
      },
      neq(col, val) {
        filters.push({ kind: 'neq', col, val });
        return builder;
      },
      is(col, val) {
        filters.push({ kind: 'is', col, val });
        return builder;
      },
      in(col, val) {
        filters.push({ kind: 'in', col, val });
        return builder;
      },
      gte(col, val) {
        filters.push({ kind: 'gte', col, val });
        return builder;
      },
      lt(col, val) {
        filters.push({ kind: 'lt', col, val });
        return builder;
      },
      order(col, opts = {}) {
        orderSpec = { col, ascending: opts.ascending !== false };
        return builder;
      },
      range(from, to) {
        rangeSpec = [from, to];
        return builder;
      },
      single() {
        return Promise.resolve(execute('single'));
      },
      maybeSingle() {
        return Promise.resolve(execute('maybeSingle'));
      },
      then(resolve, reject) {
        return Promise.resolve(execute(null)).then(resolve, reject);
      },
    };
    return builder;
  }

  return {
    tables,
    from: (table) => makeQuery(table),
    rpc: async (name, args) => {
      if (name === 'record_video_usage_delta') {
        const list = tables.video_usage_daily;
        let row = list.find(
          (r) => r.tenant_id === args.p_tenant_id && r.usage_date === args.p_usage_date
        );
        if (!row) {
          row = {
            id: nextId(),
            tenant_id: args.p_tenant_id,
            usage_date: args.p_usage_date,
            stored_video_count: 0,
            stored_duration_seconds: 0,
            streaming_seconds: 0,
            encoding_seconds: 0,
            playback_token_count: 0,
          };
          list.push(row);
        }
        row.streaming_seconds += Number(args.p_streaming_seconds) || 0;
        row.encoding_seconds += Number(args.p_encoding_seconds) || 0;
        row.playback_token_count += Number(args.p_playback_token_delta) || 0;
        return { data: row, error: null };
      }
      if (name === 'sync_tenant_video_storage_snapshot') {
        const active = tables.video_asset.filter(
          (a) => a.tenant_id === args.p_tenant_id && a.status === 'ready' && !a.deleted_at
        );
        const list = tables.video_usage_daily;
        let row = list.find(
          (r) => r.tenant_id === args.p_tenant_id && r.usage_date === args.p_usage_date
        );
        if (!row) {
          row = {
            id: nextId(),
            tenant_id: args.p_tenant_id,
            usage_date: args.p_usage_date,
            stored_video_count: 0,
            stored_duration_seconds: 0,
            streaming_seconds: 0,
            encoding_seconds: 0,
            playback_token_count: 0,
          };
          list.push(row);
        }
        row.stored_video_count = active.length;
        row.stored_duration_seconds = active.reduce((s, a) => s + (Number(a.duration_seconds) || 0), 0);
        return { data: row, error: null };
      }
      return { data: null, error: { message: `Unknown rpc ${name}` } };
    },
  };
}

test('muxConfig strictly separates development and production credentials and never leaks secrets', () => {
  const env = {
    NODE_ENV: 'development',
    MUX_DEV_TOKEN_ID: 'dev-token',
    MUX_DEV_TOKEN_SECRET: 'dev-secret',
    MUX_PROD_TOKEN_ID: 'prod-token',
    MUX_PROD_TOKEN_SECRET: 'prod-secret',
    MUX_PROD_WEBHOOK_SECRET: 'prod-wh',
  };

  assert.equal(resolveMuxEnvironment(env), 'development');
  const devCfg = getMuxConfig(env);
  assert.equal(devCfg.tokenId, 'dev-token');
  assert.equal(devCfg.webhookSecret, null);

  const prodEnv = { ...env, NODE_ENV: 'production', VERCEL_ENV: 'production' };
  assert.equal(resolveMuxEnvironment(prodEnv), 'production');
  const prodCfg = getMuxConfig(prodEnv);
  assert.equal(prodCfg.tokenId, 'prod-token');
  assert.equal(prodCfg.webhookSecret, 'prod-wh');

  const summary = getMuxStatusSummary(prodEnv);
  assert.deepEqual(summary, {
    environment: 'production',
    configured: true,
    signingConfigured: false,
    webhookConfigured: true,
  });
  assert.equal('tokenSecret' in summary, false);
});

test('createSignedPlaybackTokens generates verifiable RS256 JWTs for playback, thumbnail, and storyboard', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const env = {
    NODE_ENV: 'development',
    MUX_DEV_SIGNING_KEY_ID: 'key-123',
    MUX_DEV_SIGNING_KEY_PRIVATE_KEY: Buffer.from(privateKey, 'utf8').toString('base64'),
  };

  const now = 1_700_000_000;
  const result = createSignedPlaybackTokens('pb-xyz', {
    expiresInSeconds: 1800,
    thumbnailTime: 12.5,
    nowSeconds: now,
    env,
  });

  assert.equal(result.playbackId, 'pb-xyz');
  assert.equal(result.ttlSeconds, 1800);
  assert.ok(result.thumbnailUrl.includes('image.mux.com/pb-xyz/thumbnail.jpg?token='));

  for (const [kind, expectedAud] of [
    ['playback', 'v'],
    ['thumbnail', 't'],
    ['storyboard', 's'],
  ]) {
    const token = result.tokens[kind];
    const [h, p, s] = token.split('.');
    const header = JSON.parse(Buffer.from(h, 'base64url').toString('utf8'));
    const payload = JSON.parse(Buffer.from(p, 'base64url').toString('utf8'));

    assert.equal(header.alg, 'RS256');
    assert.equal(header.kid, 'key-123');
    assert.equal(payload.sub, 'pb-xyz');
    assert.equal(payload.aud, expectedAud);
    assert.equal(payload.exp, now + 1800);
    if (kind === 'thumbnail') assert.equal(payload.time, 12.5);

    const verified = crypto.verify(
      'RSA-SHA256',
      Buffer.from(`${h}.${p}`, 'utf8'),
      publicKey,
      Buffer.from(s, 'base64url')
    );
    assert.equal(verified, true);
  }
});

test('verifyMuxWebhookSignature enforces HMAC-SHA256 and timestamp replay window', () => {
  const secret = 'whsec_test_12345';
  const body = JSON.stringify({ id: 'evt_1', type: 'video.asset.ready' });
  const now = 1_700_000_500;
  const header = signWebhookHeader(body, secret, now);

  assert.equal(verifyMuxWebhookSignature(body, header, secret, { nowSeconds: now }).valid, true);
  assert.equal(verifyMuxWebhookSignature(body + ' ', header, secret, { nowSeconds: now }).valid, false);
  assert.equal(verifyMuxWebhookSignature(body, header, 'wrong', { nowSeconds: now }).valid, false);
  assert.equal(
    verifyMuxWebhookSignature(body, signWebhookHeader(body, secret, now - 600), secret, {
      nowSeconds: now,
      toleranceSeconds: 300,
    }).reason,
    'timestamp_outside_tolerance'
  );
});

test('Mux webhook endpoint verifies signature, deduplicates idempotently, updates lifecycle and records usage', async () => {
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const assetId = '22222222-2222-4222-8222-222222222222';
  const db = createInMemoryDb({
    video_asset: [
      {
        id: assetId,
        tenant_id: tenantId,
        title: 'Lesson 1',
        status: 'uploading',
        mux_upload_id: 'up_1',
        mux_asset_id: null,
        mux_playback_id: null,
        caption_tracks: [],
        encoding_usage_recorded: false,
        deleted_at: null,
      },
    ],
  });

  const env = { NODE_ENV: 'development', MUX_DEV_WEBHOOK_SECRET: 'wh_secret' };
  const now = 1_700_001_000;

  // 1. Invalid signature rejected with 401
  const badRes = createMockRes();
  await handleMuxWebhook(
    { method: 'POST', rawBody: Buffer.from('{}'), headers: { 'mux-signature': 't=1,v1=deadbeef' } },
    badRes,
    { db, env, nowSeconds: now }
  );
  assert.equal(badRes.statusCode, 401);

  // 2. video.asset.ready transitions to ready and records storage + encoding usage
  const readyEvent = {
    id: 'evt_ready_1',
    type: 'video.asset.ready',
    data: {
      id: 'mux_asset_1',
      upload_id: 'up_1',
      passthrough: JSON.stringify({ t: tenantId, v: assetId }),
      duration: 180.5,
      aspect_ratio: '16:9',
      max_stored_resolution: '1080p',
      playback_ids: [{ id: 'pb_signed_1', policy: 'signed' }],
      tracks: [
        {
          id: 'trk_auto_1',
          type: 'text',
          text_type: 'subtitles',
          text_source: 'generated_vod',
          language_code: 'en',
          name: 'English (auto)',
          status: 'ready',
        },
      ],
    },
  };
  const readyRaw = JSON.stringify(readyEvent);
  const res1 = createMockRes();
  await handleMuxWebhook(
    {
      method: 'POST',
      rawBody: Buffer.from(readyRaw),
      headers: { 'mux-signature': signWebhookHeader(readyRaw, 'wh_secret', now) },
    },
    res1,
    { db, env, nowSeconds: now }
  );
  assert.equal(res1.statusCode, 200);
  assert.equal(res1.body.duplicate, false);
  assert.equal(res1.body.action, 'asset_ready');

  const stored = db.tables.video_asset[0];
  assert.equal(stored.status, 'ready');
  assert.equal(stored.mux_playback_id, 'pb_signed_1');
  assert.equal(stored.duration_seconds, 180.5);
  assert.equal(stored.caption_tracks.length, 1);
  assert.equal(stored.caption_tracks[0].is_auto_generated, true);
  assert.equal(db.tables.video_usage_daily[0].stored_video_count, 1);
  assert.equal(db.tables.video_usage_daily[0].stored_duration_seconds, 180.5);
  assert.equal(db.tables.video_usage_daily[0].encoding_seconds, 180.5);

  // 3. Duplicate delivery is acknowledged without reprocessing or double-counting
  const resDup = createMockRes();
  await handleMuxWebhook(
    {
      method: 'POST',
      rawBody: Buffer.from(readyRaw),
      headers: { 'mux-signature': signWebhookHeader(readyRaw, 'wh_secret', now) },
    },
    resDup,
    { db, env, nowSeconds: now }
  );
  assert.equal(resDup.statusCode, 200);
  assert.equal(resDup.body.duplicate, true);
  assert.equal(db.tables.video_usage_daily[0].encoding_seconds, 180.5);
});

test('Tenant upload URL enforces admin access and upload restrictions, and safe deletion blocks in-use/held assets', async () => {
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const db = createInMemoryDb({
    tenant_video_settings: [
      {
        tenant_id: tenantId,
        uploads_restricted: true,
        restriction_reason: 'Storage quota reached',
      },
    ],
  });

  // Restricted tenant blocked with 403
  const resBlocked = createMockRes();
  await handleCreateVideoUploadUrl(
    { method: 'POST', headers: { origin: 'https://tenant.iconn.app' }, body: { fileName: 'intro.mp4', mimeType: 'video/mp4' } },
    resBlocked,
    {
      db,
      getTenantContext: async () => ({ isAuthenticated: true, tenantId, tenantUserId: 'tu-1' }),
      hasAdminAccess: async () => true,
      createDirectUpload: async () => ({ uploadId: 'up_99', uploadUrl: 'https://storage.googleapis.com/mux' }),
    }
  );
  assert.equal(resBlocked.statusCode, 403);
  assert.equal(resBlocked.body.code, 'VIDEO_UPLOADS_RESTRICTED');

  // Lift restriction and create upload
  db.tables.tenant_video_settings[0].uploads_restricted = false;
  const resOk = createMockRes();
  await handleCreateVideoUploadUrl(
    { method: 'POST', headers: { origin: 'https://tenant.iconn.app' }, body: { fileName: 'intro.mp4', mimeType: 'video/mp4' } },
    resOk,
    {
      db,
      getTenantContext: async () => ({ isAuthenticated: true, tenantId, tenantUserId: 'tu-1' }),
      hasAdminAccess: async () => true,
      createDirectUpload: async () => ({ uploadId: 'up_100', uploadUrl: 'https://storage.googleapis.com/mux-100' }),
    }
  );
  assert.equal(resOk.statusCode, 201);
  const createdId = resOk.body.videoAsset.id;
  assert.equal(resOk.body.uploadUrl, 'https://storage.googleapis.com/mux-100');

  // Add active content reference -> DELETE must return 409 VIDEO_IN_USE
  db.tables.video_asset_reference.push({
    id: 'ref-1',
    tenant_id: tenantId,
    video_asset_id: createdId,
    consumer_type: 'lms_lesson',
    consumer_id: 'lesson-1',
    consumer_label: 'Safety 101 / Lesson 1',
  });

  const resInUse = createMockRes();
  await handleVideoById(
    { method: 'DELETE', query: { id: createdId } },
    resInUse,
    {
      db,
      getTenantContext: async () => ({ isAuthenticated: true, tenantId, tenantUserId: 'tu-1' }),
      hasAdminAccess: async () => true,
    }
  );
  assert.equal(resInUse.statusCode, 409);
  assert.equal(resInUse.body.code, 'VIDEO_IN_USE');

  // Remove reference, add retention hold -> DELETE must return 409 VIDEO_RETENTION_HOLD
  db.tables.video_asset_reference.length = 0;
  db.tables.video_asset[0].retention_hold = true;
  db.tables.video_asset[0].retention_hold_reason = 'Audit hold';

  const resHeld = createMockRes();
  await handleVideoById(
    { method: 'DELETE', query: { id: createdId } },
    resHeld,
    {
      db,
      getTenantContext: async () => ({ isAuthenticated: true, tenantId, tenantUserId: 'tu-1' }),
      hasAdminAccess: async () => true,
    }
  );
  assert.equal(resHeld.statusCode, 409);
  assert.equal(resHeld.body.code, 'VIDEO_RETENTION_HOLD');

  // Clear retention hold -> DELETE succeeds
  db.tables.video_asset[0].retention_hold = false;
  const resDeleted = createMockRes();
  await handleVideoById(
    { method: 'DELETE', query: { id: createdId } },
    resDeleted,
    {
      db,
      getTenantContext: async () => ({ isAuthenticated: true, tenantId, tenantUserId: 'tu-1' }),
      hasAdminAccess: async () => true,
    }
  );
  assert.equal(resDeleted.statusCode, 200);
  assert.equal(db.tables.video_asset[0].status, 'deleted');
});

test('Playback token endpoint enforces tenant auth and captions endpoint replaces WebVTT tracks', async () => {
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const otherTenantId = '99999999-9999-4999-8999-999999999999';
  const videoId = '33333333-3333-4333-8333-333333333333';
  const db = createInMemoryDb({
    video_asset: [
      {
        id: videoId,
        tenant_id: tenantId,
        title: 'Course Intro',
        status: 'ready',
        mux_asset_id: 'mux_a1',
        mux_playback_id: 'pb_a1',
        duration_seconds: 90,
        caption_tracks: [{ id: 'trk_old', mux_track_id: 'trk_old', language_code: 'en', name: 'English (auto)' }],
        deleted_at: null,
      },
    ],
  });

  // Unauthenticated -> 401
  const resUnauth = createMockRes();
  await handleVideoPlaybackToken(
    { method: 'POST', query: { id: videoId } },
    resUnauth,
    { db, getTenantContext: async () => ({ isAuthenticated: false, tenantId: null }) }
  );
  assert.equal(resUnauth.statusCode, 401);

  // Foreign tenant -> 404
  const resForeign = createMockRes();
  await handleVideoPlaybackToken(
    { method: 'POST', query: { id: videoId } },
    resForeign,
    { db, getTenantContext: async () => ({ isAuthenticated: true, tenantId: otherTenantId, memberId: 'm1' }) }
  );
  assert.equal(resForeign.statusCode, 404);

  // Authorised tenant member -> 200 with signed tokens and allowDownload: false
  const resToken = createMockRes();
  await handleVideoPlaybackToken(
    { method: 'POST', query: { id: videoId } },
    resToken,
    {
      db,
      getTenantContext: async () => ({ isAuthenticated: true, tenantId, memberId: 'm1' }),
      createSignedPlaybackTokens: (pb) => ({
        playbackId: pb,
        tokens: { playback: 'jwt_v', thumbnail: 'jwt_t', storyboard: 'jwt_s' },
        expiresAt: '2026-12-10T12:00:00.000Z',
        ttlSeconds: 3600,
        thumbnailUrl: 'https://image.mux.com/pb_a1/thumbnail.jpg?token=jwt_t',
      }),
    }
  );
  assert.equal(resToken.statusCode, 200);
  assert.equal(resToken.body.allowDownload, false);
  assert.equal(resToken.body.tokens.playback, 'jwt_v');

  // Replace captions with WebVTT
  const deletedTracks = [];
  const resCap = createMockRes();
  await handleVideoCaptions(
    {
      method: 'POST',
      query: { id: videoId },
      body: {
        vttContent: 'WEBVTT\n\n00:00:00.000 --> 00:00:03.000\nHello world',
        languageCode: 'en',
        name: 'English (edited)',
        replaceTrackId: 'trk_old',
      },
    },
    resCap,
    {
      db,
      getTenantContext: async () => ({ isAuthenticated: true, tenantId, tenantUserId: 'tu-1' }),
      hasAdminAccess: async () => true,
      uploadVttForMuxIngestion: async () => 'https://example.supabase.co/signed.vtt',
      addMuxCaptionTrack: async () => ({
        id: 'trk_new',
        mux_track_id: 'trk_new',
        language_code: 'en',
        name: 'English (edited)',
        status: 'preparing',
        is_auto_generated: false,
      }),
      deleteMuxCaptionTrack: async (_asset, trackId) => {
        deletedTracks.push(trackId);
      },
    }
  );
  assert.equal(resCap.statusCode, 200);
  assert.deepEqual(deletedTracks, ['trk_old']);
  assert.equal(resCap.body.captionTracks.length, 1);
  assert.equal(resCap.body.captionTracks[0].id, 'trk_new');
});

test('Platform video usage API aggregates per-tenant metrics, costs, warnings, and updates allowances', async () => {
  const tenantId = '11111111-1111-4111-8111-111111111111';
  const db = createInMemoryDb({
    tenant: [{ id: tenantId, name: 'Acme Assoc', slug: 'acme', subscription_status: 'active' }],
    video_asset: [
      { id: 'v1', tenant_id: tenantId, status: 'ready', duration_seconds: 30000, deleted_at: null }, // 500 min
    ],
    video_usage_daily: [
      { id: 'u1', tenant_id: tenantId, usage_date: '2026-12-05', streaming_seconds: 366000, encoding_seconds: 30000, playback_token_count: 42 }, // 6100 min streaming
    ],
    tenant_video_settings: [
      {
        tenant_id: tenantId,
        storage_allowance_minutes: 600,
        monthly_streaming_allowance_minutes: 6000,
        warning_threshold_percent: 80,
        uploads_restricted: false,
      },
    ],
  });

  // Non-platform-owner rejected
  const resUnauth = createMockRes();
  await handlePlatformVideoUsage(
    { method: 'GET', query: { month: '2026-12' } },
    resUnauth,
    { db, getSessionPlatformOwner: async () => null }
  );
  assert.equal(resUnauth.statusCode, 401);

  // Platform owner gets full metrics + storage warning (83.33%) + streaming exceeded (101.67%)
  const resUsage = createMockRes();
  await handlePlatformVideoUsage(
    { method: 'GET', query: { month: '2026-12' } },
    resUsage,
    { db, getSessionPlatformOwner: async () => ({ id: 'owner-1', email: 'owner@iconn.app' }) }
  );
  assert.equal(resUsage.statusCode, 200);
  assert.equal(resUsage.body.summary.total_stored_videos, 1);
  assert.equal(resUsage.body.summary.tenants_with_warnings, 1);
  const row = resUsage.body.tenants[0];
  assert.equal(row.stored_duration_minutes, 500);
  assert.equal(row.monthly_streaming_minutes, 6100);
  assert.ok(row.warnings.some((w) => w.kind === 'storage_warning'));
  assert.ok(row.warnings.some((w) => w.kind === 'streaming_exceeded'));
  assert.ok(row.estimated_total_cost_usd > 0);

  // Update tenant allowances & upload restriction
  const resPatch = createMockRes();
  await handleUpdateTenantVideoSettings(
    {
      method: 'PATCH',
      query: { tenantId },
      body: {
        storage_allowance_minutes: 1200,
        uploads_restricted: true,
        restriction_reason: 'Monthly review',
      },
    },
    resPatch,
    { db, getSessionPlatformOwner: async () => ({ id: 'owner-1', email: 'owner@iconn.app' }) }
  );
  assert.equal(resPatch.statusCode, 200);
  assert.equal(resPatch.body.settings.storage_allowance_minutes, 1200);
  assert.equal(resPatch.body.settings.uploads_restricted, true);
  assert.equal(resPatch.body.settings.restriction_reason, 'Monthly review');
});

test('parseExternalVideoUrl validates YouTube and Vimeo links and rejects unsupported hosts', () => {
  const yt = parseExternalVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(yt?.provider, 'youtube');
  assert.equal(yt?.embedUrl, 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');

  const ytShort = parseExternalVideoUrl('https://youtu.be/dQw4w9WgXcQ');
  assert.equal(ytShort?.videoId, 'dQw4w9WgXcQ');

  const vimeo = parseExternalVideoUrl('https://vimeo.com/123456789');
  assert.equal(vimeo?.provider, 'vimeo');
  assert.equal(vimeo?.embedUrl, 'https://player.vimeo.com/video/123456789');

  assert.equal(parseExternalVideoUrl('http://youtube.com/watch?v=dQw4w9WgXcQ'), null);
  assert.equal(parseExternalVideoUrl('https://evil.example/video.mp4'), null);
});
