/**
 * POST /api/videos/:id/usage
 *
 * Records watched streaming seconds reported by the embedded player's watched-segment hook
 * into `video_usage_daily.streaming_seconds`.
 */

import { supabase } from '../../_lib/database.js';
import { getTenantContext } from '../../_lib/tenantContext.js';
import { getUtcDateString, recordTenantVideoUsageDelta } from '../../_lib/videoUsage.js';

const MAX_REPORT_SECONDS = 3600;

export async function handleVideoUsageReport(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  const resolveContext = dependencies.getTenantContext ?? getTenantContext;
  const recordDelta = dependencies.recordTenantVideoUsageDelta ?? recordTenantVideoUsageDelta;

  if (req.method !== 'POST') {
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
  const videoId = req.query?.id;
  if (!videoId || typeof videoId !== 'string') {
    return res.status(400).json({ error: 'Video ID is required' });
  }

  const watchedSeconds = Number(req.body?.watchedSeconds);
  if (!Number.isFinite(watchedSeconds) || watchedSeconds <= 0 || watchedSeconds > MAX_REPORT_SECONDS) {
    return res.status(400).json({
      error: `watchedSeconds must be a number between 0 and ${MAX_REPORT_SECONDS}`,
    });
  }

  try {
    const { data: asset, error } = await db
      .from('video_asset')
      .select('id, tenant_id, status')
      .eq('id', videoId)
      .eq('tenant_id', tenantId)
      .eq('status', 'ready')
      .is('deleted_at', null)
      .maybeSingle();

    if (error) throw error;
    if (!asset) {
      return res.status(404).json({ error: 'Video not found' });
    }

    await recordDelta(db, tenantId, {
      usageDate: getUtcDateString(),
      streamingSeconds: watchedSeconds,
    });

    return res.status(200).json({ recorded: true, watchedSeconds });
  } catch (err) {
    console.error(`[POST /api/videos/${videoId}/usage] Error:`, err);
    return res.status(500).json({ error: 'Failed to record video usage' });
  }
}

export default async function handler(req, res) {
  return handleVideoUsageReport(req, res);
}
