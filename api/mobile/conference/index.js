import { supabase } from '../../_lib/database.js';
import { conferenceViewer } from '../../_lib/conferenceAccess.js';
import { conferenceHome, conferenceAgenda, conferencePrepare } from '../../_lib/conferenceService.js';
import { ensureBookingToken, ensureComplexSessionTokens } from '../../_lib/checkinService.js';
import {
  conferenceRequest, conferenceStage, conferenceDatabase, logConferenceFailure,
} from '../../_lib/conferenceDiagnostics.js';

export default async function handler(req, res, deps = {}) {
  return conferenceRequest(res, () => handleRequest(req, res, deps));
}

async function handleRequest(req, res, deps) {
  res.setHeader('Cache-Control', 'private, no-store, must-revalidate');
  res.setHeader('Vary', 'Cookie, Authorization, Host');
  if (!['GET', 'POST'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }
  try {
    const db = conferenceDatabase(deps.db || supabase);
    const viewer = await conferenceViewer(req, { ...deps, db });
    const now = deps.now ? new Date(deps.now()) : new Date();
    let data;
    if (req.method === 'GET') {
      const action = req.query?.action || 'home';
      if (action === 'home') data = await conferenceStage('home', () => conferenceHome(db, viewer, now));
      else if (action === 'agenda') {
        data = await conferenceStage('agenda', () => conferenceAgenda(db, viewer, req.query.eventType, req.query.eventId, now, {
          logFailure: deps.logConferenceFailure,
          req,
        }));
      }
    } else if (req.body?.action === 'prepare-ticket') {
      data = await conferenceStage('prepare-ticket', () => conferencePrepare(db, viewer, req.body.eventType, req.body.bookingId, now, {
        ensureSimple: deps.ensureSimple || ensureBookingToken,
        ensureComplex: deps.ensureComplex || ensureComplexSessionTokens,
      }));
    }
    if (!data) return res.status(400).json({ error: 'Unknown conference action', code: 'CONFERENCE_INVALID_REQUEST' });
    return res.status(200).json({ data });
  } catch (error) {
    const status = [400, 401, 403, 404, 409].includes(error.status) ? error.status : 503;
    if (status === 503) logConferenceFailure(error, deps.logConferenceFailure);
    return res.status(status).json({
      error: status === 503 ? 'Conference information could not be verified. Please retry.' : error.message,
      code: status === 503 ? 'CONFERENCE_UNAVAILABLE' : error.code,
    });
  }
}
