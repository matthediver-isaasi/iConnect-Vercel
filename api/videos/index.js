/**
 * GET /api/videos
 *
 * Lists and searches tenant-scoped hosted videos for the media library picker and admin views.
 * Returns active videos with reference counts, caption tracks, signed thumbnail URLs,
 * and the tenant's current upload policy (restriction status & usage warnings).
 */

import { supabase } from '../_lib/database.js';
import { getTenantContext } from '../_lib/tenantContext.js';
import { getMuxStatusSummary } from '../_lib/muxConfig.js';
import { serializeVideoAsset } from '../_lib/videoAssetService.js';
import {
  computeTenantVideoMetrics,
  getMonthDateRange,
  getTenantVideoSettings,
} from '../_lib/videoUsage.js';

export async function handleListVideos(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  const resolveContext = dependencies.getTenantContext ?? getTenantContext;
  const env = dependencies.env ?? process.env;

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const context = await resolveContext(req);
  if (!context?.isAuthenticated || !context?.tenantId) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const tenantId = context.tenantId;
  const search = typeof req.query?.search === 'string' ? req.query.search.trim() : '';
  const statusFilter = typeof req.query?.status === 'string' ? req.query.status.trim() : '';
  const limit = Math.min(100, Math.max(1, parseInt(req.query?.limit, 10) || 50));
  const offset = Math.max(0, parseInt(req.query?.offset, 10) || 0);

  try {
    let query = db
      .from('video_asset')
      .select('*', { count: 'exact' })
      .eq('tenant_id', tenantId)
      .neq('status', 'deleted')
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (statusFilter && ['uploading', 'processing', 'ready', 'failed'].includes(statusFilter)) {
      query = query.eq('status', statusFilter);
    }

    if (search) {
      const escaped = search.replace(/[%_,()]/g, ' ').trim();
      if (escaped) {
        query = query.or(`title.ilike.%${escaped}%,description.ilike.%${escaped}%,original_filename.ilike.%${escaped}%`);
      }
    }

    const { data: rows, count, error } = await query;
    if (error) throw error;

    const videoIds = (rows || []).map((r) => r.id);
    const refsByAsset = new Map();
    if (videoIds.length > 0) {
      const { data: refs, error: refsErr } = await db
        .from('video_asset_reference')
        .select('id, video_asset_id, consumer_type, consumer_id, consumer_label, created_at')
        .eq('tenant_id', tenantId)
        .in('video_asset_id', videoIds);
      if (refsErr) throw refsErr;
      for (const ref of refs || []) {
        if (!refsByAsset.has(ref.video_asset_id)) refsByAsset.set(ref.video_asset_id, []);
        refsByAsset.get(ref.video_asset_id).push(ref);
      }
    }

    const settings = await getTenantVideoSettings(db, tenantId);
    const muxStatus = getMuxStatusSummary(env);

    // Lightweight current-month usage summary for warning banners
    const { startDate, endDateExclusive } = getMonthDateRange();
    const { data: readyAssets } = await db
      .from('video_asset')
      .select('duration_seconds')
      .eq('tenant_id', tenantId)
      .eq('status', 'ready')
      .is('deleted_at', null);

    const { data: usageRows } = await db
      .from('video_usage_daily')
      .select('streaming_seconds, encoding_seconds')
      .eq('tenant_id', tenantId)
      .gte('usage_date', startDate)
      .lt('usage_date', endDateExclusive);

    const storedDurationSeconds = (readyAssets || []).reduce(
      (sum, r) => sum + (Number(r.duration_seconds) || 0),
      0
    );
    const monthlyStreamingSeconds = (usageRows || []).reduce(
      (sum, r) => sum + (Number(r.streaming_seconds) || 0),
      0
    );
    const monthlyEncodingSeconds = (usageRows || []).reduce(
      (sum, r) => sum + (Number(r.encoding_seconds) || 0),
      0
    );

    const metrics = computeTenantVideoMetrics({
      storedVideoCount: (readyAssets || []).length,
      storedDurationSeconds,
      monthlyStreamingSeconds,
      monthlyEncodingSeconds,
      settings,
    });

    const videos = (rows || []).map((row) =>
      serializeVideoAsset(row, { references: refsByAsset.get(row.id) || [], env })
    );

    return res.status(200).json({
      videos,
      total: count ?? videos.length,
      limit,
      offset,
      uploadPolicy: {
        configured: muxStatus.configured,
        uploadsRestricted: settings.uploads_restricted,
        restrictionReason: settings.restriction_reason,
        warnings: metrics.warnings,
      },
    });
  } catch (err) {
    console.error('[GET /api/videos] Error:', err);
    return res.status(500).json({ error: 'Failed to load videos' });
  }
}

export default async function handler(req, res) {
  return handleListVideos(req, res);
}
