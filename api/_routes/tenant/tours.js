/**
 * GET  /api/tenant/tours?area=admin|portal -> standard tours and those already closed
 * POST /api/tenant/tours { tour, status }  -> remember that this person closed one
 */
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { supabase } from '../../_lib/database.js';
import { getSession } from '../../_lib/session.js';
import { getTenantAccess } from '../../_lib/packageAccess.js';
import { createToursHandler } from '../../_lib/standardTours.js';

export default createToursHandler({
  db: supabase,
  getContext: getTenantContext,
  isAdmin: hasAdminAccess,
  getSession,
  getAccess: (tenantId) => getTenantAccess(supabase, tenantId).catch(() => null),
});
