import { packageGated } from '../../_lib/packageGate.js';
import { supabase } from '../../_lib/database.js';
import {
  MOBILE_EVENTS_ERROR_CODES,
  mobileEventsError,
  mobileEventsHeaders,
  resolveMobileEventsViewer,
  sendMobileEventsError,
} from '../../_lib/mobileEventsAccess.js';
import {
  getMobileEventsCapabilities,
  listMobileEvents,
  getMobileEventDetail,
} from '../../_lib/mobileEventsService.js';

async function handler(req, res, deps = {}) {
  mobileEventsHeaders(res);

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const db = deps.db || supabase;
    const env = deps.env || process.env;
    const viewer = await resolveMobileEventsViewer(req, { ...deps, db });
    const query = req.query || {};
    const action = query.action || 'list';

    let data;
    if (action === 'capabilities') {
      data = await getMobileEventsCapabilities(db, env, viewer);
    } else if (action === 'list') {
      data = await listMobileEvents(db, viewer, query);
    } else if (action === 'detail') {
      data = await getMobileEventDetail(db, viewer, query);
    } else {
      throw mobileEventsError(
        400,
        'Unknown Events action',
        MOBILE_EVENTS_ERROR_CODES.INVALID_REQUEST,
      );
    }

    return res.status(200).json({ data });
  } catch (error) {
    return sendMobileEventsError(res, error);
  }
}

export default packageGated(handler);
