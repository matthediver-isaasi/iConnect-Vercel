// Badge printing actions on the existing check-in endpoint
// (/api/admin/event-checkin, events.event-checkin; cookie or bearer sessions).
// Contract: mobile/PRINT-STATIONS.md. Print problems never change a check-in
// result: `mark` always reports check-in first and print separately.
import { supabase as defaultSupabase } from './database.js';
import { resolveCheckinToken as defaultResolve, getActorLabel } from './checkinService.js';
import {
  PrintError, STATION_QR, UUID, cancelJob, eventTitle, eventTypeOf, latestAttendeeJob, loadJob, loadSettings, loadStations,
  presentJob, presentJobWithStation, presentStationForCheckin, printAfterCheckin, printBadgeForResolved, printDbError, reprintJob,
  retryJob, withHubCredentials,
} from './printStations.js';
import { staffRealtimeSession } from './printStaffRealtime.js';
import { previewBadgeForResolved, printPreviewedBadge } from './badgePrintPreview.js';
import { bookingQrReady, ensureComplexBookingToken } from './bookingQr.js';

export const CHECKIN_PRINT_GET_ACTIONS = new Set(['print-stations', 'print-station-qr', 'print-job', 'print-realtime-token']);
export const CHECKIN_PRINT_POST_ACTIONS = new Set(['print-retry', 'print-reprint', 'print-badge', 'print-cancel', 'print-preview']);

function sendError(res, error) {
  const known = error instanceof PrintError ? error : printDbError(error);
  if (known.status >= 500 && !(error instanceof PrintError)) console.error('[event-checkin print]', error?.message || error);
  return res.status(known.status).json({ error: known.message, ...(known.code ? { code: known.code } : {}) });
}

// Hub access is advisory on the desk: if it cannot be checked, stations stay
// listed with credentialActive null rather than blocking check-in.
async function withHubAccess(db, tenantId, rows) {
  try {
    return await withHubCredentials(db, tenantId, rows);
  } catch (error) {
    console.error('[event-checkin print] hub access check failed', error?.message || error);
    return rows;
  }
}

