/**
 * GET /api/platform/video-usage
 *
 * Platform-owner-only endpoint returning per-tenant video storage duration,
 * monthly streaming minutes, stored video counts, estimated attributable costs,
 * configurable allowances, active usage warnings, and upload restriction flags.
 */

import { supabase } from '../../../_lib/database.js';
import { getSessionPlatformOwner } from '../../../_lib/platformSession.js';
import { getMuxStatusSummary } from '../../../_lib/muxConfig.js';
import {
  computeTenantVideoMetrics,
  getMonthDateRange,
  normalizeTenantVideoSettings,
} from '../../../_lib/videoUsage.js';

async function fetchAllRows(buildQuery, pageSize = 1000) {
  const rows = [];
  let offset = 0;
  while (true) {
    const { data, error } = await buildQuery().range(offset, offset + pageSize - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    rows.push(...data);
    if (data.length < pageSize) break;
    offset += pageSize;
  }
  return rows;
}

export async function handlePlatformVideoUsage(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  const resolveOwner = dependencies.getSessionPlatformOwner ?? getSessionPlatformOwner;
  const env = dependencies.env ?? process.env;

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const owner = await resolveOwner(req);
  if (!owner) {
    return res.status(401).json({ error: 'Platform owner authentication required' });
  }

  const { month, startDate, endDateExclusive } = getMonthDateRange(req.query?.month);

  try {
    const [tenants, readyAssets, usageRows, settingsRows] = await Promise.all([
      fetchAllRows(() =>
        db.from('tenant').select('id, name, slug, subscription_status').order('name', { ascending: true })
      ),
      fetchAllRows(() =>
        db
          .from('video_asset')
          .select('id, tenant_id, duration_seconds')
          .eq('status', 'ready')
          .is('deleted_at', null)
          .order('id', { ascending: true })
      ),
      fetchAllRows(() =>
        db
          .from('video_usage_daily')
          .select('id, tenant_id, usage_date, streaming_seconds, encoding_seconds, playback_token_count')
          .gte('usage_date', startDate)
          .lt('usage_date', endDateExclusive)
          .order('id', { ascending: true })
      ),
      fetchAllRows(() =>
        db.from('tenant_video_settings').select('*').order('tenant_id', { ascending: true })
      ),
    ]);

    const assetsByTenant = new Map();
    for (const asset of readyAssets) {
      const entry = assetsByTenant.get(asset.tenant_id) || { count: 0, durationSeconds: 0 };
      entry.count += 1;
      entry.durationSeconds += Number(asset.duration_seconds) || 0;
      assetsByTenant.set(asset.tenant_id, entry);
    }

    const usageByTenant = new Map();
    for (const row of usageRows) {
      const entry = usageByTenant.get(row.tenant_id) || {
        streamingSeconds: 0,
        encodingSeconds: 0,
        playbackTokenCount: 0,
      };
      entry.streamingSeconds += Number(row.streaming_seconds) || 0;
      entry.encodingSeconds += Number(row.encoding_seconds) || 0;
      entry.playbackTokenCount += Number(row.playback_token_count) || 0;
      usageByTenant.set(row.tenant_id, entry);
    }

    const settingsByTenant = new Map();
    for (const s of settingsRows) {
      settingsByTenant.set(s.tenant_id, normalizeTenantVideoSettings(s));
    }

    const tenantRows = tenants.map((tenant) => {
      const assetStats = assetsByTenant.get(tenant.id) || { count: 0, durationSeconds: 0 };
      const monthlyUsage = usageByTenant.get(tenant.id) || {
        streamingSeconds: 0,
        encodingSeconds: 0,
        playbackTokenCount: 0,
      };
      const settings = settingsByTenant.get(tenant.id) || normalizeTenantVideoSettings(null);
      const metrics = computeTenantVideoMetrics({
        storedVideoCount: assetStats.count,
        storedDurationSeconds: assetStats.durationSeconds,
        monthlyStreamingSeconds: monthlyUsage.streamingSeconds,
        monthlyEncodingSeconds: monthlyUsage.encodingSeconds,
        settings,
      });

      return {
        tenant_id: tenant.id,
        tenant_name: tenant.name,
        tenant_slug: tenant.slug,
        subscription_status: tenant.subscription_status || null,
        playback_token_count: monthlyUsage.playbackTokenCount,
        ...metrics,
      };
    });

    // Sort highest cost / usage first so platform admins spot heavy tenants immediately
    tenantRows.sort((a, b) => {
      if (b.warnings.length !== a.warnings.length) return b.warnings.length - a.warnings.length;
      if (b.estimated_total_cost_usd !== a.estimated_total_cost_usd) {
        return b.estimated_total_cost_usd - a.estimated_total_cost_usd;
      }
      return (a.tenant_name || '').localeCompare(b.tenant_name || '');
    });

    const summary = tenantRows.reduce(
      (acc, row) => {
        acc.total_stored_videos += row.stored_video_count;
        acc.total_stored_duration_minutes += row.stored_duration_minutes;
        acc.total_monthly_streaming_minutes += row.monthly_streaming_minutes;
        acc.total_monthly_encoding_minutes += row.monthly_encoding_minutes;
        acc.total_estimated_cost_usd += row.estimated_total_cost_usd;
        if (row.warnings.length > 0) acc.tenants_with_warnings += 1;
        if (row.settings.uploads_restricted) acc.tenants_restricted += 1;
        return acc;
      },
      {
        tenant_count: tenantRows.length,
        total_stored_videos: 0,
        total_stored_duration_minutes: 0,
        total_monthly_streaming_minutes: 0,
        total_monthly_encoding_minutes: 0,
        total_estimated_cost_usd: 0,
        tenants_with_warnings: 0,
        tenants_restricted: 0,
      }
    );

    summary.total_stored_duration_minutes = Math.round(summary.total_stored_duration_minutes * 100) / 100;
    summary.total_monthly_streaming_minutes = Math.round(summary.total_monthly_streaming_minutes * 100) / 100;
    summary.total_monthly_encoding_minutes = Math.round(summary.total_monthly_encoding_minutes * 100) / 100;
    summary.total_estimated_cost_usd = Math.round(summary.total_estimated_cost_usd * 10000) / 10000;

    return res.status(200).json({
      month,
      muxStatus: getMuxStatusSummary(env),
      summary,
      tenants: tenantRows,
    });
  } catch (err) {
    console.error('[GET /api/platform/video-usage] Error:', err);
    return res.status(500).json({ error: 'Failed to load platform video usage' });
  }
}

export default async function handler(req, res) {
  return handlePlatformVideoUsage(req, res);
}
