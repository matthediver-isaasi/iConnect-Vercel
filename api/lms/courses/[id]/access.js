/**
 * GET /api/lms/courses/:id/access — Load course access/pricing/prerequisite config
 *   plus tenant reference lists (roles, member groups, organisations, other courses)
 *   and Stripe/accounting readiness.
 * PUT /api/lms/courses/:id/access — Save course access, eligibility, pricing,
 *   access duration, and prerequisites (enforcing self-reference & cycle guard).
 */

import { supabase } from '../../../_lib/database.js';
import {
  isUuid,
  requireLmsPermission,
  getTenantLearningSettings,
} from '../../../_lib/lmsService.js';
import {
  extractCourseAccessConfig,
  saveCourseAccessConfig,
  getPaymentAndAccountingReadiness,
} from '../../../_lib/lmsAccessService.js';

export async function handleCourseAccess(req, res, dependencies = {}) {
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
      const [
        courseRes,
        prereqRes,
        rolesRes,
        groupsRes,
        orgsRes,
        otherCoursesRes,
        settings,
        paymentReadiness,
      ] = await Promise.all([
        db.from('lms_course').select('*').eq('tenant_id', tenantId).eq('id', courseId).maybeSingle(),
        db
          .from('lms_course_prerequisite')
          .select('prerequisite_course_id')
          .eq('tenant_id', tenantId)
          .eq('course_id', courseId),
        db
          .from('role')
          .select('id, name, display_name')
          .eq('tenant_id', tenantId)
          .order('name', { ascending: true }),
        db
          .from('member_group')
          .select('id, name, is_active')
          .eq('tenant_id', tenantId)
          .order('name', { ascending: true }),
        db
          .from('organization')
          .select('id, name')
          .eq('tenant_id', tenantId)
          .order('name', { ascending: true }),
        db
          .from('lms_course')
          .select('id, title, slug, status')
          .eq('tenant_id', tenantId)
          .neq('id', courseId)
          .order('title', { ascending: true }),
        getTenantLearningSettings(db, tenantId),
        getPaymentAndAccountingReadiness(tenantId, dependencies),
      ]);

      if (courseRes.error) throw courseRes.error;
      if (!courseRes.data) {
        return res.status(404).json({ error: 'Course not found' });
      }
      if (prereqRes.error) throw prereqRes.error;

      const prereqIds = (prereqRes.data || []).map((r) => r.prerequisite_course_id).filter(Boolean);
      const access = extractCourseAccessConfig(courseRes.data, prereqIds);

      return res.status(200).json({
        access,
        options: {
          roles: (rolesRes.data || []).map((r) => ({
            id: r.id,
            name: r.display_name || r.name,
          })),
          groups: (groupsRes.data || [])
            .filter((g) => g.is_active !== false)
            .map((g) => ({ id: g.id, name: g.name })),
          organizations: (orgsRes.data || []).map((o) => ({ id: o.id, name: o.name })),
          courses: (otherCoursesRes.data || []).map((c) => ({
            id: c.id,
            title: c.title,
            slug: c.slug,
            status: c.status,
          })),
        },
        defaults: {
          default_currency: settings.default_currency || 'GBP',
        },
        payment_readiness: paymentReadiness,
      });
    } catch (err) {
      console.error('[GET /api/lms/courses/:id/access] Error:', err);
      return res.status(500).json({ error: 'Failed to load course access settings' });
    }
  }

  if (req.method === 'PUT') {
    const auth = await requireLmsPermission(req, res, 'learning.courses.manage', {
      ...dependencies,
      db,
    });
    if (!auth) return;

    try {
      const result = await saveCourseAccessConfig(
        db,
        auth.tenantId,
        courseId,
        req.body || {},
        auth.actor
      );
      if (!result.ok) {
        return res.status(result.status).json(result);
      }
      return res.status(200).json(result);
    } catch (err) {
      console.error('[PUT /api/lms/courses/:id/access] Error:', err);
      return res.status(500).json({ error: 'Failed to save course access settings' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}

export default async function handler(req, res) {
  return handleCourseAccess(req, res);
}
