/**
 * GET /api/lms/courses/:id/enrolments — List course enrolments and picker options
 * POST /api/lms/courses/:id/enrolments — Admin individual & bulk enrolment
 *   (with prerequisite check, explicit override confirmation, and audit logging)
 * PATCH /api/lms/courses/:id/enrolments — Update an enrolment's access expiry or status
 */

import { supabase } from '../../../_lib/database.js';
import { isUuid, requireLmsPermission } from '../../../_lib/lmsService.js';
import {
  listCourseEnrolments,
  adminEnrolLearners,
  updateCourseEnrolment,
} from '../../../_lib/lmsAccessService.js';

export async function handleCourseEnrolments(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const courseId = req.query?.id;
  if (!isUuid(courseId)) {
    return res.status(400).json({ error: 'Invalid course ID' });
  }

  if (req.method === 'GET') {
    const auth = await requireLmsPermission(req, res, 'learning.courses', { ...dependencies, db });
    if (!auth) return;

    try {
      const tenantId = auth.tenantId;
      const search = typeof req.query?.search === 'string' ? req.query.search : '';
      const status = typeof req.query?.status === 'string' ? req.query.status : 'all';
      const includeOptions = req.query?.include_options === 'true' || req.query?.include_options === '1';

      const enrolments = await listCourseEnrolments(db, tenantId, courseId, { search, status });

      if (!includeOptions) {
        return res.status(200).json({ enrolments });
      }

      const [membersRes, rolesRes, groupsRes, orgsRes] = await Promise.all([
        db
          .from('member')
          .select('id, first_name, last_name, email, organization_id, role_id')
          .eq('tenant_id', tenantId)
          .not('email', 'ilike', 'deleted_%@deleted.local')
          .order('last_name', { ascending: true })
          .limit(500),
        db.from('role').select('id, name, display_name').eq('tenant_id', tenantId).order('name', { ascending: true }),
        db.from('member_group').select('id, name, is_active').eq('tenant_id', tenantId).order('name', { ascending: true }),
        db.from('organization').select('id, name').eq('tenant_id', tenantId).order('name', { ascending: true }),
      ]);

      return res.status(200).json({
        enrolments,
        options: {
          members: (membersRes.data || []).map((m) => ({
            id: m.id,
            name: [m.first_name, m.last_name].filter(Boolean).join(' ').trim() || m.email,
            email: m.email,
          })),
          roles: (rolesRes.data || []).map((r) => ({ id: r.id, name: r.display_name || r.name })),
          groups: (groupsRes.data || [])
            .filter((g) => g.is_active !== false)
            .map((g) => ({ id: g.id, name: g.name })),
          organizations: (orgsRes.data || []).map((o) => ({ id: o.id, name: o.name })),
        },
      });
    } catch (err) {
      console.error('[GET /api/lms/courses/:id/enrolments] Error:', err);
      return res.status(500).json({ error: 'Failed to load course enrolments' });
    }
  }

  if (req.method === 'POST') {
    const auth = await requireLmsPermission(req, res, 'learning.courses.manage', {
      ...dependencies,
      db,
    });
    if (!auth) return;

    try {
      const body = req.body || {};
      const result = await adminEnrolLearners(db, auth.tenantId, courseId, {
        memberIds: Array.isArray(body.member_ids) ? body.member_ids : [],
        roleIds: Array.isArray(body.role_ids) ? body.role_ids : [],
        groupIds: Array.isArray(body.group_ids) ? body.group_ids : [],
        organizationIds: Array.isArray(body.organization_ids) ? body.organization_ids : [],
        expiresAt: body.expires_at,
        overridePrerequisites: Boolean(body.override_prerequisites),
        overrideReason: body.override_reason || '',
        actor: auth.actor,
      });
      return res.status(result.status || 200).json(result);
    } catch (err) {
      console.error('[POST /api/lms/courses/:id/enrolments] Error:', err);
      return res.status(500).json({ error: 'Failed to enrol learners' });
    }
  }

  if (req.method === 'PATCH') {
    const auth = await requireLmsPermission(req, res, 'learning.courses.manage', {
      ...dependencies,
      db,
    });
    if (!auth) return;

    const enrolmentId = req.body?.enrolment_id;
    if (!isUuid(enrolmentId)) {
      return res.status(400).json({ error: 'Valid enrolment_id is required' });
    }

    try {
      const result = await updateCourseEnrolment(db, auth.tenantId, courseId, enrolmentId, {
        expiresAt: req.body?.expires_at,
        status: req.body?.status,
        actor: auth.actor,
      });
      return res.status(result.status || 200).json(result);
    } catch (err) {
      console.error('[PATCH /api/lms/courses/:id/enrolments] Error:', err);
      return res.status(500).json({ error: 'Failed to update enrolment' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}

export default async function handler(req, res) {
  return handleCourseEnrolments(req, res);
}
