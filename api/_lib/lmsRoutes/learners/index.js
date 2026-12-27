/**
 * GET /api/lms/learners — Cross-course Learners directory with search,
 * filters (course, organisation, member classification, enrolment date,
 * completion status), pagination, and bounded CSV export (`format=csv`).
 * Gated by `learning.learners`.
 */

import { loadSampleIds, sampleText } from '../../sampleMarker.js';
import { supabase } from '../../database.js';
import { isUuid, requireLmsPermission } from '../../lmsService.js';
import { buildLearnersCsv, listLmsLearners } from '../../lmsReportingService.js';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function handleLmsLearners(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  res.setHeader?.('Cache-Control', 'private, no-store');
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const auth = await requireLmsPermission(req, res, 'learning.learners', { ...dependencies, db });
  if (!auth) return;

  const query = req.query || {};
  if (query.courseId && !isUuid(query.courseId)) {
    return res.status(400).json({ error: 'Invalid courseId filter' });
  }
  if (query.organizationId && !isUuid(query.organizationId)) {
    return res.status(400).json({ error: 'Invalid organizationId filter' });
  }
  if (query.roleId && query.roleId !== 'non_member' && !isUuid(query.roleId)) {
    return res.status(400).json({ error: 'Invalid roleId filter' });
  }
  if (query.enrolledFrom && !ISO_DATE_RE.test(String(query.enrolledFrom))) {
    return res.status(400).json({ error: 'enrolledFrom must be YYYY-MM-DD' });
  }
  if (query.enrolledTo && !ISO_DATE_RE.test(String(query.enrolledTo))) {
    return res.status(400).json({ error: 'enrolledTo must be YYYY-MM-DD' });
  }
  if (query.enrolledFrom && query.enrolledTo && String(query.enrolledFrom) > String(query.enrolledTo)) {
    return res.status(400).json({ error: 'enrolledFrom must be on or before enrolledTo' });
  }

  const isCsv = String(query.format || '').toLowerCase() === 'csv';

  try {
    const result = await listLmsLearners(db, auth.tenantId, {
      search: query.search || '',
      courseId: query.courseId || null,
      organizationId: query.organizationId || null,
      roleId: query.roleId || null,
      status: query.status || 'all',
      enrolledFrom: query.enrolledFrom || null,
      enrolledTo: query.enrolledTo || null,
      page: query.page || 1,
      pageSize: query.pageSize || 25,
      includeOptions: !isCsv && (query.includeOptions === 'true' || query.includeOptions === '1'),
      exportMode: isCsv,
      now: dependencies.now?.(),
    });

    if (isCsv) {
      const sampleIds = await loadSampleIds(db, auth.tenantId, 'member');
      const csv = buildLearnersCsv(result.rows.map(row => (sampleIds.has(row.member_id)
        ? { ...row, learner_name: sampleText(row.learner_name, true) } : row)));
      const dateStr = (dependencies.now?.() || new Date()).toISOString().slice(0, 10);
      res.setHeader?.('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader?.('Content-Disposition', `attachment; filename="learning-learners-${dateStr}.csv"`);
      res.setHeader?.('X-Content-Type-Options', 'nosniff');
      if (result.truncated) {
        res.setHeader?.('X-Export-Truncated', 'true');
        res.setHeader?.('X-Export-Total-Rows', String(result.total));
      }
      return res.status(200).send(csv);
    }

    return res.status(200).json(result);
  } catch (err) {
    console.error('[GET /api/lms/learners] Error:', err);
    return res.status(500).json({ error: 'Failed to load learners' });
  }
}

export default async function handler(req, res) {
  return handleLmsLearners(req, res);
}
