/**
 * GET /api/members/:memberId/activity — Member profile activity timeline entries
 * (e.g. self-service handle changes) shown on the member Activity tab on /members.
 */

import { supabase } from '../../../_lib/database.js';
import {
  getTenantContext as defaultGetTenantContext,
  hasAdminAccess as defaultHasAdminAccess,
  hasFeatureAccess as defaultHasFeatureAccess,
} from '../../../_lib/tenantContext.js';
import { isUuid } from '../../../_lib/lmsService.js';
import { isMissingActivityTableError } from '../../../_lib/memberHandle.js';

export async function handleMemberActivity(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  res.setHeader?.('Cache-Control', 'private, no-store');
  res.setHeader?.('Vary', 'Cookie, Authorization');

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const memberId = req.query?.memberId;
  if (!isUuid(memberId)) {
    return res.status(400).json({ error: 'Valid memberId is required' });
  }

  const resolveContext = dependencies.getTenantContext ?? defaultGetTenantContext;
  const checkAdmin = dependencies.hasAdminAccess ?? defaultHasAdminAccess;
  const checkFeature = dependencies.hasFeatureAccess ?? defaultHasFeatureAccess;

  const context = await resolveContext(req);
  if (!context?.isAuthenticated || !context?.tenantId) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  if (context.tenantMismatch) {
    return res.status(409).json({ error: 'Workspace context mismatch' });
  }

  const isSelf = Boolean(context.memberId && context.memberId === memberId);
  let allowed = isSelf || (await checkAdmin(context));
  if (!allowed && context.roleId) {
    const excluded = context.memberExcludedFeatures || [];
    allowed = await checkFeature(context.roleId, 'crm.members', excluded);
  }

  if (!allowed) {
    return res.status(403).json({ error: 'You do not have permission to view this member activity' });
  }

  try {
    const { data: memberRow, error: memberErr } = await db
      .from('member')
      .select('id')
      .eq('tenant_id', context.tenantId)
      .eq('id', memberId)
      .maybeSingle();

    if (memberErr) throw memberErr;
    if (!memberRow) {
      return res.status(404).json({ error: 'Member not found' });
    }

    const { data: rows, error: actErr } = await db
      .from('member_profile_activity')
      .select('id, action, previous_value, new_value, actor_email, created_at')
      .eq('tenant_id', context.tenantId)
      .eq('member_id', memberId)
      .order('created_at', { ascending: false })
      .limit(100);

    if (actErr) {
      if (isMissingActivityTableError(actErr)) {
        return res.status(200).json({ activities: [] });
      }
      throw actErr;
    }

    return res.status(200).json({ activities: rows || [] });
  } catch (err) {
    console.error('[GET /api/members/:memberId/activity] Error:', err);
    return res.status(500).json({ error: 'Failed to load member activity' });
  }
}

export default async function handler(req, res) {
  return handleMemberActivity(req, res);
}
