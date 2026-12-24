import { packageGated } from '../../_lib/packageGate.js';
import { supabase } from '../../_lib/database.js';
import { getTenantBaseUrl } from '../../_lib/tenantBaseUrl.js';
import {
  MOBILE_RESOURCES_ERROR_CODES,
  mobileResourcesHeaders,
  resolveMobileResourcesViewer,
  sendMobileResourcesError,
} from '../../_lib/mobileResourcesAccess.js';
import {
  getMobileResourcesCapabilities,
  listMobileResources,
  getMobileResourceDetail,
  getMobileResourceDownload,
} from '../../_lib/mobileResourcesService.js';

async function handler(req, res, deps = {}) {
  mobileResourcesHeaders(res);

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const db = deps.db || supabase;
    const viewer = await resolveMobileResourcesViewer(req, { ...deps, db });
    const now = deps.now ? new Date(deps.now()) : new Date();
    const action = req.query?.action || 'list';
    const storageOrigin = deps.storageOrigin || process.env.SUPABASE_URL || null;

    let data = null;
    if (action === 'capabilities') {
      data = getMobileResourcesCapabilities(viewer);
    } else if (action === 'list') {
      data = await listMobileResources(db, viewer, req.query || {}, now, { storageOrigin });
    } else if (action === 'detail') {
      const resolveShareBaseUrl = deps.resolveShareBaseUrl || (async (tenantId) => {
        try {
          const { data: tenant } = await db
            .from('tenant')
            .select('slug,custom_domain,custom_domain_verified')
            .eq('id', tenantId)
            .maybeSingle();
          if (tenant?.custom_domain && tenant?.custom_domain_verified) {
            return `https://${tenant.custom_domain}`;
          }
          return getTenantBaseUrl(tenant?.slug || null, req.headers?.host || null);
        } catch {
          return null;
        }
      });
      data = await getMobileResourceDetail(db, viewer, req.query || {}, now, {
        resolveShareBaseUrl,
        storageOrigin,
      });
    } else if (action === 'download') {
      data = await getMobileResourceDownload(db, viewer, req.query || {}, now, { storageOrigin });
    } else {
      return res.status(400).json({
        error: 'Unknown Resources action',
        code: MOBILE_RESOURCES_ERROR_CODES.INVALID_REQUEST,
      });
    }

    return res.status(200).json({ data });
  } catch (error) {
    return sendMobileResourcesError(res, error);
  }
}

export default packageGated(handler);
