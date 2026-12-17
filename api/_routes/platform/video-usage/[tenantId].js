/**
 * PATCH /api/platform/video-usage/:tenantId
 *
 * Platform-owner-only endpoint to configure a tenant's video storage & monthly streaming
 * allowances, warning threshold percentage, upload restriction toggle/reason, and unit cost rates.
 */

import { supabase } from '../../../_lib/database.js';
import { getSessionPlatformOwner } from '../../../_lib/platformSession.js';
import { getTenantVideoSettings, normalizeTenantVideoSettings } from '../../../_lib/videoUsage.js';

export async function handleUpdateTenantVideoSettings(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  const resolveOwner = dependencies.getSessionPlatformOwner ?? getSessionPlatformOwner;

  if (req.method !== 'PATCH' && req.method !== 'PUT') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const owner = await resolveOwner(req);
  if (!owner) {
    return res.status(401).json({ error: 'Platform owner authentication required' });
  }

  const tenantId = req.query?.tenantId;
  if (!tenantId || typeof tenantId !== 'string') {
    return res.status(400).json({ error: 'tenantId is required' });
  }

  const body = req.body || {};

  try {
    // Verify tenant exists
    const { data: tenant, error: tenantErr } = await db
      .from('tenant')
      .select('id')
      .eq('id', tenantId)
      .maybeSingle();

    if (tenantErr) throw tenantErr;
    if (!tenant) {
      return res.status(404).json({ error: 'Tenant not found' });
    }

    const current = await getTenantVideoSettings(db, tenantId);
    const next = {
      tenant_id: tenantId,
      storage_allowance_minutes: current.storage_allowance_minutes,
      monthly_streaming_allowance_minutes: current.monthly_streaming_allowance_minutes,
      warning_threshold_percent: current.warning_threshold_percent,
      uploads_restricted: current.uploads_restricted,
      restriction_reason: current.restriction_reason,
      max_video_duration_seconds: current.max_video_duration_seconds,
      storage_cost_per_minute_usd: current.storage_cost_per_minute_usd,
      streaming_cost_per_minute_usd: current.streaming_cost_per_minute_usd,
      encoding_cost_per_minute_usd: current.encoding_cost_per_minute_usd,
      updated_by: owner.email || owner.id || 'platform_owner',
      updated_at: new Date().toISOString(),
    };

    if (body.storage_allowance_minutes !== undefined) {
      const n = Number(body.storage_allowance_minutes);
      if (!Number.isInteger(n) || n < 0 || n > 10_000_000) {
        return res.status(400).json({ error: 'storage_allowance_minutes must be a non-negative integer' });
      }
      next.storage_allowance_minutes = n;
    }

    if (body.monthly_streaming_allowance_minutes !== undefined) {
      const n = Number(body.monthly_streaming_allowance_minutes);
      if (!Number.isInteger(n) || n < 0 || n > 100_000_000) {
        return res.status(400).json({ error: 'monthly_streaming_allowance_minutes must be a non-negative integer' });
      }
      next.monthly_streaming_allowance_minutes = n;
    }

    if (body.warning_threshold_percent !== undefined) {
      const n = Number(body.warning_threshold_percent);
      if (!Number.isInteger(n) || n < 1 || n > 100) {
        return res.status(400).json({ error: 'warning_threshold_percent must be an integer between 1 and 100' });
      }
      next.warning_threshold_percent = n;
    }

    if (typeof body.uploads_restricted === 'boolean') {
      next.uploads_restricted = body.uploads_restricted;
      if (!body.uploads_restricted && body.restriction_reason === undefined) {
        next.restriction_reason = null;
      }
    }

    if (body.restriction_reason !== undefined) {
      next.restriction_reason = typeof body.restriction_reason === 'string'
        ? body.restriction_reason.trim().slice(0, 500) || null
        : null;
    }

    if (body.max_video_duration_seconds !== undefined) {
      if (body.max_video_duration_seconds === null || body.max_video_duration_seconds === '') {
        next.max_video_duration_seconds = null;
      } else {
        const n = Number(body.max_video_duration_seconds);
        if (!Number.isInteger(n) || n <= 0) {
          return res.status(400).json({ error: 'max_video_duration_seconds must be a positive integer' });
        }
        next.max_video_duration_seconds = n;
      }
    }

    for (const rateKey of [
      'storage_cost_per_minute_usd',
      'streaming_cost_per_minute_usd',
      'encoding_cost_per_minute_usd',
    ]) {
      if (body[rateKey] !== undefined) {
        const n = Number(body[rateKey]);
        if (!Number.isFinite(n) || n < 0 || n > 100) {
          return res.status(400).json({ error: `${rateKey} must be a non-negative number` });
        }
        next[rateKey] = n;
      }
    }

    const { data: saved, error: upsertErr } = await db
      .from('tenant_video_settings')
      .upsert(next, { onConflict: 'tenant_id' })
      .select('*')
      .single();

    if (upsertErr) throw upsertErr;

    return res.status(200).json({
      tenant_id: tenantId,
      settings: normalizeTenantVideoSettings(saved),
    });
  } catch (err) {
    console.error(`[PATCH /api/platform/video-usage/${tenantId}] Error:`, err);
    return res.status(500).json({ error: 'Failed to update tenant video settings' });
  }
}

export default async function handler(req, res) {
  return handleUpdateTenantVideoSettings(req, res);
}
