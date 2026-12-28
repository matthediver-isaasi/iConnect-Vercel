/**
 * Platform owners only.
 * GET  -> workshop settings, dates and requests
 * POST { action } -> change them
 */
import { supabase } from '../../_lib/database.js';
import { sendEmail } from '../../_lib/emailService.js';
import { getSessionPlatformOwner } from '../../_lib/platformSession.js';
import { loadWorkshopAdmin, manageWorkshop, WorkshopError } from '../../_lib/launchWorkshop.js';

export function createPlatformWorkshopHandler({ db = supabase, owner = getSessionPlatformOwner, email = sendEmail } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    try {
      const session = await owner(req);
      if (!session) return res.status(401).json({ error: 'Platform sign-in required' });
      if (!db) return res.status(503).json({ error: 'Database not configured' });
      if (req.method === 'GET') return res.status(200).json(await loadWorkshopAdmin(db));
      return res.status(200).json(await manageWorkshop(db, req.body || {}, { by: session.email, email }));
    } catch (error) {
      if (error instanceof WorkshopError) return res.status(error.status).json({ error: error.message });
      console.error('[platform launch-workshops]', error.message);
      return res.status(500).json({ error: 'Could not complete the workshop request.' });
    }
  };
}

export default createPlatformWorkshopHandler();
