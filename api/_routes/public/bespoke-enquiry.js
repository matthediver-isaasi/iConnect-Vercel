/**
 * Bespoke project enquiry, no sign-in.
 * GET  -> the published offering
 * POST -> send an enquiry, or with source "yourmembership" a demo request from the migration page
 */
import { supabase } from '../../_lib/database.js';
import { sendEmail } from '../../_lib/emailService.js';
import { extractClientIp } from '../../_lib/signupRateLimit.js';
import { BespokeError, loadPublicBespoke, submitBespokeEnquiry, submitDemoRequest } from '../../_lib/bespoke.js';

export function createBespokeEnquiryHandler({ db = supabase, email = sendEmail } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!db) return res.status(503).json({ error: 'Database not configured' });
    try {
      if (req.method === 'GET') return res.status(200).json({ offering: await loadPublicBespoke(db) });
      const body = req.body || {};
      const submit = ['yourmembership', 'case-studies'].includes(body.source) ? submitDemoRequest : submitBespokeEnquiry;
      return res.status(201).json(await submit(db, body, {
        ip: extractClientIp(req), salt: process.env.SESSION_SECRET || '', email,
      }));
    } catch (error) {
      if (error instanceof BespokeError) return res.status(error.status).json({ error: error.message, errors: error.errors });
      console.error('[bespoke-enquiry]', error.message);
      return res.status(500).json({ error: 'Something went wrong. Please try again.' });
    }
  };
}

export default createBespokeEnquiryHandler();