export function createCheckinPrint(dependencies = {}) {
  const db = () => dependencies.db || defaultSupabase;
  const resolveToken = dependencies.resolveCheckinToken || defaultResolve;
  const resolveAttendee = dependencies.resolveAttendee;
  const now = dependencies.now || (() => Date.now());

  async function stationsForEvent(context, eventType, eventId) {
    const title = await eventTitle(db(), context.tenantId, eventType, eventId);
    if (title == null) throw new PrintError(404, 'Event not found');
    const settings = await loadSettings(db(), context.tenantId, eventType, eventId);
    if (!settings) throw new PrintError(404, 'Badge printing is not available', 'NOT_INSTALLED');
    const stations = settings.enabled
      ? (await withHubAccess(db(), context.tenantId,
        (await loadStations(db(), context.tenantId, { eventType, eventId })).filter(row => row.enabled)))
        .map(row => presentStationForCheckin(row, now()))
      : [];
    const { defaultTemplateId, updatedAt, ...badgePrinting } = settings;
    return { badgePrinting, stations, capabilities: { badgePreviewV1: !!(dependencies.env || process.env).SESSION_SECRET } };
  }

  async function handleGet(action, req, res, context) {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Vary', 'Cookie, Authorization');
    try {
      const query = req.query || {};
      if (action === 'print-stations') {
        const eventType = eventTypeOf(String(query.eventType || 'simple'));
        const eventId = String(query.eventId || '');
        if (!eventType || !UUID.test(eventId)) throw new PrintError(400, 'eventId and eventType are required');
        return res.status(200).json({ data: await stationsForEvent(context, eventType, eventId) });
      }
      if (action === 'print-station-qr') {
        const code = String(query.code || '');
        if (!STATION_QR.test(code)) throw new PrintError(400, 'Not a Print Station code');
        const { data: found, error } = await db().from('print_station').select('id, event_type, event_id')
          .eq('tenant_id', context.tenantId).eq('qr_code', code).maybeSingle();
        if (error) throw printDbError(error);
        if (!found) throw new PrintError(404, 'Print Station not found');
        const [row] = await withHubAccess(db(), context.tenantId, await loadStations(db(), context.tenantId, { stationId: found.id }));
        if (!row) throw new PrintError(404, 'Print Station not found');
        return res.status(200).json({ data: {
          station: presentStationForCheckin(row, now()), eventId: row.event_id, eventType: row.event_type,
          eventTitle: await eventTitle(db(), context.tenantId, row.event_type, row.event_id),
        } });
      }
      if (action === 'print-realtime-token') {
        const session = await staffRealtimeSession({ db: db(), context, query, scope: 'checkin', env: dependencies.env, now: now() });
        return res.status(200).json({ data: session });
      }
      if (action === 'print-job') {
        const job = await loadJob(db(), context.tenantId, String(query.jobId || ''));
        return res.status(200).json({ data: await presentJobWithStation(db(), context.tenantId, job) });
      }
      throw new PrintError(404, 'Unknown action');
    } catch (error) {
      return sendError(res, error);
    }
  }

  async function handlePost(action, body, req, res, context) {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Vary', 'Cookie, Authorization');
    try {
      const actor = getActorLabel(context);
      const stationId = body.printStationId == null || body.printStationId === '' ? null : String(body.printStationId);
      if (action === 'print-badge' || action === 'print-preview') {
        const token = String(body.attendeeToken || '').trim();
        if (!token) throw new PrintError(400, 'Missing attendeeToken');
        if (!stationId) throw new PrintError(400, 'Choose a Print Station');
        const resolved = await resolveToken(token);
        if (!resolved || resolved.tenantId !== context.tenantId) throw new PrintError(404, 'Invalid check-in token');
        if (resolved.type === 'complex' && await bookingQrReady(db())) {
          await ensureComplexBookingToken(resolved.booking?.id, context.tenantId, { db: db() });
        }
        const options = { db: db(), context, resolved, attendeeToken: token, printStationId: stationId, actor, req, resolveAttendee,
          env: dependencies.env || process.env, now: now(), render: dependencies.renderBadge };
        if (action === 'print-preview') {
          return res.status(200).json({ data: await previewBadgeForResolved(options) });
        }
        const result = Object.hasOwn(body, 'previewKey')
          ? await printPreviewedBadge({ ...options, previewKey: body.previewKey })
          : await printBadgeForResolved(options);
        return res.status(result.created ? 201 : 200).json({ data: presentJob(result.job, result.stationName) });
      }
      const jobId = String(body.jobId || '');
      if (action === 'print-retry') {
        const result = await retryJob({ db: db(), tenantId: context.tenantId, jobId, printStationId: stationId, actor });
        return res.status(result.created ? 201 : 200).json({ data: await presentJobWithStation(db(), context.tenantId, result.job) });
      }
      if (action === 'print-reprint') {
        const result = await reprintJob({ db: db(), tenantId: context.tenantId, jobId, mode: body.mode, reason: body.reason,
          printStationId: stationId, actor, req, resolveAttendee });
        return res.status(result.created ? 201 : 200).json({ data: presentJob(result.job, result.stationName) });
      }
      if (action === 'print-cancel') {
        const job = await cancelJob({ db: db(), tenantId: context.tenantId, jobId, reason: body.reason, actor });
        return res.status(200).json({ data: await presentJobWithStation(db(), context.tenantId, job) });
      }
      throw new PrintError(404, 'Unknown action');
    } catch (error) {
      return sendError(res, error);
    }
  }

  /** Never throws. */
  async function afterMark({ context, resolved, printStationId, deferBadgePrint, req }) {
    return printAfterCheckin({ db: db(), context, resolved, printStationId: printStationId || null,
      deferBadgePrint: deferBadgePrint === true, actor: getActorLabel(context), req, resolveAttendee });
  }

  /** Best-effort latest badge job for the attendee resolve response. */
  async function latestJobFor(context, resolved) {
    try {
      const bookingId = resolved?.booking?.id;
      if (!bookingId) return null;
      const job = await latestAttendeeJob(db(), context.tenantId, resolved.type === 'complex' ? 'complex' : 'simple', bookingId);
      return job ? await presentJobWithStation(db(), context.tenantId, job) : null;
    } catch {
      return null;
    }
  }

  return { handleGet, handlePost, afterMark, latestJobFor };
}
