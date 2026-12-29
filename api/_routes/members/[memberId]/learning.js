/**
 * GET /api/members/:memberId/learning — Member CRM Learning History.
 * Reads directly from LMS and CPD tables for an existing member record
 * without duplicating CRM records.
 */

import { supabase } from '../../../_lib/database.js';
import {
  getTenantContext as defaultGetTenantContext,
  hasAdminAccess as defaultHasAdminAccess,
  hasFeatureAccess as defaultHasFeatureAccess,
} from '../../../_lib/tenantContext.js';
import { isUuid } from '../../../_lib/lmsService.js';
import { getMemberLearningSummary } from '../../../_lib/lmsReportingService.js';

export async function handleMemberLearning(req, res, dependencies = {}) {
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
    allowed =
      (await checkFeature(context.roleId, 'crm.members', excluded)) ||
      (await checkFeature(context.roleId, 'learning.learners', excluded));
  }

  if (!allowed) {
    return res.status(403).json({ error: 'You do not have permission to view this member learning record' });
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

    const summary = await getMemberLearningSummary(db, context.tenantId, memberId, {
      now: dependencies.now?.(),
    });
    return res.status(200).json(summary);
  } catch (err) {
    console.error('[GET /api/members/:memberId/learning] Error:', err);
    return res.status(500).json({ error: 'Failed to load member learning history' });
  }
}

export default async function handler(req, res) {
  return handleMemberLearning(req, res);
}
