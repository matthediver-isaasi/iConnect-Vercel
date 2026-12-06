// Stateless preview receipts: no attendee images/data are stored in the key.
// The receipt is domain-separated from sessions and binds the exact hub payload.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { renderBadge } from '../../shared/badgeRenderer/index.js';
import {
  PrintError, assertStationForEvent, badgeJobKey, buildAttendeePayload, enqueueFirstBadgeSnapshot,
  findJobByKey, isDemoStation, assertPhysicalStation, latestAttendeeJob, loadJob, loadSettings, loadStationRow, presentJobWithStation, stationTemplateId,
} from './printStations.js';

const TTL_MS = 5 * 60 * 1000;
const stale = () => new PrintError(409, 'Badge preview has changed or expired. Refresh the preview.', 'BADGE_PREVIEW_STALE');
const canonical = value => JSON.stringify(sort(value));
function sort(value) {
  if (Array.isArray(value)) return value.map(sort);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, sort(value[key])]));
  return value;
}
function secretFor(env) {
  if (!env.SESSION_SECRET) throw new PrintError(503, 'Badge preview is not configured.', 'BADGE_PREVIEW_UNAVAILABLE');
  return env.SESSION_SECRET;
}
const sign = (body, secret) => createHmac('sha256', secret).update(`badge-preview-v1:${body}`).digest('base64url');
function digest(candidate, tenantId, attendeeToken) {
  return createHash('sha256').update(canonical({
    tenantId, tokenHash: createHash('sha256').update(attendeeToken).digest('hex'),
    eventType: candidate.eventType, eventId: candidate.eventId, bookingId: candidate.bookingId,
    stationId: candidate.station.id, hubId: candidate.station.print_hub_id || null,
    printerConfig: candidate.station.printer_config || {},
    payload: candidate.built.payload, copies: candidate.settings.defaultCopies,
  })).digest('hex');
}
function receipt(candidate, tenantId, attendeeToken, env, now) {
  const exp = now + TTL_MS;
  const body = Buffer.from(JSON.stringify({ v: 1, exp, digest: digest(candidate, tenantId, attendeeToken) })).toString('base64url');
  return { previewKey: `${body}.${sign(body, secretFor(env))}`, expiresAt: new Date(exp).toISOString() };
}
function verifyReceipt(key, env, now) {
  if (typeof key !== 'string' || key.length > 1024) throw stale();
  const parts = key.split('.');
  if (parts.length !== 2) throw stale();
  const expected = Buffer.from(sign(parts[0], secretFor(env)));
  const actual = Buffer.from(parts[1]);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw stale();
  let claims;
  try { claims = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')); } catch { throw stale(); }
  if (claims.v !== 1 || !Number.isFinite(claims.exp) || claims.exp <= now || claims.exp > now + TTL_MS) throw stale();
  return claims;
}

async function candidateFor({ db, context, resolved, printStationId, req, resolveAttendee }) {
  const tenantId = context.tenantId;
  if (!resolved || resolved.tenantId !== tenantId) throw new PrintError(404, 'Invalid check-in token');
  const eventType = resolved.type === 'complex' ? 'complex' : 'simple';
  const eventId = resolved.event?.id;
  const bookingId = resolved.booking?.id;
  if (!eventId || !bookingId) throw new PrintError(400, 'This attendee cannot be printed.');
  const settings = await loadSettings(db, tenantId, eventType, eventId);
  if (!settings) throw new PrintError(404, 'Badge printing is not available.', 'NOT_INSTALLED');
  if (!settings.enabled) throw new PrintError(409, 'Badge printing is turned off for this event.');
  if (resolved.attendee?.badge === false) throw new PrintError(409, 'This attendee does not need a badge.');
  const station = await loadStationRow(db, tenantId, printStationId);
  assertStationForEvent(station, eventType, eventId);
  const kind = eventType === 'complex' ? 'complex_event_booking' : 'booking';
  const first = isDemoStation(station) ? null : await findJobByKey(db, badgeJobKey(tenantId, kind, bookingId));
  // An existing first print owns the snapshot. Do not imply a fresh first print
  // can be created after cancellation/failure: use the explicit retry/reprint UI.
  const latest = first ? (await latestAttendeeJob(db, tenantId, eventType, bookingId) || first) : null;
  const job = latest ? await loadJob(db, tenantId, latest.id, { withPayload: true }) : null;
  const built = job ? {
    payload: job.render_payload, templateId: job.badge_template_id,
    templateVersion: job.badge_template_version, displayName: job.display_name,
  } : await buildAttendeePayload({
    db, tenantId, templateId: stationTemplateId(station, settings), kind: eventType, bookingId, req, resolveAttendee,
  });
  return { eventType, eventId, bookingId, settings, station, built, first, job };
}

export async function previewBadgeForResolved(options) {
  const { db, context, attendeeToken, env = process.env, now = Date.now(), render = renderBadge } = options;
  secretFor(env);
  const candidate = await candidateFor(options);
  const { built, station, job } = candidate;
  const image = await render(built.payload, { format: 'png', target: 'preview', dpi: 150 });
  const outputMode = built.payload.definition.print_profile.output_mode;
  const printerImage = outputMode === 'variable_only'
    ? await render(built.payload, { format: 'png', target: 'print', dpi: 150 }) : null;
  const dataUrl = output => `data:image/png;base64,${Buffer.from(output.body).toString('base64')}`;
  return {
    ...receipt(candidate, context.tenantId, attendeeToken, env, now),
    attendeeName: built.displayName || resolvedName(options.resolved),
    station: { id: station.id, name: station.name, isDemo: isDemoStation(station) },
    isDemo: isDemoStation(station),
    badge: { imageDataUrl: dataUrl(image), printerOutputImageDataUrl: printerImage ? dataUrl(printerImage) : null,
      widthMm: image.width_mm, heightMm: image.height_mm, outputMode },
    existingJob: job ? await presentJobWithStation(db, context.tenantId, job) : null,
    canPrint: !isDemoStation(station) && !candidate.first,
  };
}
const resolvedName = resolved => resolved?.attendee?.name || '';

export async function printPreviewedBadge(options) {
  const { db, context, attendeeToken, previewKey, actor, env = process.env, now = Date.now() } = options;
  const claims = verifyReceipt(previewKey, env, now);
  // Re-resolve authoritative data, then queue that same object (no rebuild).
  let candidate;
  try { candidate = await candidateFor(options); } catch (error) {
    if (error instanceof PrintError && error.status === 422) throw stale();
    throw error;
  }
  if (claims.digest !== digest(candidate, context.tenantId, attendeeToken)) throw stale();
  assertPhysicalStation(candidate.station);
  if (candidate.first) {
    const existing = await presentJobWithStation(db, context.tenantId, candidate.job);
    return { job: candidate.job, created: false, stationName: existing.stationName };
  }
  const result = await enqueueFirstBadgeSnapshot({
    db, tenantId: context.tenantId, eventType: candidate.eventType, bookingId: candidate.bookingId,
    station: candidate.station, settings: candidate.settings, actor, built: candidate.built,
  });
  // Another desk may win first-print idempotency between validation and the
  // RPC. Do not report a different winning snapshot as the previewed badge.
  if (!result.created) {
    const winner = await loadJob(db, context.tenantId, result.job.id, { withPayload: true });
    if (canonical(winner.render_payload) !== canonical(candidate.built.payload)
      || winner.copies !== candidate.settings.defaultCopies) throw stale();
  }
  return { ...result, stationName: candidate.station.name };
}
