/**
 * Idempotent Mux Webhook Event Processor
 *
 * Handles Mux upload, asset, caption track, and error lifecycle events:
 * - video.upload.asset_created
 * - video.upload.errored / video.upload.cancelled / video.upload.timed_out
 * - video.asset.created
 * - video.asset.ready
 * - video.asset.errored
 * - video.asset.track.created / ready / errored / deleted
 * - video.asset.deleted
 */

import {
  extractCaptionTracksFromMuxAsset,
  extractSignedPlaybackId,
  normalizeCaptionTrack,
} from './muxService.js';
import {
  getUtcDateString,
  recordTenantVideoUsageDelta,
  syncTenantVideoStorageUsage,
} from './videoUsage.js';

export function parseMuxPassthrough(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') {
    return {
      tenantId: raw.t || raw.tenant_id || null,
      videoAssetId: raw.v || raw.video_asset_id || null,
      environment: raw.e || raw.environment || null,
    };
  }
  if (typeof raw !== 'string') return {};
  try {
    const parsed = JSON.parse(raw);
    return {
      tenantId: parsed?.t || parsed?.tenant_id || null,
      videoAssetId: parsed?.v || parsed?.video_asset_id || null,
      environment: parsed?.e || parsed?.environment || null,
    };
  } catch {
    return {};
  }
}

export function mergeCaptionTrack(existingTracks, incomingTrack) {
  const normalized = normalizeCaptionTrack(incomingTrack);
  if (!normalized) return Array.isArray(existingTracks) ? existingTracks : [];
  const list = Array.isArray(existingTracks) ? [...existingTracks] : [];
  const idx = list.findIndex((t) => t && (t.mux_track_id === normalized.mux_track_id || t.id === normalized.id));
  if (idx >= 0) {
    list[idx] = { ...list[idx], ...normalized };
  } else {
    list.push(normalized);
  }
  return list;
}

export function removeCaptionTrack(existingTracks, muxTrackId) {
  if (!Array.isArray(existingTracks) || !muxTrackId) return Array.isArray(existingTracks) ? existingTracks : [];
  return existingTracks.filter((t) => t && t.mux_track_id !== muxTrackId && t.id !== muxTrackId);
}

function extractMuxErrorMessage(data, fallback = 'Video processing failed') {
  const msgs = data?.errors?.messages;
  if (Array.isArray(msgs) && msgs.length > 0) {
    return msgs.filter(Boolean).join('; ').slice(0, 1000);
  }
  if (typeof data?.error?.message === 'string' && data.error.message.trim()) {
    return data.error.message.trim().slice(0, 1000);
  }
  if (typeof data?.errors?.type === 'string' && data.errors.type.trim()) {
    return data.errors.type.trim().slice(0, 1000);
  }
  return fallback;
}

async function findVideoAssetForEvent(db, { videoAssetId, tenantId, muxAssetId, muxUploadId }) {
  if (videoAssetId) {
    let q = db.from('video_asset').select('*').eq('id', videoAssetId);
    if (tenantId) q = q.eq('tenant_id', tenantId);
    const { data, error } = await q.maybeSingle();
    if (error) throw error;
    if (data) return data;
  }

  if (muxAssetId) {
    let q = db.from('video_asset').select('*').eq('mux_asset_id', muxAssetId);
    if (tenantId) q = q.eq('tenant_id', tenantId);
    const { data, error } = await q.maybeSingle();
    if (error) throw error;
    if (data) return data;
  }

  if (muxUploadId) {
    let q = db.from('video_asset').select('*').eq('mux_upload_id', muxUploadId);
    if (tenantId) q = q.eq('tenant_id', tenantId);
    const { data, error } = await q.maybeSingle();
    if (error) throw error;
    if (data) return data;
  }

  return null;
}

/**
 * Apply a verified Mux webhook event to the database idempotently.
 */
