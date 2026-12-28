/**
 * The signed-in workspace's Launch Discovery Workshop.
 * GET  -> its booking (matched by the team's email addresses) and who is asking
 * POST -> request one, under the administrator's own email address
 */
import { supabase } from '../../_lib/database.js';
import { sendEmail } from '../../_lib/emailService.js';
import { getSession } from '../../_lib/session.js';
import { getTenantContext, hasAdminAccess } from '../../_lib/tenantContext.js';
import { extractClientIp } from '../../_lib/signupRateLimit.js';
import { loadWorkspaceWorkshop, submitWorkshopRequest, WorkshopError } from '../../_lib/launchWorkshop.js';
import { requestPlatformDomain } from '../../../shared/platformHost.js';

export function createAdminWorkshopHandler({
  db = supabase, context = getTenantContext, isAdmin = hasAdminAccess, session = getSession, email = sendEmail,
} = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!db) return res.status(503).json({ error: 'Database not configured' });
    try {
      const ctx = await context(req);
      if (!ctx?.tenantId) return res.status(401).json({ error: 'Authentication required' });
      if (!(await isAdmin(ctx))) return res.status(403).json({ error: 'Admin access required' });
      const workshop = await loadWorkspaceWorkshop(db, ctx);
      if (req.method === 'GET') {
        const { teamEmails, ...view } = workshop;
        return res.status(200).json(view);
      }
      // A member preview never books on an administrator's behalf.
      if ((await session(req))?.data?.isMasquerading) return res.status(403).json({ error: 'Return to admin first' });
      if (!workshop.eligible || !workshop.account.email) return res.status(403).json({ error: 'A workshop cannot be booked from this workspace.' });
      return res.status(201).json(await submitWorkshopRequest(db, { ...req.body, email: workshop.account.email }, {
        ip: extractClientIp(req),
        salt: process.env.SESSION_SECRET || '',
        adminBaseUrl: `https://${requestPlatformDomain(req)}`,
        email,
        bookedEmails: workshop.teamEmails,
      }));
    } catch (error) {
      if (error instanceof WorkshopError) {
        return res.status(error.status).json({ error: error.message, code: error.code, errors: error.errors });
      }
      console.error('[admin launch-workshop]', error.message);
      return res.status(500).json({ error: 'Something went wrong. Please try again.' });
    }
  };
}

export default createAdminWorkshopHandler();
