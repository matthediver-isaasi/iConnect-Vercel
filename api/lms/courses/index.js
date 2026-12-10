/**
 * GET /api/lms/courses — List tenant courses with search, status, and category filters
 * POST /api/lms/courses — Create a new draft course with tenant defaults
 */

import { supabase } from '../../_lib/database.js';
import {
  VALID_COURSE_STATUSES,
  generateUniqueCourseSlug,
  getTenantLearningSettings,
  normalizeCourseDetailsPayload,
  requireLmsPermission,
  writeLmsAuditLog,
} from '../../_lib/lmsService.js';

export async function handleLmsCourses(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  if (req.method === 'GET') {
    const auth = await requireLmsPermission(req, res, 'learning.courses', { ...dependencies, db });
    if (!auth) return;

    const tenantId = auth.tenantId;
    const search = typeof req.query?.search === 'string' ? req.query.search.trim() : '';
    const status = typeof req.query?.status === 'string' ? req.query.status.trim() : '';
    const category = typeof req.query?.category === 'string' ? req.query.category.trim() : '';

    try {
      let query = db
        .from('lms_course')
        .select('*')
        .eq('tenant_id', tenantId)
        .order('updated_at', { ascending: false });

      if (status && VALID_COURSE_STATUSES.includes(status)) {
        query = query.eq('status', status);
      }
      if (category) {
        query = query.eq('category', category);
      }
      if (search) {
        const escaped = search.replace(/[%_,()]/g, ' ').trim();
        if (escaped) {
          query = query.or(
            `title.ilike.%${escaped}%,category.ilike.%${escaped}%,tutor_name.ilike.%${escaped}%`
          );
        }
      }

      const { data: courses, error } = await query;
      if (error) throw error;

      const courseIds = (courses || []).map((c) => c.id);
      const moduleCounts = new Map();
      const lessonCounts = new Map();
      const enrolmentCounts = new Map();

      if (courseIds.length > 0) {
        const [
          { data: modules },
          { data: lessons },
          { data: enrolments },
        ] = await Promise.all([
          db.from('lms_course_module').select('course_id').eq('tenant_id', tenantId).in('course_id', courseIds),
          db.from('lms_lesson').select('course_id').eq('tenant_id', tenantId).in('course_id', courseIds),
          db.from('lms_enrolment').select('course_id, status').eq('tenant_id', tenantId).in('course_id', courseIds),
        ]);

        for (const m of modules || []) {
          moduleCounts.set(m.course_id, (moduleCounts.get(m.course_id) || 0) + 1);
        }
        for (const l of lessons || []) {
          lessonCounts.set(l.course_id, (lessonCounts.get(l.course_id) || 0) + 1);
        }
        for (const e of enrolments || []) {
          const cur = enrolmentCounts.get(e.course_id) || { active: 0, completed: 0, total: 0 };
          cur.total += 1;
          if (e.status === 'active') cur.active += 1;
          if (e.status === 'completed') cur.completed += 1;
          enrolmentCounts.set(e.course_id, cur);
        }
      }

      const settings = await getTenantLearningSettings(db, tenantId);

      const enriched = (courses || []).map((course) => ({
        ...course,
        learning_objectives: Array.isArray(course.learning_objectives) ? course.learning_objectives : [],
        module_count: moduleCounts.get(course.id) || 0,
        lesson_count: lessonCounts.get(course.id) || 0,
        enrolment_counts: enrolmentCounts.get(course.id) || { active: 0, completed: 0, total: 0 },
      }));

      return res.status(200).json({
        courses: enriched,
        categories: settings.default_course_categories || [],
        settings,
      });
    } catch (err) {
      console.error('[GET /api/lms/courses] Error:', err);
      return res.status(500).json({ error: 'Failed to load courses' });
    }
  }

  if (req.method === 'POST') {
    const auth = await requireLmsPermission(req, res, 'learning.courses.manage', { ...dependencies, db });
    if (!auth) return;

    const tenantId = auth.tenantId;
    try {
      const defaults = await getTenantLearningSettings(db, tenantId);
      const { data: normalized, errors } = normalizeCourseDetailsPayload(req.body || {}, {
        isCreate: true,
        defaults,
      });

      if (errors.length > 0) {
        return res.status(400).json({ error: errors[0], errors });
      }

      const slug = await generateUniqueCourseSlug(db, tenantId, normalized.title);
      const nowIso = new Date().toISOString();

      const { data: created, error } = await db
        .from('lms_course')
        .insert({
          tenant_id: tenantId,
          ...normalized,
          slug,
          status: 'draft',
          created_by_kind: auth.actor.actor_kind,
          created_by_id: auth.actor.actor_id,
          created_by_name: auth.actor.actor_name,
          updated_by_kind: auth.actor.actor_kind,
          updated_by_id: auth.actor.actor_id,
          updated_by_name: auth.actor.actor_name,
          created_at: nowIso,
          updated_at: nowIso,
        })
        .select('*')
        .single();

      if (error) throw error;

      await writeLmsAuditLog(db, {
        tenantId,
        entityType: 'course',
        entityId: created.id,
        action: 'course_created',
        summary: `Created draft course "${created.title}"`,
        actor: auth.actor,
        details: { category: created.category || null },
      });

      return res.status(201).json({
        course: {
          ...created,
          modules: [],
          standalone_lessons: [],
          lessons: [],
          module_count: 0,
          lesson_count: 0,
          enrolment_counts: { active: 0, completed: 0, total: 0 },
        },
      });
    } catch (err) {
      console.error('[POST /api/lms/courses] Error:', err);
      return res.status(500).json({ error: 'Failed to create course' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}

export default async function handler(req, res) {
  return handleLmsCourses(req, res);
}
