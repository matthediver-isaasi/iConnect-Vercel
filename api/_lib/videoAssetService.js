/**
 * Tenant Video Asset Domain Service
 *
 * Shared logic for tenant-scoped video serialization, Mux status syncing,
 * caption track management, and safe deletion (blocking deletion while
 * active content references or retention holds exist).
 */

import {
  createSignedPlaybackTokens,
  deleteMuxAsset,
  extractCaptionTracksFromMuxAsset,
  extractSignedPlaybackId,
  retrieveMuxAsset,
  retrieveMuxUpload,
} from './muxService.js';
import { getMuxConfig } from './muxConfig.js';
import {
  getUtcDateString,
  recordTenantVideoUsageDelta,
  syncTenantVideoStorageUsage,
} from './videoUsage.js';

export function isRetentionHoldActive(asset, now = new Date()) {
  if (!asset?.retention_hold) return false;
  if (!asset.retention_hold_until) return true;
  const until = new Date(asset.retention_hold_until);
  if (Number.isNaN(until.getTime())) return true;
  return until.getTime() > now.getTime();
}

/**
 * Serialize a `video_asset` row for tenant API responses.
 * Attaches a short-lived signed thumbnail URL when the video is ready and signing is configured.
 * Never exposes internal Mux credentials.
 */