export async function processMuxWebhookEvent(db, event, { now = new Date() } = {}) {
  const type = event?.type || '';
  const data = event?.data || {};
  const objectInfo = event?.object || {};

  const passthrough = parseMuxPassthrough(data.passthrough || data.new_asset_settings?.passthrough);

  const isUploadEvent = type.startsWith('video.upload.');
  const isTrackEvent = type.startsWith('video.asset.track.');

  const muxUploadId = isUploadEvent ? data.id : (data.upload_id || null);
  const muxAssetId = isUploadEvent
    ? (data.asset_id || null)
    : isTrackEvent
      ? (data.asset_id || (objectInfo.type === 'asset' ? objectInfo.id : null))
      : (data.id || null);

  const asset = await findVideoAssetForEvent(db, {
    videoAssetId: passthrough.videoAssetId,
    tenantId: passthrough.tenantId,
    muxAssetId,
    muxUploadId,
  });

  if (!asset) {
    return {
      handled: false,
      action: 'ignored_unknown_asset',
      videoAssetId: null,
      tenantId: passthrough.tenantId || null,
      detail: `No matching video_asset for ${type} (asset=${muxAssetId || 'none'}, upload=${muxUploadId || 'none'})`,
    };
  }

  const nowIso = now.toISOString();
  const usageDate = getUtcDateString(now);

  // 1. Direct upload created an asset -> transition uploading -> processing
  if (type === 'video.upload.asset_created' || type === 'video.asset.created') {
    const updates = {
      updated_at: nowIso,
    };
    if (muxAssetId && !asset.mux_asset_id) {
      updates.mux_asset_id = muxAssetId;
    }
    // Never downgrade ready or deleted assets on out-of-order delivery
    if (asset.status === 'uploading' || asset.status === 'failed') {
      updates.status = 'processing';
      updates.error_message = null;
    }

    const { error } = await db
      .from('video_asset')
      .update(updates)
      .eq('id', asset.id)
      .eq('tenant_id', asset.tenant_id);
    if (error) throw error;

    return {
      handled: true,
      action: 'asset_processing',
      videoAssetId: asset.id,
      tenantId: asset.tenant_id,
      detail: `Linked asset ${muxAssetId || asset.mux_asset_id} and marked processing`,
    };
  }

  // 2. Upload failed / cancelled / timed out
  if (type === 'video.upload.errored' || type === 'video.upload.cancelled' || type === 'video.upload.timed_out') {
    if (asset.status === 'ready' || asset.status === 'deleted') {
      return {
        handled: true,
        action: 'noop_terminal_state',
        videoAssetId: asset.id,
        tenantId: asset.tenant_id,
        detail: `Asset already in ${asset.status} state`,
      };
    }

    const fallback = type === 'video.upload.timed_out'
      ? 'Upload timed out before completing'
      : type === 'video.upload.cancelled'
        ? 'Upload was cancelled'
        : 'Video upload failed';

    const { error } = await db
      .from('video_asset')
      .update({
        status: 'failed',
        error_message: extractMuxErrorMessage(data, fallback),
        updated_at: nowIso,
      })
      .eq('id', asset.id)
      .eq('tenant_id', asset.tenant_id);
    if (error) throw error;

    return {
      handled: true,
      action: 'upload_failed',
      videoAssetId: asset.id,
      tenantId: asset.tenant_id,
      detail: fallback,
    };
  }

  // 3. Asset ready -> store playback id, duration, resolution, captions, and record usage
  if (type === 'video.asset.ready') {
    if (asset.status === 'deleted') {
      return {
        handled: true,
        action: 'noop_deleted',
        videoAssetId: asset.id,
        tenantId: asset.tenant_id,
        detail: 'Asset is already deleted',
      };
    }

    const { playbackId, policy } = extractSignedPlaybackId(data);
    const durationSeconds = Number.isFinite(Number(data.duration)) ? Number(data.duration) : asset.duration_seconds;
    const incomingTracks = extractCaptionTracksFromMuxAsset(data);
    let mergedTracks = Array.isArray(asset.caption_tracks) ? [...asset.caption_tracks] : [];
    for (const track of incomingTracks) {
      mergedTracks = mergeCaptionTrack(mergedTracks, track);
    }

    const shouldRecordEncoding = !asset.encoding_usage_recorded && Number(durationSeconds) > 0;

    const updates = {
      status: 'ready',
      mux_asset_id: muxAssetId || asset.mux_asset_id,
      mux_playback_id: playbackId || asset.mux_playback_id,
      playback_policy: policy || asset.playback_policy || 'signed',
      duration_seconds: durationSeconds,
      aspect_ratio: data.aspect_ratio || asset.aspect_ratio,
      max_stored_resolution: data.max_stored_resolution || data.resolution_tier || asset.max_stored_resolution,
      max_stored_frame_rate: Number.isFinite(Number(data.max_stored_frame_rate))
        ? Number(data.max_stored_frame_rate)
        : asset.max_stored_frame_rate,
      caption_tracks: mergedTracks,
      error_message: null,
      encoding_usage_recorded: asset.encoding_usage_recorded || shouldRecordEncoding,
      updated_at: nowIso,
    };

    const { error } = await db
      .from('video_asset')
      .update(updates)
      .eq('id', asset.id)
      .eq('tenant_id', asset.tenant_id);
    if (error) throw error;

    if (shouldRecordEncoding) {
      await recordTenantVideoUsageDelta(db, asset.tenant_id, {
        usageDate,
        encodingSeconds: Number(durationSeconds),
      });
    }
    await syncTenantVideoStorageUsage(db, asset.tenant_id, usageDate);

    return {
      handled: true,
      action: 'asset_ready',
      videoAssetId: asset.id,
      tenantId: asset.tenant_id,
      detail: `Asset ready (playbackId=${playbackId || 'none'}, duration=${durationSeconds || 0}s)`,
    };
  }

  // 4. Asset errored
  if (type === 'video.asset.errored') {
    if (asset.status === 'deleted') {
      return {
        handled: true,
        action: 'noop_deleted',
        videoAssetId: asset.id,
        tenantId: asset.tenant_id,
        detail: 'Asset is already deleted',
      };
    }

    const errMsg = extractMuxErrorMessage(data, 'Video encoding failed');
    const { error } = await db
      .from('video_asset')
      .update({
        status: 'failed',
        mux_asset_id: muxAssetId || asset.mux_asset_id,
        error_message: errMsg,
        updated_at: nowIso,
      })
      .eq('id', asset.id)
      .eq('tenant_id', asset.tenant_id);
    if (error) throw error;

    return {
      handled: true,
      action: 'asset_errored',
      videoAssetId: asset.id,
      tenantId: asset.tenant_id,
      detail: errMsg,
    };
  }

  // 5. Caption / subtitle track lifecycle events
  if (
    type === 'video.asset.track.created' ||
    type === 'video.asset.track.ready' ||
    type === 'video.asset.track.errored'
  ) {
    if (data.type && data.type !== 'text') {
      return {
        handled: false,
        action: 'ignored_non_text_track',
        videoAssetId: asset.id,
        tenantId: asset.tenant_id,
        detail: `Ignored track type ${data.type}`,
      };
    }

    const trackStatus = type === 'video.asset.track.ready'
      ? 'ready'
      : type === 'video.asset.track.errored'
        ? 'errored'
        : (data.status || 'preparing');

    const updatedTracks = mergeCaptionTrack(asset.caption_tracks, {
      ...data,
      status: trackStatus,
    });

    const { error } = await db
      .from('video_asset')
      .update({
        caption_tracks: updatedTracks,
        updated_at: nowIso,
      })
      .eq('id', asset.id)
      .eq('tenant_id', asset.tenant_id);
    if (error) throw error;

    return {
      handled: true,
      action: `caption_track_${trackStatus}`,
      videoAssetId: asset.id,
      tenantId: asset.tenant_id,
      detail: `Updated caption track ${data.id || 'unknown'} (${trackStatus})`,
    };
  }

  if (type === 'video.asset.track.deleted') {
    const updatedTracks = removeCaptionTrack(asset.caption_tracks, data.id);
    const { error } = await db
      .from('video_asset')
      .update({
        caption_tracks: updatedTracks,
        updated_at: nowIso,
      })
      .eq('id', asset.id)
      .eq('tenant_id', asset.tenant_id);
    if (error) throw error;

    return {
      handled: true,
      action: 'caption_track_deleted',
      videoAssetId: asset.id,
      tenantId: asset.tenant_id,
      detail: `Removed caption track ${data.id || 'unknown'}`,
    };
  }

  // 6. Asset deleted externally in Mux
  if (type === 'video.asset.deleted') {
    if (asset.status !== 'deleted') {
      const { error } = await db
        .from('video_asset')
        .update({
          status: 'deleted',
          deleted_at: asset.deleted_at || nowIso,
          updated_at: nowIso,
        })
        .eq('id', asset.id)
        .eq('tenant_id', asset.tenant_id);
      // If DB trigger blocks soft-delete because references/retention exist, mark failed/missing instead
      if (error && error.code === 'PT409') {
        await db
          .from('video_asset')
          .update({
            status: 'failed',
            error_message: 'Underlying video asset was deleted remotely while references or retention hold remain active',
            updated_at: nowIso,
          })
          .eq('id', asset.id)
          .eq('tenant_id', asset.tenant_id);
      } else if (error) {
        throw error;
      }
    }
    await syncTenantVideoStorageUsage(db, asset.tenant_id, usageDate);
    return {
      handled: true,
      action: 'asset_deleted',
      videoAssetId: asset.id,
      tenantId: asset.tenant_id,
      detail: 'Processed remote asset deletion',
    };
  }

  return {
    handled: false,
    action: 'ignored_event_type',
    videoAssetId: asset.id,
    tenantId: asset.tenant_id,
    detail: `Unhandled Mux event type: ${type}`,
  };
}
