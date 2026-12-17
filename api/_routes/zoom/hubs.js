import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { getZoomAccessTokenForTenant } from '../../_lib/zoomClient.js';
import { probeZoomWebinarsPlusCapabilities } from '../../_lib/zoomWebinarsPlus.js';

export default async function handler(req, res, deps = {}) {
  const getCtx = deps.getTenantContext || getTenantContext;
  const checkAdmin = deps.hasAdminAccess || hasAdminAccess;
  const tokenForTenant = deps.getZoomAccessTokenForTenant || getZoomAccessTokenForTenant;
  const fetchZoom = deps.fetchZoom || fetch;

  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const ctx = await getCtx(req);
  if (!ctx?.isAuthenticated || !ctx.tenantId) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  if (!await checkAdmin(ctx)) {
    return res.status(403).json({ error: 'Admin access required' });
  }

  try {
    const token = await tokenForTenant(ctx.tenantId);
    const result = await probeZoomWebinarsPlusCapabilities(token, { fetchZoom });
    return res.json(result);
  } catch (error) {
    console.error('[Zoom] Hubs lookup error:', error);
    return res.status(500).json({
      supported: false,
      hubs: [],
      hubs_count: 0,
      missing_scopes: [],
      error: error.message || 'Failed to check Zoom Webinars Plus hubs',
    });
  }
}
