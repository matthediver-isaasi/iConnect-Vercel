/**
 * POST   /api/member-groups/forums  — Create a forum category for a member group
 * PATCH  /api/member-groups/forums  — Update name, description, allowed_group_roles
 * DELETE /api/member-groups/forums  — Deactivate a group forum (preserves threads/posts)
 *
 * Authorized for active group admins (is_group_admin === true on an unexpired
 * member_group_assignment), tenant admins (hasAdminAccess), or members with
 * the `forum.management` feature.
 */

import { packageGated } from '../_lib/packageGate.js';
import { supabase } from '../_lib/database.js';
import {
  getTenantContext,
  hasAdminAccess,
  hasFeatureAccess,
} from '../_lib/tenantContext.js';
import { generateSlug, ensureUniqueSlug } from '../_lib/memberGroupForumAccess.js';
import { isValidUuid } from '../../shared/uuid.js';

function isAssignmentActive(assignment, nowMs) {
  if (!assignment) return false;
  if (!assignment.expires_at) return true;
  const expiry = new Date(assignment.expires_at).getTime();
  return Number.isFinite(expiry) && expiry > nowMs;
}

function sanitizeAllowedGroupRoles(input, groupRoles) {
  if (!Array.isArray(input)) return [];
  const validSet = new Set(
    (Array.isArray(groupRoles) ? groupRoles : [])
      .map((r) => String(r || '').trim())
      .filter(Boolean)
  );
  const seen = new Set();
  const out = [];
  for (const raw of input) {
    const val = String(raw || '').trim();
    if (!val || seen.has(val)) continue;
    // If the group defines explicit roles, constrain selections to known group roles.
    if (validSet.size > 0 && !validSet.has(val)) continue;
    seen.add(val);
    out.push(val);
  }
  return out;
}

