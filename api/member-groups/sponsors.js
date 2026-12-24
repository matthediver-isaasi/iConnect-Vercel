import { packageGated } from '../_lib/packageGate.js';
import { supabase } from '../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../_lib/tenantContext.js';
import { loadMemberGroupSponsors } from '../_lib/memberGroupSponsors.js';
import { isValidUuid } from '../../shared/uuid.js';

function isAssignmentActive(assignment, nowMs) {
  if (!assignment) return false;
  if (!assignment.expires_at) return true;
  const expiry = new Date(assignment.expires_at).getTime();
  return Number.isFinite(expiry) && expiry > nowMs;
}

export function createMemberGroupSponsorsHandler({
  db = supabase,
  getTenantContextFn = getTenantContext,
  hasAdminAccessFn = hasAdminAccess,
  now = () => Date.now(),
} = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    if (req.method !== 'GET') {
      return res.status(405).json({ error: 'Method not allowed' });
    }
    if (!db) {
      return res.status(503).json({ error: 'Service unavailable.' });
    }

    try {
      const tenantCtx = await getTenantContextFn(req);
      if (!tenantCtx?.isAuthenticated || !tenantCtx?.tenantId) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      if (tenantCtx.tenantMismatch) {
        return res.status(409).json({
          error: 'Your browser session has switched to a different organisation. Reload this tab to continue.',
          code: 'TENANT_CONTEXT_CHANGED',
        });
      }

      const groupId = req.query?.groupId || req.query?.group_id;
      if (typeof groupId !== 'string' || !isValidUuid(groupId)) {
        return res.status(400).json({ error: 'A valid groupId is required.' });
      }

      const { data: group, error: groupError } = await db
        .from('member_group')
        .select('id,is_active,allow_self_join')
        .eq('tenant_id', tenantCtx.tenantId)
        .eq('id', groupId)
        .maybeSingle();

      if (groupError) throw groupError;
      if (!group) {
        return res.status(404).json({ error: 'Group not found.' });
      }

      const isAdmin = await hasAdminAccessFn(tenantCtx);
      if (!isAdmin) {
        const needsAssignment = group.is_active === false || group.allow_self_join !== true;
        if (needsAssignment) {
          if (!tenantCtx.memberId) {
            return res.status(404).json({ error: 'Group not found.' });
          }
          const { data: memberAssignments, error: assignError } = await db
            .from('member_group_assignment')
            .select('id,is_group_admin,expires_at')
            .eq('tenant_id', tenantCtx.tenantId)
            .eq('group_id', group.id)
            .eq('member_id', tenantCtx.memberId);

          if (assignError) throw assignError;
          const nowMs = now();
          const activeAssignments = (memberAssignments || []).filter((a) => isAssignmentActive(a, nowMs));
          const isGroupAdmin = activeAssignments.some((a) => a.is_group_admin === true);

          if (group.is_active === false && !isGroupAdmin) {
            return res.status(404).json({ error: 'Group not found.' });
          }
          if (group.allow_self_join !== true && activeAssignments.length === 0) {
            return res.status(404).json({ error: 'Group not found.' });
          }
        }
      }

      const payload = await loadMemberGroupSponsors(db, tenantCtx.tenantId, group.id);
      return res.status(200).json(payload);
    } catch (error) {
      console.error('[Member group sponsors]', error?.message || error);
      return res.status(503).json({ error: 'Unable to load group sponsors. Please try again.' });
    }
  };
}

const packageHandler = createMemberGroupSponsorsHandler();

export default packageGated(packageHandler);
