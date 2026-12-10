/**
 * POST /api/lms/marking/:attemptId/download — Issue an authorised short-lived
 * signed download URL for a file submitted on this assessment attempt.
 * Gated by `learning.assessments.mark`.
 */

import { supabase } from '../../../_lib/database.js';
import { isUuid, requireLmsPermission } from '../../../_lib/lmsService.js';
import { createMarkingAttachmentDownloadUrl } from '../../../_lib/lmsAssessmentService.js';

export async function handleMarkingAttachmentDownload(req, res, dependencies = {}) {
  const db = dependencies.db ?? supabase;
  const storageClient = dependencies.storage ?? supabase?.storage;

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!db || !storageClient) {
    return res.status(503).json({ error: 'Storage service not configured' });
  }

  const attemptId = req.query?.attemptId;
  if (!isUuid(attemptId)) {
    return res.status(400).json({ error: 'Invalid attempt ID' });
  }

  const auth = await requireLmsPermission(req, res, 'learning.assessments.mark', { ...dependencies, db });
  if (!auth) return;

  const storagePath = req.body?.storage_path;
  if (!storagePath) {
    return res.status(400).json({ error: 'storage_path is required' });
  }

  try {
    const result = await createMarkingAttachmentDownloadUrl(
      db,
      storageClient,
      auth.tenantId,
      attemptId,
      storagePath
    );
    if (!result.ok) {
      return res.status(result.status).json(result);
    }
    return res.status(200).json(result);
  } catch (err) {
    console.error('[POST /api/lms/marking/:attemptId/download] Error:', err);
    return res.status(500).json({ error: 'Failed to generate download link' });
  }
}

export default async function handler(req, res) {
  return handleMarkingAttachmentDownload(req, res);
}
