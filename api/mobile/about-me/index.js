import { supabase } from '../../_lib/database.js';
import {
  ABOUT_ME_ERROR_CODES,
  mobileAboutMeHeaders,
  resolveAboutMeViewer,
  sendAboutMeError,
} from '../../_lib/mobileAboutMeAccess.js';
import {
  getMobileAboutMeOverview,
  updateMobileAboutMeProfile,
  updateMobileAboutMeCommunicationPreferences,
  updateMobileAboutMeAdditionalInfo,
  changeMobileAboutMePassword,
} from '../../_lib/mobileAboutMeService.js';

export default async function handler(req, res, deps = {}) {
  mobileAboutMeHeaders(res);

  if (!['GET', 'POST'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const db = deps.db || supabase;
    const viewer = await resolveAboutMeViewer(req, { ...deps, db });
    const now = deps.now ? new Date(deps.now()) : new Date();

    let data = null;

    if (req.method === 'GET') {
      const action = req.query?.action || 'overview';
      if (action === 'overview') {
        data = await getMobileAboutMeOverview(db, viewer, now, deps);
      }
    } else {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const action = body.action;
      if (action === 'update-profile') {
        data = await updateMobileAboutMeProfile(db, viewer, body, now);
      } else if (action === 'update-communication-preferences') {
        data = await updateMobileAboutMeCommunicationPreferences(db, viewer, body, now, deps);
      } else if (action === 'update-additional-info') {
        data = await updateMobileAboutMeAdditionalInfo(db, viewer, body, now);
      } else if (action === 'change-password') {
        data = await changeMobileAboutMePassword(db, viewer, body, now);
      }
    }

    if (!data) {
      return res.status(400).json({
        error: 'Unknown About Me action',
        code: ABOUT_ME_ERROR_CODES.INVALID_REQUEST,
      });
    }

    return res.status(200).json({ data });
  } catch (error) {
    return sendAboutMeError(res, error);
  }
}
