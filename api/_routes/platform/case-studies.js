/**
 * Platform-owner management of customer case studies.
 * GET  -> every case study
 * POST { action: 'save' | 'reorder' | 'delete' | 'upload_url', ... }
 */
import { supabase } from '../../_lib/database.js';
import { getSessionPlatformOwner } from '../../_lib/platformSession.js';
import { CaseStudyError, deleteStudy, loadAdminStudies, reorderStudies, saveStudy, signUpload } from '../../_lib/caseStudies.js';

export function createPlatformCaseStudiesHandler({ db = supabase, getOwner = getSessionPlatformOwner } = {}) {
  return async function handler(req, res) {
    if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const owner = await getOwner(req);
    if (!owner) return res.status(401).json({ error: 'Platform owner authentication required' });
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (req.method === 'GET') return res.status(200).json({ studies: await loadAdminStudies(db) });
      const body = req.body || {};
      if (body.action === 'save') return res.status(200).json({ id: await saveStudy(db, body, { by: owner.email }) });
      if (body.action === 'reorder') { await reorderStudies(db, body); return res.status(200).json({ reordered: true }); }
      if (body.action === 'delete') { await deleteStudy(db, body.id); return res.status(200).json({ deleted: true }); }
      if (body.action === 'upload_url') return res.status(200).json(await signUpload(db, body));
      return res.status(400).json({ error: 'Unknown action' });
    } catch (error) {
      if (error instanceof CaseStudyError) return res.status(error.status).json({ error: error.message });
      console.error('[platform case-studies]', error.message);
      return res.status(500).json({ error: 'Could not complete the request.' });
    }
  };
}

export default createPlatformCaseStudiesHandler();
