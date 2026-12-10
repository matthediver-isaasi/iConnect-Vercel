/**
 * Tenant Video Usage, Allowance Warnings & Attributable Cost Helpers
 */

export const DEFAULT_TENANT_VIDEO_SETTINGS = Object.freeze({
  storage_allowance_minutes: 600,
  monthly_streaming_allowance_minutes: 6000,
  warning_threshold_percent: 80,
  uploads_restricted: false,
  restriction_reason: null,
  max_video_duration_seconds: null,
  storage_cost_per_minute_usd: 0.003,
  streaming_cost_per_minute_usd: 0.0012,
  encoding_cost_per_minute_usd: 0.015,
});

export function normalizeTenantVideoSettings(row) {
  if (!row || typeof row !== 'object') {
    return { ...DEFAULT_TENANT_VIDEO_SETTINGS };
  }
  return {
    storage_allowance_minutes: Number.isFinite(Number(row.storage_allowance_minutes))
      ? Number(row.storage_allowance_minutes)
      : DEFAULT_TENANT_VIDEO_SETTINGS.storage_allowance_minutes,
    monthly_streaming_allowance_minutes: Number.isFinite(Number(row.monthly_streaming_allowance_minutes))
      ? Number(row.monthly_streaming_allowance_minutes)
      : DEFAULT_TENANT_VIDEO_SETTINGS.monthly_streaming_allowance_minutes,
    warning_threshold_percent: Number.isFinite(Number(row.warning_threshold_percent))
      ? Number(row.warning_threshold_percent)
      : DEFAULT_TENANT_VIDEO_SETTINGS.warning_threshold_percent,
    uploads_restricted: Boolean(row.uploads_restricted),
    restriction_reason: row.restriction_reason || null,
    max_video_duration_seconds:
      row.max_video_duration_seconds !== null && row.max_video_duration_seconds !== undefined
        ? Number(row.max_video_duration_seconds)
        : null,
    storage_cost_per_minute_usd: Number.isFinite(Number(row.storage_cost_per_minute_usd))
      ? Number(row.storage_cost_per_minute_usd)
      : DEFAULT_TENANT_VIDEO_SETTINGS.storage_cost_per_minute_usd,
    streaming_cost_per_minute_usd: Number.isFinite(Number(row.streaming_cost_per_minute_usd))
      ? Number(row.streaming_cost_per_minute_usd)
      : DEFAULT_TENANT_VIDEO_SETTINGS.streaming_cost_per_minute_usd,
    encoding_cost_per_minute_usd: Number.isFinite(Number(row.encoding_cost_per_minute_usd))
      ? Number(row.encoding_cost_per_minute_usd)
      : DEFAULT_TENANT_VIDEO_SETTINGS.encoding_cost_per_minute_usd,
    updated_by: row.updated_by || null,
    updated_at: row.updated_at || null,
  };
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function round4(n) {
  return Math.round((Number(n) || 0) * 10000) / 10000;
}

/**
 * Compute per-tenant video metrics, attributable costs, and allowance warnings.
 */
export function computeTenantVideoMetrics({
  storedVideoCount = 0,
  storedDurationSeconds = 0,
  monthlyStreamingSeconds = 0,
  monthlyEncodingSeconds = 0,
  settings = DEFAULT_TENANT_VIDEO_SETTINGS,
}) {
  const s = normalizeTenantVideoSettings(settings);
  const storedMinutes = round2(Math.max(0, Number(storedDurationSeconds) || 0) / 60);
  const streamingMinutes = round2(Math.max(0, Number(monthlyStreamingSeconds) || 0) / 60);
  const encodingMinutes = round2(Math.max(0, Number(monthlyEncodingSeconds) || 0) / 60);

  const estimatedStorageCostUsd = round4(storedMinutes * s.storage_cost_per_minute_usd);
  const estimatedStreamingCostUsd = round4(streamingMinutes * s.streaming_cost_per_minute_usd);
  const estimatedEncodingCostUsd = round4(encodingMinutes * s.encoding_cost_per_minute_usd);
  const estimatedTotalCostUsd = round4(
    estimatedStorageCostUsd + estimatedStreamingCostUsd + estimatedEncodingCostUsd
  );

  const storagePercent = s.storage_allowance_minutes > 0
    ? round2((storedMinutes / s.storage_allowance_minutes) * 100)
    : (storedMinutes > 0 ? 100 : 0);

  const streamingPercent = s.monthly_streaming_allowance_minutes > 0
    ? round2((streamingMinutes / s.monthly_streaming_allowance_minutes) * 100)
    : (streamingMinutes > 0 ? 100 : 0);

  const warnings = [];
  if (s.storage_allowance_minutes > 0 && storagePercent >= 100) {
    warnings.push({
      kind: 'storage_exceeded',
      severity: 'critical',
      percent: storagePercent,
      message: `Storage duration (${storedMinutes} min) exceeded allowance (${s.storage_allowance_minutes} min)`,
    });
  } else if (s.storage_allowance_minutes > 0 && storagePercent >= s.warning_threshold_percent) {
    warnings.push({
      kind: 'storage_warning',
      severity: 'warning',
      percent: storagePercent,
      message: `Storage duration at ${storagePercent}% of ${s.storage_allowance_minutes} min allowance`,
    });
  }

  if (s.monthly_streaming_allowance_minutes > 0 && streamingPercent >= 100) {
    warnings.push({
      kind: 'streaming_exceeded',
      severity: 'critical',
      percent: streamingPercent,
      message: `Monthly streaming (${streamingMinutes} min) exceeded allowance (${s.monthly_streaming_allowance_minutes} min)`,
    });
  } else if (s.monthly_streaming_allowance_minutes > 0 && streamingPercent >= s.warning_threshold_percent) {
    warnings.push({
      kind: 'streaming_warning',
      severity: 'warning',
      percent: streamingPercent,
      message: `Monthly streaming at ${streamingPercent}% of ${s.monthly_streaming_allowance_minutes} min allowance`,
    });
  }

  return {
    stored_video_count: Math.max(0, Math.floor(Number(storedVideoCount) || 0)),
    stored_duration_seconds: Math.max(0, Number(storedDurationSeconds) || 0),
    stored_duration_minutes: storedMinutes,
    monthly_streaming_seconds: Math.max(0, Number(monthlyStreamingSeconds) || 0),
    monthly_streaming_minutes: streamingMinutes,
    monthly_encoding_seconds: Math.max(0, Number(monthlyEncodingSeconds) || 0),
    monthly_encoding_minutes: encodingMinutes,
    storage_usage_percent: storagePercent,
    streaming_usage_percent: streamingPercent,
    estimated_storage_cost_usd: estimatedStorageCostUsd,
    estimated_streaming_cost_usd: estimatedStreamingCostUsd,
    estimated_encoding_cost_usd: estimatedEncodingCostUsd,
    estimated_total_cost_usd: estimatedTotalCostUsd,
    warnings,
    settings: s,
  };
}

export function getUtcDateString(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

export function getMonthDateRange(monthStr, now = new Date()) {
  let year = now.getUTCFullYear();
  let month = now.getUTCMonth() + 1;

  if (typeof monthStr === 'string' && /^\d{4}-\d{2}$/.test(monthStr)) {
    const [y, m] = monthStr.split('-').map(Number);
    if (y >= 2020 && y <= 2100 && m >= 1 && m <= 12) {
      year = y;
      month = m;
    }
  }

  const paddedMonth = String(month).padStart(2, '0');
  const startDate = `${year}-${paddedMonth}-01`;
  const nextMonthDate = new Date(Date.UTC(year, month, 1));
  const endDateExclusive = nextMonthDate.toISOString().slice(0, 10);

  return {
    month: `${year}-${paddedMonth}`,
    startDate,
    endDateExclusive,
  };
}

export async function getTenantVideoSettings(db, tenantId) {
  if (!db || !tenantId) return { ...DEFAULT_TENANT_VIDEO_SETTINGS };
  const { data, error } = await db
    .from('tenant_video_settings')
    .select('*')
    .eq('tenant_id', tenantId)
    .maybeSingle();

  if (error) {
    // Tolerate missing table/row gracefully during rolling deploys
    if (error.code === '42P01' || error.code === 'PGRST205') {
      return { ...DEFAULT_TENANT_VIDEO_SETTINGS };
    }
    throw error;
  }
  return normalizeTenantVideoSettings(data);
}

export async function recordTenantVideoUsageDelta(
  db,
  tenantId,
  { usageDate = getUtcDateString(), streamingSeconds = 0, encodingSeconds = 0, playbackTokenDelta = 0 } = {}
) {
  if (!db || !tenantId) return null;
  if (typeof db.rpc === 'function') {
    const { data, error } = await db.rpc('record_video_usage_delta', {
      p_tenant_id: tenantId,
      p_usage_date: usageDate,
      p_streaming_seconds: Math.max(0, Number(streamingSeconds) || 0),
      p_encoding_seconds: Math.max(0, Number(encodingSeconds) || 0),
      p_playback_token_delta: Math.max(0, Math.floor(Number(playbackTokenDelta) || 0)),
    });
    if (!error) return data;
    console.warn('[videoUsage] record_video_usage_delta RPC failed:', error.message);
  }
  return null;
}

export async function syncTenantVideoStorageUsage(db, tenantId, usageDate = getUtcDateString()) {
  if (!db || !tenantId) return null;
  if (typeof db.rpc === 'function') {
    const { data, error } = await db.rpc('sync_tenant_video_storage_snapshot', {
      p_tenant_id: tenantId,
      p_usage_date: usageDate,
    });
    if (!error) return data;
    console.warn('[videoUsage] sync_tenant_video_storage_snapshot RPC failed:', error.message);
  }
  return null;
}
