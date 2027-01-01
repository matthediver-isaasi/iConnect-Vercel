// Page tours are read by any signed-in member of the workspace, but only the
// team, and roles allowed to manage tours, may change them.
import { hasFeatureAccess } from './tenantContext.js';

export const TOUR_ENTITIES = ['tourgroup', 'tourstep'];

export async function checkTourWriteAccess(tenantCtx, deps = {}) {
  const checkFeature = deps.hasFeatureAccess || hasFeatureAccess;
  if (!tenantCtx?.isAuthenticated) return { ok: false, status: 401, error: 'Authentication required' };
  if (tenantCtx.tenantUserId) return { ok: true };
  if (await checkFeature(tenantCtx.roleId, 'system.tours')) return { ok: true };
  return { ok: false, status: 403, error: 'Guided tour management access required' };
}
