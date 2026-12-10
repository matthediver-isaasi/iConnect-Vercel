/**
 * POST /api/lms/player/:courseId/video-progress — Merge watched video segments
 * and persist resume position for an enrolled learner.
 */

import { supabase } from '../../../_lib/database.js';
import { getTenantContext as defaultGetTenantContext } from '../../../_lib/tenantContext.js';
import { isUuid } from '../../../_lib/lmsService.js';
import { recordVideoProgress } from '../../../_lib/lmsLearnerService.js';

export async function handlePlayerVideoProgress(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  const resolveContext = dependencies.getTenantContext ?? defaultGetTenantContext;

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const courseId = req.query?.courseId;
  if (!isUuid(courseId)) {
    return res.status(400).json({ error: 'Invalid course ID' });
  }

  const context = await resolveContext(req);
  if (!context?.isAuthenticated || !context?.tenantId) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  if (!context.memberId) {
    return res.status(403).json({ error: 'A member account is required to record video progress' });
  }

  const body = req.body || {};
  const lessonId = body.lesson_id || body.lessonId;
  const lessonBlockId = body.lesson_block_id || body.lessonBlockId;

  if (!isUuid(lessonId) || !isUuid(lessonBlockId)) {
    return res.status(400).json({ error: 'Valid lesson_id and lesson_block_id are required' });
  }

  try {
    const result = await recordVideoProgress(db, context.tenantId, courseId, {
      memberId: context.memberId,
      lessonId,
      lessonBlockId,
      segments: Array.isArray(body.segments) ? body.segments : [],
      resumePositionSeconds:
        body.resume_position_seconds !== undefined
          ? body.resume_position_seconds
          : body.resumePositionSeconds,
      durationSeconds:
        body.duration_seconds !== undefined ? body.duration_seconds : body.durationSeconds,
    });

    if (!result.ok) {
      return res.status(result.status || 400).json(result);
    }

    return res.status(200).json(result);
  } catch (err) {
    console.error('[POST /api/lms/player/:courseId/video-progress] Error:', err);
    return res.status(500).json({ error: 'Failed to save video progress' });
  }
}

export default async function handler(req, res) {
  return handlePlayerVideoProgress(req, res);
}
