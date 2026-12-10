/**
 * Platform Mux Video Service
 *
 * Centrally managed server-side Mux client supporting:
 * - Environment-separated credentials (development vs production)
 * - Direct resumable upload URL creation (signed playback, 1080p cap, auto-captions, no downloads)
 * - Asset & upload retrieval and deletion
 * - Caption track management (add, replace, delete)
 * - RS256 signed expiring playback / thumbnail / storyboard tokens
 * - HMAC-SHA256 webhook signature verification with replay protection
 */

import crypto from 'node:crypto';
import Mux from '@mux/mux-node';
import { getMuxConfig, decodeMuxPrivateKey } from './muxConfig.js';

const DEFAULT_PLAYBACK_TOKEN_TTL_SECONDS = 3600;
const MAX_PLAYBACK_TOKEN_TTL_SECONDS = 7200;
const MIN_PLAYBACK_TOKEN_TTL_SECONDS = 60;

const cachedClients = new Map();

export function getMuxClient(env = process.env) {
  const cfg = getMuxConfig(env);
  if (!cfg.configured) {
    const err = new Error(`Video hosting service is not configured for ${cfg.environment}`);
    err.code = 'MUX_NOT_CONFIGURED';
    throw err;
  }
  const cacheKey = `${cfg.environment}:${cfg.tokenId}`;
  if (!cachedClients.has(cacheKey)) {
    cachedClients.set(
      cacheKey,
      new Mux({
        tokenId: cfg.tokenId,
        tokenSecret: cfg.tokenSecret,
        webhookSecret: cfg.webhookSecret || undefined,
        jwtSigningKey: cfg.signingKeyId || undefined,
        jwtPrivateKey: cfg.signingKeyPrivateKey || undefined,
      })
    );
  }
  return cachedClients.get(cacheKey);
}

export function resetMuxClientCache() {
  cachedClients.clear();
}

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input, 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function signMuxJwt({ playbackId, audience, signingKeyId, privateKeyPem, exp, extraClaims = {} }) {
  const header = {
    alg: 'RS256',
    typ: 'JWT',
    kid: signingKeyId,
  };
  const payload = {
    sub: playbackId,
    aud: audience,
    exp,
    ...extraClaims,
  };
  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signingInput = `${encodedHeader}.${encodedPayload}`;

  const signature = crypto.sign('RSA-SHA256', Buffer.from(signingInput, 'utf8'), privateKeyPem);
  return `${signingInput}.${base64UrlEncode(signature)}`;
}

/**
 * Create signed expiring Mux playback, thumbnail, and storyboard JWT tokens.
 */
export function createSignedPlaybackTokens(
  playbackId,
  {
    expiresInSeconds = DEFAULT_PLAYBACK_TOKEN_TTL_SECONDS,
    thumbnailTime,
    nowSeconds = Math.floor(Date.now() / 1000),
    env = process.env,
  } = {}
) {
  if (!playbackId || typeof playbackId !== 'string') {
    throw new Error('playbackId is required');
  }
  const cfg = getMuxConfig(env);
  if (!cfg.signingConfigured) {
    const err = new Error(`Video playback signing keys are not configured for ${cfg.environment}`);
    err.code = 'MUX_SIGNING_NOT_CONFIGURED';
    throw err;
  }

  const clampedTtl = Math.min(
    MAX_PLAYBACK_TOKEN_TTL_SECONDS,
    Math.max(MIN_PLAYBACK_TOKEN_TTL_SECONDS, Math.floor(Number(expiresInSeconds) || DEFAULT_PLAYBACK_TOKEN_TTL_SECONDS))
  );
  const exp = nowSeconds + clampedTtl;
  const privateKeyPem = decodeMuxPrivateKey(cfg.signingKeyPrivateKey);

  const playback = signMuxJwt({
    playbackId,
    audience: 'v',
    signingKeyId: cfg.signingKeyId,
    privateKeyPem,
    exp,
  });

  const thumbnailClaims = {};
  if (thumbnailTime !== undefined && thumbnailTime !== null && Number.isFinite(Number(thumbnailTime))) {
    thumbnailClaims.time = Math.max(0, Number(thumbnailTime));
  }

  const thumbnail = signMuxJwt({
    playbackId,
    audience: 't',
    signingKeyId: cfg.signingKeyId,
    privateKeyPem,
    exp,
    extraClaims: thumbnailClaims,
  });

  const storyboard = signMuxJwt({
    playbackId,
    audience: 's',
    signingKeyId: cfg.signingKeyId,
    privateKeyPem,
    exp,
  });

  const expiresAt = new Date(exp * 1000).toISOString();
  const thumbnailUrl = `https://image.mux.com/${encodeURIComponent(playbackId)}/thumbnail.jpg?token=${encodeURIComponent(thumbnail)}`;

  return {
    playbackId,
    tokens: { playback, thumbnail, storyboard },
    expiresAt,
    ttlSeconds: clampedTtl,
    thumbnailUrl,
  };
}

