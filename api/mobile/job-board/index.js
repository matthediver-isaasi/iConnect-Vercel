import { packageGated } from '../../_lib/packageGate.js';
import { supabase } from '../../_lib/database.js';
import { getTenantBaseUrl } from '../../_lib/tenantBaseUrl.js';
import {
  MOBILE_JOB_BOARD_ERROR_CODES,
  mobileJobBoardHeaders,
  resolveMobileJobBoardViewer,
  sendMobileJobBoardError,
} from '../../_lib/mobileJobBoardAccess.js';
import {
  getMobileJobBoardCapabilities,
  listMobileJobBoard,
  getMobileJobDetail,
} from '../../_lib/mobileJobBoardService.js';

async function handler(req, res, deps = {}) {
  mobileJobBoardHeaders(res);

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const db = deps.db || supabase;
    const viewer = await resolveMobileJobBoardViewer(req, { ...deps, db });
    const now = deps.now ? new Date(deps.now()) : new Date();
    const action = req.query?.action || 'list';

    let data = null;
    if (action === 'capabilities') {
      data = getMobileJobBoardCapabilities(viewer);
    } else if (action === 'list') {
      data = await listMobileJobBoard(db, viewer, req.query || {}, now);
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
      data = await getMobileJobDetail(db, viewer, req.query || {}, now, {
        resolveShareBaseUrl,
      });
    } else {
      return res.status(400).json({
        error: 'Unknown Job Board action',
        code: MOBILE_JOB_BOARD_ERROR_CODES.INVALID_REQUEST,
      });
    }

    return res.status(200).json({ data });
  } catch (error) {
    return sendMobileJobBoardError(res, error);
  }
}

export default packageGated(handler);
