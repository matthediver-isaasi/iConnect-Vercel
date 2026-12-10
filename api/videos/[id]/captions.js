/**
 * GET / POST / DELETE /api/videos/:id/captions
 *
 * Manage caption/subtitle tracks on a tenant-hosted video:
 * - GET: List caption tracks stored on the video asset.
 * - POST: Add or replace a caption track (accepts inline WebVTT `vttContent` or an HTTPS `.vtt` `url`).
 *         When `replaceTrackId` is supplied, deletes the old track on Mux before/after attaching the replacement.
 * - DELETE: Remove a caption track (`?trackId=...`).
 */

import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { addMuxCaptionTrack, deleteMuxCaptionTrack } from '../../_lib/muxService.js';
import { mergeCaptionTrack, removeCaptionTrack } from '../../_lib/muxWebhookProcessor.js';

const MAX_VTT_BYTES = 2 * 1024 * 1024; // 2 MB

function isValidHttpsUrl(value) {
  if (!value || typeof value !== 'string') return false;
  try {
    const u = new URL(value.trim());
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

function validateVttContent(content) {
  if (typeof content !== 'string') return { ok: false, error: 'Caption content must be text' };
  const trimmed = content.trim();
  if (!trimmed) return { ok: false, error: 'Caption content cannot be empty' };
  if (Buffer.byteLength(trimmed, 'utf8') > MAX_VTT_BYTES) {
    return { ok: false, error: 'Caption file exceeds maximum size of 2MB' };
  }
  if (!trimmed.startsWith('WEBVTT')) {
    return { ok: false, error: 'Captions must be valid WebVTT format starting with "WEBVTT"' };
  }
  return { ok: true, content: trimmed };
}

async function uploadVttForMuxIngestion(db, tenantId, videoId, vttContent) {
  const storagePath = `${tenantId}/video-captions/${videoId}/${Date.now()}.vtt`;
  const { error: uploadErr } = await db.storage
    .from('private-uploads')
    .upload(storagePath, Buffer.from(vttContent, 'utf8'), {
      contentType: 'text/vtt; charset=utf-8',
      cacheControl: '300',
      upsert: false,
    });
  if (uploadErr) {
    throw new Error(`Failed to stage caption file: ${uploadErr.message}`);
  }
  const { data: signedData, error: signErr } = await db.storage
    .from('private-uploads')
    .createSignedUrl(storagePath, 900);
  if (signErr || !signedData?.signedUrl) {
    throw new Error(`Failed to sign staged caption URL: ${signErr?.message || 'unknown error'}`);
  }
  return signedData.signedUrl;
}

export async function handleVideoCaptions(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  const resolveContext = dependencies.getTenantContext ?? getTenantContext;
  const checkAdmin = dependencies.hasAdminAccess ?? hasAdminAccess;
  const addTrack = dependencies.addMuxCaptionTrack ?? addMuxCaptionTrack;
  const deleteTrack = dependencies.deleteMuxCaptionTrack ?? deleteMuxCaptionTrack;
  const stageVtt = dependencies.uploadVttForMuxIngestion ?? uploadVttForMuxIngestion;
  const env = dependencies.env ?? process.env;

  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const context = await resolveContext(req);
  if (!context?.isAuthenticated || !context?.tenantId) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const tenantId = context.tenantId;
  const videoId = req.query?.id;
  if (!videoId || typeof videoId !== 'string') {
    return res.status(400).json({ error: 'Video ID is required' });
  }

  try {
    const { data: asset, error: fetchErr } = await db
      .from('video_asset')
      .select('id, tenant_id, mux_asset_id, status, caption_tracks')
      .eq('id', videoId)
      .eq('tenant_id', tenantId)
      .neq('status', 'deleted')
      .is('deleted_at', null)
      .maybeSingle();

    if (fetchErr) throw fetchErr;
    if (!asset) {
      return res.status(404).json({ error: 'Video not found' });
    }

    if (req.method === 'GET') {
      return res.status(200).json({
        videoAssetId: asset.id,
        captionTracks: Array.isArray(asset.caption_tracks) ? asset.caption_tracks : [],
      });
    }

    const isAdmin = await checkAdmin(context);
    if (!isAdmin) {
      return res.status(403).json({ error: 'Administrator access required to manage captions' });
    }

    if (!asset.mux_asset_id || asset.status !== 'ready') {
      return res.status(409).json({ error: 'Captions can only be updated once the video is ready' });
    }

    if (req.method === 'POST') {
      const body = req.body || {};
      const languageCode = typeof body.languageCode === 'string' && /^[a-z]{2}(-[A-Z]{2})?$/.test(body.languageCode.trim())
        ? body.languageCode.trim()
        : 'en';
      const name = typeof body.name === 'string' && body.name.trim()
        ? body.name.trim().slice(0, 120)
        : `Captions (${languageCode})`;
      const replaceTrackId = typeof body.replaceTrackId === 'string' && body.replaceTrackId.trim()
        ? body.replaceTrackId.trim()
        : null;
      const closedCaptions = Boolean(body.closedCaptions);

      let trackUrl = null;
      if (typeof body.vttContent === 'string') {
        const validation = validateVttContent(body.vttContent);
        if (!validation.ok) {
          return res.status(400).json({ error: validation.error });
        }
        trackUrl = await stageVtt(db, tenantId, videoId, validation.content);
      } else if (typeof body.url === 'string' && body.url.trim()) {
        if (!isValidHttpsUrl(body.url)) {
          return res.status(400).json({ error: 'Caption track URL must be a valid HTTPS URL' });
        }
        trackUrl = body.url.trim();
      } else {
        return res.status(400).json({ error: 'Provide either WebVTT caption text or an HTTPS caption URL' });
      }

      // Attach new track first so captions are never lost if creation fails
      const newTrack = await addTrack(
        asset.mux_asset_id,
        { url: trackUrl, languageCode, name, closedCaptions },
        { env }
      );

      let nextTracks = mergeCaptionTrack(asset.caption_tracks, newTrack);

      if (replaceTrackId && replaceTrackId !== newTrack?.mux_track_id) {
        await deleteTrack(asset.mux_asset_id, replaceTrackId, { env });
        nextTracks = removeCaptionTrack(nextTracks, replaceTrackId);
      }

      const { error: updErr } = await db
        .from('video_asset')
        .update({
          caption_tracks: nextTracks,
          updated_at: new Date().toISOString(),
        })
        .eq('id', asset.id)
        .eq('tenant_id', tenantId);

      if (updErr) throw updErr;

      return res.status(200).json({
        videoAssetId: asset.id,
        track: newTrack,
        captionTracks: nextTracks,
      });
    }

    if (req.method === 'DELETE') {
      const trackId = (typeof req.query?.trackId === 'string' && req.query.trackId.trim())
        || (typeof req.body?.trackId === 'string' && req.body.trackId.trim())
        || null;

      if (!trackId) {
        return res.status(400).json({ error: 'trackId is required' });
      }

      await deleteTrack(asset.mux_asset_id, trackId, { env });
      const nextTracks = removeCaptionTrack(asset.caption_tracks, trackId);

      const { error: updErr } = await db
        .from('video_asset')
        .update({
          caption_tracks: nextTracks,
          updated_at: new Date().toISOString(),
        })
        .eq('id', asset.id)
        .eq('tenant_id', tenantId);

      if (updErr) throw updErr;

      return res.status(200).json({
        videoAssetId: asset.id,
        deletedTrackId: trackId,
        captionTracks: nextTracks,
      });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error(`[${req.method} /api/videos/${videoId}/captions] Error:`, err);
    return res.status(500).json({ error: err.message || 'Failed to manage video captions' });
  }
}

export default async function handler(req, res) {
  return handleVideoCaptions(req, res);
}