/**
 * Verify a Mux webhook `mux-signature` header against the raw request body.
 * Format: `t=<unix_timestamp>,v1=<hex_hmac_sha256>[,v1=<hex_hmac_sha256>...]`
 */
export function verifyMuxWebhookSignature(
  rawBody,
  signatureHeader,
  webhookSecret,
  { toleranceSeconds = 300, nowSeconds = Math.floor(Date.now() / 1000) } = {}
) {
  if (!webhookSecret || !signatureHeader || typeof signatureHeader !== 'string') {
    return { valid: false, reason: 'missing_signature_or_secret' };
  }

  const parts = signatureHeader.split(',').map((p) => p.trim()).filter(Boolean);
  let timestamp = null;
  const signatures = [];

  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key === 't') {
      timestamp = val;
    } else if (key === 'v1' && val) {
      signatures.push(val);
    }
  }

  if (!timestamp || signatures.length === 0) {
    return { valid: false, reason: 'malformed_signature_header' };
  }

  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum)) {
    return { valid: false, reason: 'invalid_timestamp' };
  }

  if (toleranceSeconds > 0 && Math.abs(nowSeconds - tsNum) > toleranceSeconds) {
    return { valid: false, reason: 'timestamp_outside_tolerance' };
  }

  const bodyString = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
  const signedPayload = `${timestamp}.${bodyString}`;
  const expectedHex = crypto
    .createHmac('sha256', webhookSecret)
    .update(signedPayload, 'utf8')
    .digest('hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');

  for (const sig of signatures) {
    if (!/^[a-fA-F0-9]+$/.test(sig) || sig.length !== expectedHex.length) {
      continue;
    }
    const providedBuf = Buffer.from(sig, 'hex');
    if (providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      return { valid: true, timestamp: tsNum };
    }
  }

  return { valid: false, reason: 'signature_mismatch' };
}

/**
 * Create a Mux direct resumable upload URL with signed playback, 1080p cap,
 * automatic captions, and no downloadable static renditions.
 */
export async function createDirectUpload(
  {
    tenantId,
    videoAssetId,
    corsOrigin = '*',
    maxResolutionTier = '1080p',
    generateCaptions = true,
    captionLanguageCode = 'en',
    captionTrackName = 'English (auto)',
    timeoutSeconds = 3600,
  },
  { client, env = process.env } = {}
) {
  const cfg = getMuxConfig(env);
  const mux = client || getMuxClient(env);

  const passthrough = JSON.stringify({
    t: tenantId,
    v: videoAssetId,
    e: cfg.environment,
  });

  const newAssetSettings = {
    playback_policy: ['signed'],
    max_resolution_tier: maxResolutionTier,
    video_quality: 'plus',
    passthrough,
    // Never generate MP4 static renditions by default (no download button)
    mp4_support: 'none',
  };

  if (generateCaptions) {
    newAssetSettings.input = [
      {
        generated_subtitles: [
          {
            language_code: captionLanguageCode,
            name: captionTrackName,
          },
        ],
      },
    ];
  }

  const upload = await mux.video.uploads.create({
    cors_origin: corsOrigin || '*',
    timeout: timeoutSeconds,
    new_asset_settings: newAssetSettings,
  });

  return {
    uploadId: upload.id,
    uploadUrl: upload.url,
    status: upload.status,
    environment: cfg.environment,
  };
}

