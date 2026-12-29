/**
 * GET   /api/members/me/handle?check=<candidate>  — Validate & check availability
 * PATCH /api/members/me/handle                    — Self-service handle update + activity log
 */

import { supabase } from '../../../_lib/database.js';
import { getTenantContext as defaultGetTenantContext } from '../../../_lib/tenantContext.js';
import {
  validateMemberHandleFormat,
  checkHandleProfanityAI,
  isMemberHandleAvailable,
  isMissingActivityTableError,
} from '../../../_lib/memberHandle.js';

export async function handleMemberSelfHandle(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  res.setHeader?.('Cache-Control', 'private, no-store');
  res.setHeader?.('Vary', 'Cookie, Authorization');

  if (req.method !== 'GET' && req.method !== 'PATCH') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const resolveContext = dependencies.getTenantContext ?? defaultGetTenantContext;
  const context = await resolveContext(req);
  if (!context?.isAuthenticated || !context?.tenantId) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  if (context.tenantMismatch) {
    return res.status(409).json({ error: 'Workspace context mismatch' });
  }
  if (!context.memberId) {
    return res.status(403).json({ error: 'A member profile is required to manage a handle.' });
  }

  try {
    const { data: member, error: memberErr } = await db
      .from('member')
      .select('id, handle, email')
      .eq('tenant_id', context.tenantId)
      .eq('id', context.memberId)
      .maybeSingle();

    if (memberErr) throw memberErr;
    if (!member) {
      return res.status(404).json({ error: 'Member profile not found' });
    }

    if (req.method === 'GET') {
      const candidate = req.query?.check;
      if (candidate === undefined) {
        return res.status(200).json({ handle: member.handle || null });
      }
      const format = validateMemberHandleFormat(String(candidate));
      if (!format.ok) {
        return res.status(200).json({
          handle: format.handle,
          valid: false,
          available: false,
          error: format.error,
        });
      }
      if (format.handle === member.handle) {
        return res.status(200).json({
          handle: format.handle,
          valid: true,
          available: true,
          unchanged: true,
        });
      }
      const available = await isMemberHandleAvailable(db, context.tenantId, format.handle, member.id);
      return res.status(200).json({
        handle: format.handle,
        valid: true,
        available,
        ...(available ? {} : { error: 'That handle is already taken. Please choose another.' }),
      });
    }

    // PATCH: self-service handle update
    const rawHandle = req.body?.handle;
    const format = validateMemberHandleFormat(rawHandle);
    if (!format.ok) {
      return res.status(400).json({ error: format.error });
    }

    const nextHandle = format.handle;
    const previousHandle = member.handle || null;

    if (nextHandle === previousHandle) {
      return res.status(200).json({
        handle: nextHandle,
        previousHandle,
        unchanged: true,
      });
    }

    const aiCheck = await (dependencies.checkHandleProfanityAI ?? checkHandleProfanityAI)(nextHandle);
    if (!aiCheck.safe) {
      return res.status(400).json({ error: aiCheck.reason });
    }

    const available = await isMemberHandleAvailable(db, context.tenantId, nextHandle, member.id);
    if (!available) {
      return res.status(409).json({ error: 'That handle is already taken. Please choose another.' });
    }

    const { data: updated, error: updateErr } = await db
      .from('member')
      .update({ handle: nextHandle })
      .eq('tenant_id', context.tenantId)
      .eq('id', member.id)
      .select('id, handle')
      .single();

    if (updateErr) {
      if (updateErr.code === '23505') {
        return res.status(409).json({ error: 'That handle is already taken. Please choose another.' });
      }
      throw updateErr;
    }

    let activityRecorded = true;
    const { error: activityErr } = await db
      .from('member_profile_activity')
      .insert({
        tenant_id: context.tenantId,
        member_id: member.id,
        action: 'handle_changed',
        previous_value: previousHandle,
        new_value: updated.handle,
        actor_email: member.email || context.email || null,
      });

    if (activityErr) {
      activityRecorded = false;
      if (!isMissingActivityTableError(activityErr)) {
        console.error('[PATCH /api/members/me/handle] Failed to record handle activity:', activityErr);
      }
    }

    return res.status(200).json({
      handle: updated.handle,
      previousHandle,
      unchanged: false,
      activityRecorded,
    });
  } catch (err) {
    console.error('[members/me/handle] Error:', err);
    return res.status(500).json({ error: 'Failed to update handle' });
  }
}

export default async function handler(req, res) {
  return handleMemberSelfHandle(req, res);
}