export function createMemberGroupForumsHandler({
  db = supabase,
  getTenantContextFn = getTenantContext,
  hasAdminAccessFn = hasAdminAccess,
  hasFeatureAccessFn = hasFeatureAccess,
  ensureUniqueSlugFn = ensureUniqueSlug,
  now = () => Date.now(),
} = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    if (req.method !== 'POST' && req.method !== 'PATCH' && req.method !== 'DELETE') {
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

      const body = req.body || {};
      const groupId = body.groupId || body.group_id || req.query?.groupId || req.query?.group_id;
      if (typeof groupId !== 'string' || !isValidUuid(groupId)) {
        return res.status(400).json({ error: 'A valid groupId is required.' });
      }

      const { data: group, error: groupError } = await db
        .from('member_group')
        .select('id, name, roles, is_active, forum_enabled, tenant_id')
        .eq('tenant_id', tenantCtx.tenantId)
        .eq('id', groupId)
        .maybeSingle();

      if (groupError) throw groupError;
      if (!group) {
        return res.status(404).json({ error: 'Group not found.' });
      }

      // Authorization: tenant admin, forum.management feature, or active group admin
      let canManage = await hasAdminAccessFn(tenantCtx);
      if (!canManage && tenantCtx.roleId) {
        const excluded = tenantCtx.memberExcludedFeatures || [];
        canManage = await hasFeatureAccessFn(tenantCtx.roleId, 'forum.management', excluded);
      }
      if (!canManage && tenantCtx.memberId) {
        const { data: assigns, error: assignErr } = await db
          .from('member_group_assignment')
          .select('id, is_group_admin, expires_at')
          .eq('tenant_id', tenantCtx.tenantId)
          .eq('group_id', group.id)
          .eq('member_id', tenantCtx.memberId);
        if (assignErr) throw assignErr;
        const nowMs = now();
        canManage = (assigns || []).some(
          (a) => a.is_group_admin === true && isAssignmentActive(a, nowMs)
        );
      }

      if (!canManage) {
        return res.status(403).json({ error: 'Group administrator access is required to manage group forums.' });
      }

      if (req.method === 'POST') {
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        if (!name || name.length > 120) {
          return res.status(400).json({ error: 'Forum name is required (max 120 characters).' });
        }
        const description = typeof body.description === 'string' ? body.description.trim().slice(0, 500) : '';
        const allowedGroupRoles = sanitizeAllowedGroupRoles(
          body.allowedGroupRoles ?? body.allowed_group_roles,
          group.roles
        );

        const baseSlug = generateSlug(`${group.name || 'group'}-${name}`) || 'group-forum';
        const slug = await ensureUniqueSlugFn(tenantCtx.tenantId, baseSlug, null);

        const { count } = await db
          .from('forum_category')
          .select('id', { count: 'exact', head: true })
          .eq('tenant_id', tenantCtx.tenantId);

        const insertPayload = {
          tenant_id: tenantCtx.tenantId,
          name,
          description: description || null,
          slug,
          display_order: typeof count === 'number' ? count : 0,
          group_id: group.id,
          is_active: true,
          allowed_group_roles: allowedGroupRoles,
        };

        const { data: created, error: createErr } = await db
          .from('forum_category')
          .insert(insertPayload)
          .select('*')
          .single();

        if (createErr) throw createErr;

        // Ensure the group is marked forum_enabled when an admin creates a forum.
        if (group.forum_enabled !== true) {
          await db
            .from('member_group')
            .update({ forum_enabled: true })
            .eq('tenant_id', tenantCtx.tenantId)
            .eq('id', group.id);
        }

        return res.status(201).json({ forum: created });
      }

      const forumId = body.forumId || body.id || req.query?.forumId || req.query?.id;
      if (typeof forumId !== 'string' || !isValidUuid(forumId)) {
        return res.status(400).json({ error: 'A valid forumId is required.' });
      }

      const { data: existing, error: existingErr } = await db
        .from('forum_category')
        .select('id, tenant_id, group_id, name, description, is_active')
        .eq('tenant_id', tenantCtx.tenantId)
        .eq('group_id', group.id)
        .eq('id', forumId)
        .maybeSingle();

      if (existingErr) throw existingErr;
      if (!existing) {
        return res.status(404).json({ error: 'Group forum not found.' });
      }

      if (req.method === 'PATCH') {
        const updates = { updated_at: new Date().toISOString() };
        if (body.name !== undefined) {
          const name = typeof body.name === 'string' ? body.name.trim() : '';
          if (!name || name.length > 120) {
            return res.status(400).json({ error: 'Forum name is required (max 120 characters).' });
          }
          updates.name = name;
        }
        if (body.description !== undefined) {
          updates.description = typeof body.description === 'string' ? body.description.trim().slice(0, 500) || null : null;
        }
        if (body.allowedGroupRoles !== undefined || body.allowed_group_roles !== undefined) {
          updates.allowed_group_roles = sanitizeAllowedGroupRoles(
            body.allowedGroupRoles ?? body.allowed_group_roles,
            group.roles
          );
        }
        if (typeof body.is_active === 'boolean') {
          updates.is_active = body.is_active;
        }

        const { data: updated, error: updateErr } = await db
          .from('forum_category')
          .update(updates)
          .eq('tenant_id', tenantCtx.tenantId)
          .eq('group_id', group.id)
          .eq('id', existing.id)
          .select('*')
          .single();

        if (updateErr) throw updateErr;
        return res.status(200).json({ forum: updated });
      }

      // DELETE -> soft-deactivate so existing threads/posts are preserved.
      const { error: deleteErr } = await db
        .from('forum_category')
        .update({ is_active: false, updated_at: new Date().toISOString() })
        .eq('tenant_id', tenantCtx.tenantId)
        .eq('group_id', group.id)
        .eq('id', existing.id);

      if (deleteErr) throw deleteErr;
      return res.status(200).json({ deactivated: true, id: existing.id });
    } catch (error) {
      console.error('[Member group forums]', error?.message || error);
      return res.status(500).json({ error: 'Failed to update group forum.' });
    }
  };
}

const packageHandler = createMemberGroupForumsHandler();

export default packageGated(packageHandler);
