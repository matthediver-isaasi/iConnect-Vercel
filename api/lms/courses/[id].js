/**
 * GET /api/lms/courses/:id — Load full course details + modules/lessons/blocks + audit history
 * PATCH /api/lms/courses/:id — Update course metadata/details
 * DELETE /api/lms/courses/:id — Permanently delete a course with zero learners
 */

import { supabase } from '../../_lib/database.js';
import {
  deleteCourse,
  getCourseWithStructure,
  getTenantLearningSettings,
  isUuid,
  normalizeCourseDetailsPayload,
  requireLmsPermission,
  writeLmsAuditLog,
} from '../../_lib/lmsService.js';

export async function handleLmsCourseById(req, res, dependencies = {}) {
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
      const [course, settings] = await Promise.all([
        getCourseWithStructure(db, auth.tenantId, courseId, {
          env: dependencies.env ?? process.env,
        }),
        getTenantLearningSettings(db, auth.tenantId),
      ]);
      if (!course) {
        return res.status(404).json({ error: 'Course not found' });
      }
      return res.status(200).json({
        course,
        learning_defaults: {
          default_course_categories: settings.default_course_categories || [],
          default_video_watch_threshold_percent:
            settings.default_video_watch_threshold_percent ?? 90,
        },
      });
    } catch (err) {
      console.error('[GET /api/lms/courses/:id] Error:', err);
      return res.status(500).json({ error: 'Failed to load course' });
    }
  }

  if (req.method === 'PATCH') {
    const auth = await requireLmsPermission(req, res, 'learning.courses.manage', { ...dependencies, db });
    if (!auth) return;

    try {
      const { data: existing, error: fetchErr } = await db
        .from('lms_course')
        .select('id, title')
        .eq('tenant_id', auth.tenantId)
        .eq('id', courseId)
        .maybeSingle();
      if (fetchErr) throw fetchErr;
      if (!existing) {
        return res.status(404).json({ error: 'Course not found' });
      }

      const { data: patch, errors } = normalizeCourseDetailsPayload(req.body || {}, {
        isCreate: false,
      });
      if (errors.length > 0) {
        return res.status(400).json({ error: errors[0], errors });
      }

      const nowIso = new Date().toISOString();
      const { error: updateErr } = await db
        .from('lms_course')
        .update({
          ...patch,
          updated_by_kind: auth.actor.actor_kind,
          updated_by_id: auth.actor.actor_id,
          updated_by_name: auth.actor.actor_name,
          updated_at: nowIso,
        })
        .eq('tenant_id', auth.tenantId)
        .eq('id', courseId);
      if (updateErr) throw updateErr;

      await writeLmsAuditLog(db, {
        tenantId: auth.tenantId,
        entityType: 'course',
        entityId: courseId,
        action: 'course_updated',
        summary: `Updated details for "${patch.title || existing.title}"`,
        actor: auth.actor,
        details: { updatedFields: Object.keys(patch) },
      });

      const course = await getCourseWithStructure(db, auth.tenantId, courseId, {
        env: dependencies.env ?? process.env,
      });
      return res.status(200).json({ course });
    } catch (err) {
      console.error('[PATCH /api/lms/courses/:id] Error:', err);
      return res.status(500).json({ error: 'Failed to update course' });
    }
  }

  if (req.method === 'DELETE') {
    const auth = await requireLmsPermission(req, res, 'learning.courses.archive', { ...dependencies, db });
    if (!auth) return;

    try {
      const result = await deleteCourse(db, auth.tenantId, courseId, { actor: auth.actor });
      if (!result.ok) {
        return res.status(result.status).json(result);
      }
      return res.status(200).json(result);
    } catch (err) {
      console.error('[DELETE /api/lms/courses/:id] Error:', err);
      return res.status(500).json({ error: 'Failed to delete course' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}

export default async function handler(req, res) {
  return handleLmsCourseById(req, res);
}