export async function retrieveMuxAsset(muxAssetId, { client, env = process.env } = {}) {
  const mux = client || getMuxClient(env);
  return await mux.video.assets.retrieve(muxAssetId);
}

export async function retrieveMuxUpload(muxUploadId, { client, env = process.env } = {}) {
  const mux = client || getMuxClient(env);
  return await mux.video.uploads.retrieve(muxUploadId);
}

export async function deleteMuxAsset(muxAssetId, { client, env = process.env } = {}) {
  const mux = client || getMuxClient(env);
  try {
    await mux.video.assets.delete(muxAssetId);
    return { deleted: true };
  } catch (err) {
    if (err?.status === 404 || err?.statusCode === 404) {
      return { deleted: true, alreadyGone: true };
    }
    throw err;
  }
}

/**
 * Add a WebVTT caption/subtitle track to a Mux asset.
 */
export async function addMuxCaptionTrack(
  muxAssetId,
  { url, languageCode = 'en', name = 'English', closedCaptions = false },
  { client, env = process.env } = {}
) {
  const mux = client || getMuxClient(env);
  const track = await mux.video.assets.createTrack(muxAssetId, {
    url,
    type: 'text',
    text_type: 'subtitles',
    language_code: languageCode,
    name,
    closed_captions: Boolean(closedCaptions),
  });
  return normalizeCaptionTrack(track);
}

export async function deleteMuxCaptionTrack(muxAssetId, trackId, { client, env = process.env } = {}) {
  const mux = client || getMuxClient(env);
  try {
    await mux.video.assets.deleteTrack(muxAssetId, trackId);
    return { deleted: true };
  } catch (err) {
    if (err?.status === 404 || err?.statusCode === 404) {
      return { deleted: true, alreadyGone: true };
    }
    throw err;
  }
}

/**
 * Normalize a Mux text track object into the schema stored in `video_asset.caption_tracks`.
 */
export function normalizeCaptionTrack(track) {
  if (!track || typeof track !== 'object') return null;
  const muxTrackId = track.id || track.mux_track_id || null;
  if (!muxTrackId) return null;
  const textSource = track.text_source || null;
  return {
    id: muxTrackId,
    mux_track_id: muxTrackId,
    language_code: track.language_code || 'en',
    name: track.name || track.language_code || 'Captions',
    status: track.status || 'preparing',
    text_source: textSource,
    is_auto_generated: textSource === 'generated_vod' || textSource === 'generated_live' || Boolean(track.is_auto_generated),
    closed_captions: Boolean(track.closed_captions),
    updated_at: new Date().toISOString(),
  };
}

export function extractCaptionTracksFromMuxAsset(muxAsset) {
  const tracks = Array.isArray(muxAsset?.tracks) ? muxAsset.tracks : [];
  return tracks
    .filter((t) => t && t.type === 'text')
    .map(normalizeCaptionTrack)
    .filter(Boolean);
}

export function extractSignedPlaybackId(muxAsset) {
  const ids = Array.isArray(muxAsset?.playback_ids) ? muxAsset.playback_ids : [];
  const signed = ids.find((p) => p?.policy === 'signed');
  if (signed?.id) return { playbackId: signed.id, policy: 'signed' };
  const first = ids[0];
  if (first?.id) return { playbackId: first.id, policy: first.policy || 'signed' };
  return { playbackId: null, policy: 'signed' };
}
