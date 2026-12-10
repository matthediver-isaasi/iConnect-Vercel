/**
 * GET / PATCH / DELETE /api/videos/:id
 *
 * - GET: Fetch a single tenant video asset (with optional `?sync=true` status refresh from Mux).
 * - PATCH: Update metadata (title, description, thumbnail_time_seconds, retention hold). Admin only.
 * - DELETE: Safe deletion — blocks deletion (409) if any content reference or active retention hold exists. Admin only.
 */

import { supabase } from '../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../_lib/tenantContext.js';
import {
  deleteTenantVideoAsset,
  serializeVideoAsset,
  syncVideoAssetStatusFromMux,
} from '../_lib/videoAssetService.js';

export async function handleVideoById(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  const resolveContext = dependencies.getTenantContext ?? getTenantContext;
  const checkAdmin = dependencies.hasAdminAccess ?? hasAdminAccess;
  const env = dependencies.env ?? process.env;
  const muxClient = dependencies.muxClient;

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
    if (req.method === 'GET') {
      const { data: asset, error } = await db
        .from('video_asset')
        .select('*')
        .eq('id', videoId)
        .eq('tenant_id', tenantId)
        .maybeSingle();

      if (error) throw error;
      if (!asset || asset.status === 'deleted') {
        return res.status(404).json({ error: 'Video not found' });
      }

      let current = asset;
      if (req.query?.sync === 'true' && (asset.status === 'uploading' || asset.status === 'processing')) {
        current = await syncVideoAssetStatusFromMux(db, asset, { env, muxClient });
      }

      const { data: refs } = await db
        .from('video_asset_reference')
        .select('id, consumer_type, consumer_id, consumer_label, created_at')
        .eq('tenant_id', tenantId)
        .eq('video_asset_id', videoId);

      return res.status(200).json({
        video: serializeVideoAsset(current, { references: refs || [], env }),
      });
    }

    if (req.method === 'PATCH') {
      const isAdmin = await checkAdmin(context);
      if (!isAdmin) {
        return res.status(403).json({ error: 'Administrator access required' });
      }

      const body = req.body || {};
      const updates = { updated_at: new Date().toISOString() };

      if (typeof body.title === 'string') {
        const t = body.title.trim();
        if (!t) return res.status(400).json({ error: 'Title cannot be empty' });
        updates.title = t.slice(0, 240);
      }
      if (typeof body.description === 'string') {
        updates.description = body.description.trim().slice(0, 2000);
      }
      if (body.thumbnail_time_seconds !== undefined) {
        if (body.thumbnail_time_seconds === null) {
          updates.thumbnail_time_seconds = null;
        } else {
          const tSec = Number(body.thumbnail_time_seconds);
          if (!Number.isFinite(tSec) || tSec < 0) {
            return res.status(400).json({ error: 'thumbnail_time_seconds must be a non-negative number' });
          }
          updates.thumbnail_time_seconds = tSec;
        }
      }
      if (typeof body.retention_hold === 'boolean') {
        updates.retention_hold = body.retention_hold;
        if (!body.retention_hold) {
          updates.retention_hold_reason = null;
          updates.retention_hold_until = null;
        }
      }
      if (typeof body.retention_hold_reason === 'string') {
        updates.retention_hold_reason = body.retention_hold_reason.trim().slice(0, 500) || null;
      }
      if (body.retention_hold_until !== undefined) {
        if (body.retention_hold_until === null || body.retention_hold_until === '') {
          updates.retention_hold_until = null;
        } else {
          const parsed = new Date(body.retention_hold_until);
          if (Number.isNaN(parsed.getTime())) {
            return res.status(400).json({ error: 'Invalid retention_hold_until date' });
          }
          updates.retention_hold_until = parsed.toISOString();
        }
      }
      // Allow client upload failure reporting so the UI immediately marks failed & enables retry
      if (body.status === 'failed' && typeof body.error_message === 'string') {
        updates.status = 'failed';
        updates.error_message = body.error_message.trim().slice(0, 1000) || 'Upload failed';
      } else if (body.status === 'processing') {
        updates.status = 'processing';
        updates.error_message = null;
      }

      const { data: updated, error } = await db
        .from('video_asset')
        .update(updates)
        .eq('id', videoId)
        .eq('tenant_id', tenantId)
        .neq('status', 'deleted')
        .select('*')
        .maybeSingle();

      if (error) throw error;
      if (!updated) {
        return res.status(404).json({ error: 'Video not found' });
      }

      const { data: refs } = await db
        .from('video_asset_reference')
        .select('id, consumer_type, consumer_id, consumer_label, created_at')
        .eq('tenant_id', tenantId)
        .eq('video_asset_id', videoId);

      return res.status(200).json({
        video: serializeVideoAsset(updated, { references: refs || [], env }),
      });
    }

    if (req.method === 'DELETE') {
      const isAdmin = await checkAdmin(context);
      if (!isAdmin) {
        return res.status(403).json({ error: 'Administrator access required' });
      }

      const result = await deleteTenantVideoAsset(db, tenantId, videoId, { env, muxClient });
      if (!result.ok) {
        return res.status(result.status).json({
          error: result.error,
          code: result.code,
          references: result.references,
          retention_hold_reason: result.retention_hold_reason,
          retention_hold_until: result.retention_hold_until,
        });
      }

      return res.status(200).json({ success: true, deletedId: result.deletedId });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error(`[${req.method} /api/videos/${videoId}] Error:`, err);
    return res.status(500).json({ error: 'Failed to process video request' });
  }
}

export default async function handler(req, res) {
  return handleVideoById(req, res);
}
