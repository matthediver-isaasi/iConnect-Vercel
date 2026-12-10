/**
 * POST / GET /api/videos/:id/playback-token
 *
 * Issues short-lived signed expiring Mux playback, thumbnail, and storyboard tokens
 * ONLY after authenticating and authorising the viewer for the video's tenant.
 * Also increments `playback_token_count` in `video_usage_daily`.
 */

import { supabase } from '../../_lib/database.js';
import { getTenantContext } from '../../_lib/tenantContext.js';
import { createSignedPlaybackTokens } from '../../_lib/muxService.js';
import { getUtcDateString, recordTenantVideoUsageDelta } from '../../_lib/videoUsage.js';

export async function handleVideoPlaybackToken(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  const resolveContext = dependencies.getTenantContext ?? getTenantContext;
  const signTokens = dependencies.createSignedPlaybackTokens ?? createSignedPlaybackTokens;
  const recordDelta = dependencies.recordTenantVideoUsageDelta ?? recordTenantVideoUsageDelta;
  const env = dependencies.env ?? process.env;

  if (req.method !== 'POST' && req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const context = await resolveContext(req);
  if (!context?.isAuthenticated || !context?.tenantId) {
    return res.status(401).json({ error: 'Authentication required to stream hosted videos' });
  }

  const tenantId = context.tenantId;
  const videoId = req.query?.id;
  if (!videoId || typeof videoId !== 'string') {
    return res.status(400).json({ error: 'Video ID is required' });
  }

  try {
    const { data: asset, error } = await db
      .from('video_asset')
      .select('id, tenant_id, title, status, mux_playback_id, duration_seconds, aspect_ratio, max_stored_resolution, thumbnail_time_seconds, caption_tracks')
      .eq('id', videoId)
      .eq('tenant_id', tenantId)
      .neq('status', 'deleted')
      .is('deleted_at', null)
      .maybeSingle();

    if (error) throw error;
    if (!asset) {
      return res.status(404).json({ error: 'Video not found' });
    }

    if (asset.status !== 'ready' || !asset.mux_playback_id) {
      return res.status(409).json({
        error: asset.status === 'failed'
          ? 'Video failed processing and cannot be played'
          : 'Video is still processing and not ready for playback yet',
        status: asset.status,
      });
    }

    const requestedTtl = req.body?.expiresInSeconds ?? req.query?.expiresInSeconds;
    const signed = signTokens(asset.mux_playback_id, {
      expiresInSeconds: requestedTtl ? Number(requestedTtl) : 3600,
      thumbnailTime: asset.thumbnail_time_seconds ?? undefined,
      env,
    });

    // Best-effort usage increment
    await recordDelta(db, tenantId, {
      usageDate: getUtcDateString(),
      playbackTokenDelta: 1,
    }).catch(() => {});

    res.setHeader('Cache-Control', 'private, no-store');

    return res.status(200).json({
      videoAssetId: asset.id,
      title: asset.title || 'Untitled video',
      playbackId: signed.playbackId,
      tokens: signed.tokens,
      expiresAt: signed.expiresAt,
      ttlSeconds: signed.ttlSeconds,
      thumbnailUrl: signed.thumbnailUrl,
      durationSeconds: asset.duration_seconds != null ? Number(asset.duration_seconds) : null,
      aspectRatio: asset.aspect_ratio || null,
      maxStoredResolution: asset.max_stored_resolution || '1080p',
      captionTracks: Array.isArray(asset.caption_tracks) ? asset.caption_tracks : [],
      allowDownload: false,
    });
  } catch (err) {
    if (err?.code === 'MUX_SIGNING_NOT_CONFIGURED') {
      return res.status(503).json({ error: 'Video playback signing is not configured in this environment' });
    }
    console.error(`[${req.method} /api/videos/${videoId}/playback-token] Error:`, err);
    return res.status(500).json({ error: 'Failed to generate playback token' });
  }
}

export default async function handler(req, res) {
  return handleVideoPlaybackToken(req, res);
}
