import { packageGated } from '../../_lib/packageGate.js';
import { supabase } from '../../_lib/database.js';
import { conferenceViewer } from '../../_lib/conferenceAccess.js';
import {
  conferenceHome,
  conferenceAgenda,
  conferencePrepare,
  conferenceSetSessionIntention,
} from '../../_lib/conferenceService.js';
import { ensureBookingToken, ensureComplexSessionTokens } from '../../_lib/checkinTokens.js';
import {
  conferenceRequest, conferenceStage, conferenceDatabase, logConferenceFailure,
} from '../../_lib/conferenceDiagnostics.js';

async function handler(req, res, deps = {}) {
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
          readSession: deps.readSession,
          readMember: deps.readMember,
          readUser: deps.readUser,
        }));
      }
      else if (action === 'badge-preview') {
        const query = req.query || {};
        if (Object.keys(query).some(key => !['action', 'eventType', 'bookingId'].includes(key)) ||
            Object.values(query).some(value => typeof value !== 'string')) {
          console.warn('[Conference] badge-preview invalid query', {
            keys: Object.keys(query),
            nonStringKeys: Object.entries(query).filter(([, v]) => typeof v !== 'string').map(([k]) => k),
          });
          return res.status(400).json({ error: 'Invalid badge request', code: 'CONFERENCE_INVALID_REQUEST' });
        }
        // Optional badge dependencies never participate in normal discovery.
        let badgeModule;
        try { badgeModule = await import('../../_lib/delegateBadgePreview.js'); }
        catch {
          return res.status(503).json({ error: 'Badge preview is temporarily unavailable.', code: 'BADGE_RENDERER_UNAVAILABLE' });
        }
        const { delegateBadgePreview, DELEGATE_BADGE_LIMITS } = badgeModule;
        let timer;
        const controller = new AbortController();
        try {
          data = await Promise.race([
            delegateBadgePreview({ db, viewer, type: query.eventType, bookingId: query.bookingId, now,
              render: deps.renderDelegateBadge, signal: controller.signal,
              revalidateViewer: () => conferenceViewer(req, { ...deps, db }) }),
            new Promise((_, reject) => {
              timer = setTimeout(() => {
                controller.abort();
                reject(Object.assign(new Error('Conference deadline'), { status: 503, code: 'CONFERENCE_UNAVAILABLE' }));
              }, Math.min(deps.badgeDeadlineMs || DELEGATE_BADGE_LIMITS.requestMs, DELEGATE_BADGE_LIMITS.requestMs));
            }),
          ]);
        } finally { clearTimeout(timer); }
        return res.status(data.status === 'unavailable' ? 503 : 200).json({ data });
      }
    } else if (req.body?.action === 'prepare-ticket') {
      data = await conferenceStage('prepare-ticket', () => conferencePrepare(db, viewer, req.body.eventType, req.body.bookingId, now, {
        ensureSimple: deps.ensureSimple || ensureBookingToken,
        ensureComplex: deps.ensureComplex || ensureComplexSessionTokens,
      }));
    } else if (req.body?.action === 'set-session-intention') {
      data = await conferenceStage('set-session-intention', () => conferenceSetSessionIntention(db, viewer, {
        eventType: req.body.eventType,
        eventId: req.body.eventId,
        sessionId: req.body.sessionId,
        attending: req.body.attending,
        source: 'mobile',
      }, now));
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

export default packageGated(handler);
