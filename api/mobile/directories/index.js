import { packageGated } from '../../_lib/packageGate.js';
import { supabase } from '../../_lib/database.js';
import { getTenantBaseUrl } from '../../_lib/tenantBaseUrl.js';
import {
  MOBILE_DIRECTORIES_ERROR_CODES,
  mobileDirectoriesHeaders,
  resolveMobileDirectoriesViewer,
  sendMobileDirectoriesError,
} from '../../_lib/mobileDirectoriesAccess.js';
import {
  getMobileDirectoriesCapabilities,
  listMobileDirectoryCatalog,
  listMobileDirectoryEntries,
  getMobileDirectoryEntryDetail,
  listMobileDirectoryOrgMembers,
  getMobileDirectoryFilterOptions,
} from '../../_lib/mobileDirectoriesService.js';

async function defaultResolveShareBaseUrl(db, req, tenantId) {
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
}

async function handler(req, res, deps = {}) {
  mobileDirectoriesHeaders(res);

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const db = deps.db || supabase;
    const viewer = await resolveMobileDirectoriesViewer(req, { ...deps, db });
    const action = req.query?.action || 'catalog';
    const resolveShareBaseUrl = deps.resolveShareBaseUrl
      || ((tenantId) => defaultResolveShareBaseUrl(db, req, tenantId));

    let data = null;
    if (action === 'capabilities') {
      data = getMobileDirectoriesCapabilities(viewer);
    } else if (action === 'catalog') {
      const shareBaseUrl = await resolveShareBaseUrl(viewer.tenantId);
      data = await listMobileDirectoryCatalog(db, viewer, { shareBaseUrl });
    } else if (action === 'list') {
      const shareBaseUrl = await resolveShareBaseUrl(viewer.tenantId);
      data = await listMobileDirectoryEntries(db, viewer, req.query || {}, {
        shareBaseUrl,
        createOrgFilters: deps.createOrgFilters,
      });
    } else if (action === 'detail') {
      const shareBaseUrl = await resolveShareBaseUrl(viewer.tenantId);
      data = await getMobileDirectoryEntryDetail(db, viewer, req.query || {}, { shareBaseUrl });
    } else if (action === 'org-members') {
      data = await listMobileDirectoryOrgMembers(db, viewer, req.query || {});
    } else if (action === 'filter-options') {
      data = await getMobileDirectoryFilterOptions(db, viewer, req.query || {}, {
        createOrgFilters: deps.createOrgFilters,
      });
    } else {
      return res.status(400).json({
        error: 'Unknown Directories action',
        code: MOBILE_DIRECTORIES_ERROR_CODES.INVALID_REQUEST,
      });
    }

    return res.status(200).json({ data });
  } catch (error) {
    return sendMobileDirectoriesError(res, error);
  }
}

export default packageGated(handler);
