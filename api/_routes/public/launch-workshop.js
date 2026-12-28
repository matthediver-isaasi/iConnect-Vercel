/**
 * Launch Discovery Workshop, no sign-in.
 * GET  -> wording, terms, policy figures and open dates
 * POST -> send a request
 */
import { supabase } from '../../_lib/database.js';
import { sendEmail } from '../../_lib/emailService.js';
import { extractClientIp } from '../../_lib/signupRateLimit.js';
import { loadPublicWorkshop, submitWorkshopRequest, WorkshopError } from '../../_lib/launchWorkshop.js';
import { requestPlatformDomain } from '../../../shared/platformHost.js';

export function createPublicWorkshopHandler({ db = supabase, email = sendEmail } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!db) return res.status(503).json({ error: 'Database not configured' });
    try {
      if (req.method === 'GET') return res.status(200).json(await loadPublicWorkshop(db));
      return res.status(201).json(await submitWorkshopRequest(db, req.body || {}, {
        ip: extractClientIp(req),
        salt: process.env.SESSION_SECRET || '',
        adminBaseUrl: `https://${requestPlatformDomain(req)}`,
        email,
      }));
    } catch (error) {
      if (error instanceof WorkshopError) {
        return res.status(error.status).json({ error: error.message, code: error.code, errors: error.errors });
      }
      console.error('[launch-workshop]', error.message);
      return res.status(500).json({ error: 'Something went wrong. Please try again.' });
    }
  };
}

export default createPublicWorkshopHandler();
