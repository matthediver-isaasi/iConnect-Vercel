/**
 * GET / POST / DELETE /api/videos/:id/references
 *
 * Tracks active content references (LMS lessons, CMS pages, event recordings, etc.)
 * pointing to a tenant video asset so safe deletion blocks removing in-use videos.
 */

import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';

export async function handleVideoReferences(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  const resolveContext = dependencies.getTenantContext ?? getTenantContext;
  const checkAdmin = dependencies.hasAdminAccess ?? hasAdminAccess;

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
    const { data: asset, error: assetErr } = await db
      .from('video_asset')
      .select('id, tenant_id, status')
      .eq('id', videoId)
      .eq('tenant_id', tenantId)
      .neq('status', 'deleted')
      .is('deleted_at', null)
      .maybeSingle();

    if (assetErr) throw assetErr;
    if (!asset) {
      return res.status(404).json({ error: 'Video not found' });
    }

    if (req.method === 'GET') {
      const { data: refs, error } = await db
        .from('video_asset_reference')
        .select('id, consumer_type, consumer_id, consumer_label, created_at')
        .eq('tenant_id', tenantId)
        .eq('video_asset_id', videoId)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return res.status(200).json({ references: refs || [] });
    }

    const isAdmin = await checkAdmin(context);
    if (!isAdmin) {
      return res.status(403).json({ error: 'Administrator access required' });
    }

    if (req.method === 'POST') {
      const consumerType = typeof req.body?.consumerType === 'string' ? req.body.consumerType.trim().slice(0, 80) : '';
      const consumerId = typeof req.body?.consumerId === 'string' ? req.body.consumerId.trim().slice(0, 200) : '';
      const consumerLabel = typeof req.body?.consumerLabel === 'string'
        ? req.body.consumerLabel.trim().slice(0, 300) || null
        : null;

      if (!consumerType || !consumerId) {
        return res.status(400).json({ error: 'consumerType and consumerId are required' });
      }

      const { data: ref, error } = await db
        .from('video_asset_reference')
        .upsert(
          {
            tenant_id: tenantId,
            video_asset_id: videoId,
            consumer_type: consumerType,
            consumer_id: consumerId,
            consumer_label: consumerLabel,
          },
          { onConflict: 'tenant_id,video_asset_id,consumer_type,consumer_id' }
        )
        .select('id, consumer_type, consumer_id, consumer_label, created_at')
        .single();

      if (error) throw error;
      return res.status(200).json({ reference: ref });
    }

    if (req.method === 'DELETE') {
      const consumerType = (typeof req.query?.consumerType === 'string' && req.query.consumerType.trim())
        || (typeof req.body?.consumerType === 'string' && req.body.consumerType.trim())
        || '';
      const consumerId = (typeof req.query?.consumerId === 'string' && req.query.consumerId.trim())
        || (typeof req.body?.consumerId === 'string' && req.body.consumerId.trim())
        || '';

      if (!consumerType || !consumerId) {
        return res.status(400).json({ error: 'consumerType and consumerId are required' });
      }

      const { error } = await db
        .from('video_asset_reference')
        .delete()
        .eq('tenant_id', tenantId)
        .eq('video_asset_id', videoId)
        .eq('consumer_type', consumerType)
        .eq('consumer_id', consumerId);

      if (error) throw error;
      return res.status(200).json({ removed: true });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (err) {
    console.error(`[${req.method} /api/videos/${videoId}/references] Error:`, err);
    return res.status(500).json({ error: 'Failed to manage video references' });
  }
}

export default async function handler(req, res) {
  return handleVideoReferences(req, res);
}
