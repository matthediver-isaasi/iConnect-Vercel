import { packageGated } from '../_lib/packageGate.js';
import { supabase } from '../_lib/database.js';
import { conferenceViewer } from '../_lib/conferenceAccess.js';
import {
  conferenceAgenda,
  conferenceSetSessionIntention,
} from '../_lib/conferenceService.js';
import {
  conferenceRequest,
  conferenceStage,
  conferenceDatabase,
  logConferenceFailure,
} from '../_lib/conferenceDiagnostics.js';

/**
 * Web-reusable delegate personal agenda endpoint for complex events.
 * Uses the exact same entitlement, multi-track eligibility, overlap detection,
 * and persistence layer as /api/mobile/conference, without requiring mobile
 * navigation to be enabled.
 *
 * GET  /api/complex-event-bookings/session-intentions?eventId=<uuid>
 * POST /api/complex-event-bookings/session-intentions { eventId, sessionId, attending }
 */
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
    const viewer = await conferenceViewer(req, {
      ...deps,
      db,
      mobileDestination: null,
    });
    const now = deps.now ? new Date(deps.now()) : new Date();

    if (req.method === 'GET') {
      const eventId = req.query?.eventId;
      const agenda = await conferenceStage('web-personal-agenda', () => conferenceAgenda(
        db,
        viewer,
        'complex',
        eventId,
        now,
        {
          logFailure: deps.logConferenceFailure,
          req,
          readSession: deps.readSession,
          readMember: deps.readMember,
          readUser: deps.readUser,
        },
      ));
      return res.status(200).json({
        data: {
          personalAgendaV1: agenda.personalAgendaV1 === true,
          serverTime: agenda.serverTime,
          eventId: agenda.event.id,
          personalAgenda: agenda.personalAgenda || {
            eligible: false,
            selectedSessionIds: [],
            selectedCount: 0,
            conflictsBySessionId: {},
          },
          entries: agenda.entries.map(e => ({
            id: e.id,
            title: e.title,
            location: e.location,
            trackIds: e.trackIds,
            isAllTracks: e.isAllTracks,
            timing: e.timing,
            intendedToAttend: e.intendedToAttend === true,
            conflictingSessionIds: e.conflictingSessionIds || [],
          })),
          tracks: agenda.tracks,
        },
      });
    }

    const body = req.body || {};
    const data = await conferenceStage('web-set-session-intention', () => conferenceSetSessionIntention(
      db,
      viewer,
      {
        eventType: 'complex',
        eventId: body.eventId,
        sessionId: body.sessionId,
        attending: body.attending,
        source: 'web',
      },
      now,
    ));
    return res.status(200).json({ data });
  } catch (error) {
    const status = [400, 401, 403, 404, 409].includes(error.status) ? error.status : 503;
    if (status === 503) logConferenceFailure(error, deps.logConferenceFailure);
    return res.status(status).json({
      error: status === 503 ? 'Personal agenda could not be verified. Please retry.' : error.message,
      code: status === 503 ? 'CONFERENCE_UNAVAILABLE' : error.code,
    });
  }
}

export default packageGated(handler);
