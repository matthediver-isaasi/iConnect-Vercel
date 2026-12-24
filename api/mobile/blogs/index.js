import { packageGated } from '../../_lib/packageGate.js';
import { supabase } from '../../_lib/database.js';
import { getTenantBaseUrl } from '../../_lib/tenantBaseUrl.js';
import {
  MOBILE_BLOGS_ERROR_CODES,
  mobileBlogsHeaders,
  resolveMobileBlogsViewer,
  sendMobileBlogsError,
} from '../../_lib/mobileBlogsAccess.js';
import {
  getMobileBlogsCapabilities,
  listMobileBlogs,
  getMobileBlogDetail,
} from '../../_lib/mobileBlogsService.js';

async function handler(req, res, deps = {}) {
  mobileBlogsHeaders(res);

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const db = deps.db || supabase;
    const viewer = await resolveMobileBlogsViewer(req, { ...deps, db });
    const now = deps.now ? new Date(deps.now()) : new Date();
    const action = req.query?.action || 'list';

    let data = null;
    if (action === 'capabilities') {
      data = getMobileBlogsCapabilities(viewer);
    } else if (action === 'list') {
      data = await listMobileBlogs(db, viewer, req.query || {}, now);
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
      data = await getMobileBlogDetail(db, viewer, req.query || {}, now, { resolveShareBaseUrl });
    } else {
      return res.status(400).json({
        error: 'Unknown Blogs action',
        code: MOBILE_BLOGS_ERROR_CODES.INVALID_REQUEST,
      });
    }

    return res.status(200).json({ data });
  } catch (error) {
    return sendMobileBlogsError(res, error);
  }
}

export default packageGated(handler);
