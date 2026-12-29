import { packageGated } from '../_lib/packageGate.js';
import { supabase } from '../_lib/database.js';
import { getTenantContext, hasFeatureAccess } from '../_lib/tenantContext.js';
import { reindexMemberContentEntitySafe } from '../_lib/memberContentReindexHook.js';

async function handler(req, res) {
  if (!supabase) return res.status(503).json({ error: 'Database not configured' });
  const { id } = req.query;
  if (!id || typeof id !== 'string') return res.status(400).json({ error: 'id required' });

  let context;
  try { context = await getTenantContext(req); }
  catch (err) { return res.status(500).json({ error: 'Failed to resolve workspace context' }); }
  if (!context?.tenantId) return res.status(403).json({ error: 'Workspace context required' });
  if (!context.isAuthenticated) return res.status(401).json({ error: 'Authentication required' });

  // SECURITY: Canvas symbols are editor authoring assets. Require tenant
  // admin OR `site-builder.page-editor`. 404 on deny to avoid id leakage.
  let canEditCanvasPages = !!context.tenantUserId;
  if (!canEditCanvasPages && context.roleId) {
    canEditCanvasPages = await hasFeatureAccess(context.roleId, 'site-builder.page-editor');
  }
  if (!canEditCanvasPages) return res.status(404).json({ error: 'Symbol not found' });

  const tenantId = context.tenantId;

  if (req.method === 'GET') {
    const { data, error } = await supabase
      .from('canvas_symbol')
      .select('*')
      .eq('id', id)
      .eq('tenant_id', tenantId)
      .maybeSingle();
    if (error) return res.status(500).json({ error: 'Failed to load symbol' });
    if (!data) return res.status(404).json({ error: 'Symbol not found' });
    return res.status(200).json({ symbol: data });
  }

  if (req.method === 'PUT' || req.method === 'PATCH') {
    const body = req.body || {};
    const patch = {};
    if (body.name != null) patch.name = String(body.name).slice(0, 200);
    if (body.description !== undefined) patch.description = body.description || null;
    if (body.design !== undefined) {
      if (!body.design || typeof body.design !== 'object') {
        return res.status(400).json({ error: 'design must be object' });
      }
      patch.design = body.design;
    }
    patch.updated_at = new Date().toISOString();
    const { data, error } = await supabase
      .from('canvas_symbol')
      .update(patch)
      .eq('id', id)
      .eq('tenant_id', tenantId)
      .select()
      .single();
    if (error) return res.status(500).json({ error: 'Failed to update symbol' });
    reindexMemberContentEntitySafe('CanvasSymbol', data).catch(() => {});
    return res.status(200).json({ symbol: data });
  }

  if (req.method === 'DELETE') {
    const { error } = await supabase
      .from('canvas_symbol')
      .delete()
      .eq('id', id)
      .eq('tenant_id', tenantId);
    if (error) return res.status(500).json({ error: 'Failed to delete symbol' });
    // Canvas pages referencing this symbol are reindexed/dropped by the
    // lifecycle hook; the database generation trigger has already fail-closed
    // any old dependent chunks before this asynchronous work begins.
    reindexMemberContentEntitySafe('CanvasSymbol', { id, tenant_id: tenantId }).catch(() => {});
    return res.status(200).json({ ok: true });
  }

  res.setHeader('Allow', 'GET, PUT, PATCH, DELETE');
  return res.status(405).json({ error: 'Method not allowed' });
}

export default packageGated(handler);