export function serializeVideoAsset(row, { references = [], env = process.env } = {}) {
  if (!row) return null;
  let signedThumbnailUrl = row.thumbnail_url || null;
  if (row.status === 'ready' && row.mux_playback_id) {
    const cfg = getMuxConfig(env);
    if (cfg.signingConfigured) {
      try {
        const signed = createSignedPlaybackTokens(row.mux_playback_id, {
          expiresInSeconds: 3600,
          thumbnailTime: row.thumbnail_time_seconds ?? undefined,
          env,
        });
        signedThumbnailUrl = signed.thumbnailUrl;
      } catch {
        // Leave thumbnail null if signing fails
      }
    }
  }

  return {
    id: row.id,
    tenant_id: row.tenant_id,
    title: row.title || row.original_filename || 'Untitled video',
    description: row.description || '',
    status: row.status,
    error_message: row.error_message || null,
    original_filename: row.original_filename || null,
    mime_type: row.mime_type || null,
    file_size_bytes: row.file_size_bytes != null ? Number(row.file_size_bytes) : null,
    duration_seconds: row.duration_seconds != null ? Number(row.duration_seconds) : null,
    aspect_ratio: row.aspect_ratio || null,
    max_stored_resolution: row.max_stored_resolution || null,
    thumbnail_url: signedThumbnailUrl,
    thumbnail_time_seconds: row.thumbnail_time_seconds != null ? Number(row.thumbnail_time_seconds) : null,
    caption_tracks: Array.isArray(row.caption_tracks) ? row.caption_tracks : [],
    retention_hold: Boolean(row.retention_hold),
    retention_hold_active: isRetentionHoldActive(row),
    retention_hold_reason: row.retention_hold_reason || null,
    retention_hold_until: row.retention_hold_until || null,
    reference_count: Array.isArray(references) ? references.length : 0,
    references: Array.isArray(references)
      ? references.map((r) => ({
          id: r.id,
          consumer_type: r.consumer_type,
          consumer_id: r.consumer_id,
          consumer_label: r.consumer_label || null,
          created_at: r.created_at,
        }))
      : [],
    created_by_name: row.created_by_name || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/**
 * Poll Mux for current upload/asset state when a video is still uploading or processing.
 * Useful when polling from the UI or in dev environments without public webhook delivery.
 */
export async function syncVideoAssetStatusFromMux(
  db,
  asset,
  { env = process.env, muxClient } = {}
) {
  if (!asset || asset.status === 'ready' || asset.status === 'deleted') {
    return asset;
  }
  const cfg = getMuxConfig(env);
  if (!cfg.configured && !muxClient) {
    return asset;
  }

  let muxAssetId = asset.mux_asset_id;
  const nowIso = new Date().toISOString();

  if (!muxAssetId && asset.mux_upload_id) {
    try {
      const upload = await retrieveMuxUpload(asset.mux_upload_id, { client: muxClient, env });
      if (upload?.asset_id) {
        muxAssetId = upload.asset_id;
      } else if (upload?.status === 'errored' || upload?.status === 'cancelled' || upload?.status === 'timed_out') {
        const errMsg = upload?.error?.message || `Upload ${upload.status}`;
        const { data: updated } = await db
          .from('video_asset')
          .update({ status: 'failed', error_message: errMsg, updated_at: nowIso })
          .eq('id', asset.id)
          .eq('tenant_id', asset.tenant_id)
          .select('*')
          .single();
        return updated || { ...asset, status: 'failed', error_message: errMsg };
      }
    } catch (err) {
      console.warn('[videoAssetService] retrieveMuxUpload failed:', err.message);
      return asset;
    }
  }

  if (!muxAssetId) return asset;

  try {
    const muxAsset = await retrieveMuxAsset(muxAssetId, { client: muxClient, env });
    if (!muxAsset) return asset;

    if (muxAsset.status === 'ready') {
      const { playbackId, policy } = extractSignedPlaybackId(muxAsset);
      const durationSeconds = Number.isFinite(Number(muxAsset.duration)) ? Number(muxAsset.duration) : asset.duration_seconds;
      const captionTracks = extractCaptionTracksFromMuxAsset(muxAsset);
      const shouldRecordEncoding = !asset.encoding_usage_recorded && Number(durationSeconds) > 0;

      const { data: updated, error } = await db
        .from('video_asset')
        .update({
          status: 'ready',
          mux_asset_id: muxAssetId,
          mux_playback_id: playbackId || asset.mux_playback_id,
          playback_policy: policy || 'signed',
          duration_seconds: durationSeconds,
          aspect_ratio: muxAsset.aspect_ratio || asset.aspect_ratio,
          max_stored_resolution: muxAsset.max_stored_resolution || muxAsset.resolution_tier || asset.max_stored_resolution,
          max_stored_frame_rate: Number.isFinite(Number(muxAsset.max_stored_frame_rate))
            ? Number(muxAsset.max_stored_frame_rate)
            : asset.max_stored_frame_rate,
          caption_tracks: captionTracks.length > 0 ? captionTracks : asset.caption_tracks,
          error_message: null,
          encoding_usage_recorded: asset.encoding_usage_recorded || shouldRecordEncoding,
          updated_at: nowIso,
        })
        .eq('id', asset.id)
        .eq('tenant_id', asset.tenant_id)
        .select('*')
        .single();

      if (!error && updated) {
        const usageDate = getUtcDateString();
        if (shouldRecordEncoding) {
          await recordTenantVideoUsageDelta(db, asset.tenant_id, {
            usageDate,
            encodingSeconds: Number(durationSeconds),
          });
        }
        await syncTenantVideoStorageUsage(db, asset.tenant_id, usageDate);
        return updated;
      }
    } else if (muxAsset.status === 'errored') {
      const errMsg = Array.isArray(muxAsset.errors?.messages)
        ? muxAsset.errors.messages.join('; ')
        : 'Video encoding failed';
      const { data: updated } = await db
        .from('video_asset')
        .update({
          status: 'failed',
          mux_asset_id: muxAssetId,
          error_message: errMsg,
          updated_at: nowIso,
        })
        .eq('id', asset.id)
        .eq('tenant_id', asset.tenant_id)
        .select('*')
        .single();
      return updated || asset;
    } else if (asset.status === 'uploading' || !asset.mux_asset_id) {
      const { data: updated } = await db
        .from('video_asset')
        .update({
          status: 'processing',
          mux_asset_id: muxAssetId,
          updated_at: nowIso,
        })
        .eq('id', asset.id)
        .eq('tenant_id', asset.tenant_id)
        .select('*')
        .single();
      return updated || asset;
    }
  } catch (err) {
    console.warn('[videoAssetService] retrieveMuxAsset failed:', err.message);
  }

  return asset;
}

/**
 * Safely delete a tenant video asset.
 * Blocks deletion (409) if any active content reference or active retention hold exists.
 * Only deletes the underlying Mux asset after safety checks pass.
 */
export async function deleteTenantVideoAsset(
  db,
  tenantId,
  videoAssetId,
  { env = process.env, muxClient, now = new Date() } = {}
) {
  const { data: asset, error: fetchErr } = await db
    .from('video_asset')
    .select('*')
    .eq('id', videoAssetId)
    .eq('tenant_id', tenantId)
    .maybeSingle();

  if (fetchErr) throw fetchErr;
  if (!asset || asset.status === 'deleted') {
    return { ok: false, status: 404, code: 'NOT_FOUND', error: 'Video not found' };
  }

  if (isRetentionHoldActive(asset, now)) {
    return {
      ok: false,
      status: 409,
      code: 'VIDEO_RETENTION_HOLD',
      error: 'Cannot delete video while a retention hold is active',
      retention_hold_reason: asset.retention_hold_reason || null,
      retention_hold_until: asset.retention_hold_until || null,
    };
  }

  const { data: refs, error: refsErr } = await db
    .from('video_asset_reference')
    .select('id, consumer_type, consumer_id, consumer_label, created_at')
    .eq('tenant_id', tenantId)
    .eq('video_asset_id', videoAssetId);

  if (refsErr) throw refsErr;
  if (Array.isArray(refs) && refs.length > 0) {
    return {
      ok: false,
      status: 409,
      code: 'VIDEO_IN_USE',
      error: `Cannot delete video while it is referenced by ${refs.length} active item(s)`,
      references: refs,
    };
  }

  // Mark deleted in database first (DB trigger also enforces reference & retention hold atomically)
  const nowIso = now.toISOString();
  const { error: updateErr } = await db
    .from('video_asset')
    .update({
      status: 'deleted',
      deleted_at: nowIso,
      updated_at: nowIso,
    })
    .eq('id', videoAssetId)
    .eq('tenant_id', tenantId);

  if (updateErr) {
    if (updateErr.code === 'PT409') {
      return {
        ok: false,
        status: 409,
        code: 'VIDEO_PROTECTED',
        error: updateErr.message || 'Video cannot be deleted while protected',
      };
    }
    throw updateErr;
  }

  // Now safely delete in Mux
  if (asset.mux_asset_id) {
    const cfg = getMuxConfig(env);
    if (cfg.configured || muxClient) {
      try {
        await deleteMuxAsset(asset.mux_asset_id, { client: muxClient, env });
      } catch (muxErr) {
        console.error('[videoAssetService] Mux remote deletion failed (DB already marked deleted):', muxErr.message);
      }
    }
  }

  await syncTenantVideoStorageUsage(db, tenantId, getUtcDateString(now));

  return { ok: true, status: 200, deletedId: videoAssetId };
}
