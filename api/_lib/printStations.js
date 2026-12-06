// Badge Print Stations: settings, station status, immutable print jobs and the
// check-in hook. Check-in never depends on anything here: callers run these
// helpers only after a check-in has succeeded and report the outcome
// separately (printAfterCheckin never throws).
import { randomUUID } from 'node:crypto';
import {
  BadgeTemplateError, badgeSampleValues, buildRenderPayload, normalizeBadgeDefinition, referencedBadgeAssets, requiredBadgeFields,
} from '../../shared/badgeRenderer/index.js';
import { BadgeResolutionError, resolveBadgeFieldsForAttendee } from './badgeFieldResolver.js';
import { resolveManualBadgeFields } from './manualBadgeResolver.js';

export const PRINT_STATIONS_CAPABILITY = 'events.print-stations';
export const HUB_ONLINE_SECONDS = 45;
export const HUB_DEGRADED_SECONDS = 180;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const STATION_QR = /^[A-Za-z0-9_-]{4,128}$/;
export const isDemoStation = row => row?.printer_config?.is_demo === true;
export function assertPhysicalStation(row) {
  if (isDemoStation(row)) throw new PrintError(409,
    'Demo only — nothing will print. Use the badge preview.', 'DEMO_STATION');
}
export const ACTIVE_STATUSES = ['CREATED', 'QUEUED', 'DISPATCHED', 'RECEIVED_BY_HUB', 'PRINTING', 'RETRY_WAITING'];
export const JOB_COLUMNS = 'id, job_number, tenant_id, event_type, event_id, attendee_kind, attendee_id, display_name, print_station_id, '
  + 'print_hub_id, badge_template_id, badge_template_version, job_type, status, copies, render_version, created_at, queued_at, '
  + 'dispatched_at, received_at, printing_at, printed_at, failed_at, cancelled_at, updated_at, attempt_count, last_error_code, '
  + 'last_error_message, created_by_user_id, original_job_id, retry_of_job_id, superseded_by_job_id, is_reprint, reprint_mode, '
  + 'reprint_reason, cancel_reason';

const PRINTER_LABELS = {
  READY: 'Ready', IDLE: 'Ready', BUSY: 'Busy', PRINTING: 'Printing', OFFLINE: 'Offline', OUT_OF_MEDIA: 'Out of labels',
  LOW_INK: 'Low ink', ERROR: 'Error', NOT_CONNECTED: 'Not connected', UNKNOWN: 'Unknown',
};

export class PrintError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}

export function printDbError(error, fallback = 'Print request failed') {
  if (error instanceof PrintError) return error;
  if (error instanceof BadgeTemplateError) return new PrintError(422, error.message);
  if (error?.code === 'PT409') return new PrintError(409, error.message || 'This print job changed elsewhere. Reload and try again.');
  if (error?.code === 'PT429') return new PrintError(429, error.message || 'Too many requests');
  if (error?.code === '42501') return new PrintError(403, error.message || 'Access denied');
  if (error?.code === 'P0002') return new PrintError(404, error.message || 'Not found');
  if (error?.code === '22023' || error?.code === '23514') return new PrintError(400, error.message || 'Invalid request');
  if (error?.code === '23505') return new PrintError(409, 'That value is already in use');
  if (isNotInstalled(error)) return new PrintError(503, 'Badge printing is not installed yet. Ask the platform owner to apply the print station migration.', 'NOT_INSTALLED');
  return new PrintError(500, fallback);
}

export function isNotInstalled(error) {
  return ['42P01', 'PGRST205', '42883', 'PGRST202'].includes(error?.code);
}

/** Online/Degraded/Offline from heartbeat age only (never from disconnect events). */
export function deriveHubStatus(lastHeartbeatAt, now = Date.now()) {
  if (!lastHeartbeatAt) return 'offline';
  const seen = new Date(lastHeartbeatAt).getTime();
  if (!Number.isFinite(seen)) return 'offline';
  const age = Math.max(0, (Number(now) - seen) / 1000);
  if (age <= HUB_ONLINE_SECONDS) return 'online';
  if (age <= HUB_DEGRADED_SECONDS) return 'degraded';
  return 'offline';
}

export function printerStatusLabel(status) {
  if (!status) return null;
  return PRINTER_LABELS[status] || status.charAt(0) + status.slice(1).toLowerCase().replace(/_/g, ' ');
}

export function eventTypeOf(value) {
  return value === 'complex' ? 'complex' : value === 'simple' ? 'simple' : null;
}

export const DEFAULT_SETTINGS = Object.freeze({
  enabled: false, trigger: 'automatic', requireStation: false, allowReprints: true, defaultCopies: 1, defaultTemplateId: null,
});

export function presentSettings(row) {
  if (!row) return { ...DEFAULT_SETTINGS };
  return {
    enabled: !!row.enabled, trigger: row.print_trigger === 'manual' ? 'manual' : 'automatic',
    requireStation: !!row.require_station, allowReprints: row.allow_reprints !== false,
    defaultCopies: Number(row.default_copies) || 1, defaultTemplateId: row.default_template_id || null,
    updatedAt: row.updated_at || null,
  };
}

/** Returns settings, or null when the feature is not installed. */
export async function loadSettings(db, tenantId, eventType, eventId) {
  const { data, error } = await db.from('event_badge_print_settings')
    .select('enabled, print_trigger, default_template_id, require_station, allow_reprints, default_copies, updated_at')
    .eq('tenant_id', tenantId).eq('event_type', eventType).eq('event_id', eventId).maybeSingle();
  if (error) {
    if (isNotInstalled(error)) return null;
    throw printDbError(error, 'Could not load badge printing settings');
  }
  return presentSettings(data);
}

export async function loadStations(db, tenantId, { eventType = null, eventId = null, stationId = null } = {}) {
  const { data, error } = await db.rpc('print_station_overview', {
    p_tenant: tenantId, p_event_type: eventType, p_event: eventId, p_station: stationId,
  });
  if (error) throw printDbError(error, 'Could not load print stations');
  return data || [];
}

/** Annotates station rows with whether their assigned hub still holds an unrevoked credential. */
export async function withHubCredentials(db, tenantId, rows) {
  const hubIds = [...new Set((rows || []).map(r => r.print_hub_id).filter(Boolean))];
  if (!hubIds.length) return rows || [];
  const { data, error } = await db.from('print_hub_credential').select('hub_id')
    .eq('tenant_id', tenantId).in('hub_id', hubIds).is('revoked_at', null);
  if (error) throw printDbError(error, 'Could not check Print Hub access');
  const active = new Set((data || []).map(c => c.hub_id));
  return rows.map(r => (r.print_hub_id ? { ...r, hub_credential_active: active.has(r.print_hub_id) } : r));
}

/** Full admin view of a station (brief section 5). */
export function presentStationAdmin(row, now = Date.now()) {
  return {
    id: row.id, eventType: row.event_type, eventId: row.event_id, name: row.name, description: row.description || null,
    isDemo: isDemoStation(row),
    enabled: !!row.enabled, printHubId: row.print_hub_id || null, printerConfig: row.printer_config || {},
    badgeTemplateId: row.badge_template_id || null, templateName: row.template_name || null,
    templateVersion: row.template_version ?? null, qrCode: row.qr_code,
    hub: row.print_hub_id ? {
      id: row.print_hub_id, hubCode: row.hub_code, name: row.hub_name, softwareVersion: row.hub_software_version || null,
      lastHeartbeatAt: row.hub_last_heartbeat_at || null,
    } : null,
    // null when the caller did not check credentials; false means the assigned hub's access was revoked.
    credentialActive: row.print_hub_id && typeof row.hub_credential_active === 'boolean' ? row.hub_credential_active : null,
    hubStatus: row.print_hub_id ? deriveHubStatus(row.hub_last_heartbeat_at, now) : 'offline',
    hubLastSeenAt: row.hub_last_heartbeat_at || null,
    printerName: row.printer_name || null, printerType: row.printer_type || null,
    printerStatus: row.printer_status || null, printerStatusLabel: printerStatusLabel(row.printer_status),
    queueCount: row.queue_count ?? 0, printedCount: row.printed_count ?? 0, failedCount: row.failed_count ?? 0,
    lastPrintedAt: row.last_printed_at || null, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

/** Check-in device view (mobile/PRINT-STATIONS.md Station). */
export function presentStationForCheckin(row, now = Date.now()) {
  const full = presentStationAdmin(row, now);
  return {
    id: full.id, name: full.name, description: full.description, enabled: full.enabled, hubStatus: full.hubStatus,
    isDemo: full.isDemo,
    hubLastSeenAt: full.hubLastSeenAt, printerStatus: full.printerStatus, printerStatusLabel: full.printerStatusLabel,
    queueCount: full.queueCount, templateName: full.templateName,
    // false when the assigned hub's access was revoked (badges sent here cannot print); null when unchecked.
    credentialActive: full.credentialActive,
  };
}

/** Job view shared by the check-in app and the admin queue. */
export function presentJob(job, stationName = null) {
  if (!job) return null;
  return {
    id: job.id, jobNumber: job.job_number ?? null, status: job.status, jobType: job.job_type,
    stationId: job.print_station_id || null, stationName: stationName ?? job.station_name ?? null,
    isReprint: !!job.is_reprint, originalJobId: job.original_job_id || null, retryOfJobId: job.retry_of_job_id || null,
    attemptCount: job.attempt_count ?? 0, lastErrorCode: job.last_error_code || null,
    lastErrorMessage: job.last_error_message || null, createdAt: job.created_at || null, updatedAt: job.updated_at || null,
  };
}

export function presentJobAdmin(job, stationName = null) {
  return {
    ...presentJob(job, stationName),
    eventType: job.event_type, eventId: job.event_id, attendeeKind: job.attendee_kind || null, attendeeId: job.attendee_id || null,
    displayName: job.display_name || null, printHubId: job.print_hub_id || null, copies: job.copies,
    badgeTemplateId: job.badge_template_id || null, badgeTemplateVersion: job.badge_template_version ?? null,
    renderVersion: job.render_version, queuedAt: job.queued_at || null, dispatchedAt: job.dispatched_at || null,
    receivedAt: job.received_at || null, printingAt: job.printing_at || null, printedAt: job.printed_at || null,
    failedAt: job.failed_at || null, cancelledAt: job.cancelled_at || null, createdBy: job.created_by_user_id || null,
    supersededByJobId: job.superseded_by_job_id || null, reprintMode: job.reprint_mode || null,
    reprintReason: job.reprint_reason || null, cancelReason: job.cancel_reason || null,
  };
}

async function stationName(db, tenantId, stationId) {
  if (!stationId) return null;
  const { data } = await db.from('print_station').select('name').eq('tenant_id', tenantId).eq('id', stationId).maybeSingle();
  return data?.name || null;
}

export async function loadJob(db, tenantId, jobId, { withPayload = false } = {}) {
  if (!UUID.test(String(jobId || ''))) throw new PrintError(404, 'Print job not found');
  const { data, error } = await db.from('print_job').select(withPayload ? `${JOB_COLUMNS}, render_payload` : JOB_COLUMNS)
    .eq('tenant_id', tenantId).eq('id', jobId).maybeSingle();
  if (error) throw printDbError(error, 'Could not load the print job');
  if (!data) throw new PrintError(404, 'Print job not found');
  return data;
}

export async function presentJobWithStation(db, tenantId, job) {
  return presentJob(job, await stationName(db, tenantId, job.print_station_id));
}

export async function loadStationRow(db, tenantId, stationId) {
  if (!UUID.test(String(stationId || ''))) throw new PrintError(404, 'Print Station not found');
  const [row] = await loadStations(db, tenantId, { stationId });
  if (!row) throw new PrintError(404, 'Print Station not found');
  return row;
}

/** Load a published template version and its images for a station. */
export async function loadTemplateForPrint(db, tenantId, templateId) {
  if (!templateId) throw new PrintError(422, 'No badge template is assigned to this Print Station or event.', 'NO_TEMPLATE');
  const { data: template, error } = await db.from('badge_template').select('id, name, current_version')
    .eq('tenant_id', tenantId).eq('id', templateId).maybeSingle();
  if (error) throw printDbError(error, 'Could not load the badge template');
  if (!template) throw new PrintError(422, 'The assigned badge template no longer exists.', 'NO_TEMPLATE');
  if (!template.current_version) throw new PrintError(422, `Publish "${template.name}" before printing with it.`, 'NO_TEMPLATE');
  const { data: version, error: versionError } = await db.from('badge_template_version').select('version, definition')
    .eq('tenant_id', tenantId).eq('template_id', template.id).eq('version', template.current_version).maybeSingle();
  if (versionError || !version) throw printDbError(versionError, 'Could not load the badge template');
  const definition = normalizeBadgeDefinition(version.definition);
  const refs = referencedBadgeAssets(definition);
  const assets = {};
  if (refs.length) {
    const { data: rows, error: assetError } = await db.from('badge_template_asset').select('id, sha256, mime_type, content_base64')
      .eq('tenant_id', tenantId).in('id', refs.map(ref => ref.asset_id));
    if (assetError) throw printDbError(assetError, 'Could not load badge images');
    const byId = new Map((rows || []).map(row => [row.id, row]));
    for (const ref of refs) {
      const row = byId.get(ref.asset_id);
      if (!row || row.sha256 !== ref.asset_sha256) throw new PrintError(422, 'A badge image in this template is missing. Fix the template and publish it again.', 'TEMPLATE_ASSET');
      assets[row.id] = { mime_type: row.mime_type, data_base64: row.content_base64, sha256: row.sha256 };
    }
  }
  return { template, version: version.version, definition, assets };
}

export function stationTemplateId(station, settings) {
  return station.badge_template_id || settings?.defaultTemplateId || null;
}

/** Resolve attendee data into an immutable render payload. */
export async function buildAttendeePayload({ db, tenantId, templateId, kind, bookingId, req, resolveAttendee }) {
  const loaded = await loadTemplateForPrint(db, tenantId, templateId);
  let resolved;
  try {
    const resolver = resolveAttendee || (kind === 'manual_badge' ? resolveManualBadgeFields : resolveBadgeFieldsForAttendee);
    resolved = await resolver({ db, tenantId, kind, bookingId, fields: requiredBadgeFields(loaded.definition), req });
  } catch (error) {
    if (error instanceof BadgeResolutionError) throw new PrintError(error.status || 422, error.message);
    throw error;
  }
  const payload = buildRenderPayload({
    template: { id: loaded.template.id, version: loaded.version, name: loaded.template.name },
    definition: loaded.definition, values: resolved.values, assets: loaded.assets,
  });
  return { payload, templateId: loaded.template.id, templateVersion: loaded.version, displayName: resolved.attendee?.name || null };
}

async function createJobRpc(db, args) {
  const { data, error } = await db.rpc('print_job_create', args);
  if (error) throw printDbError(error, 'Could not create the print job');
  const row = Array.isArray(data) ? data[0] : data;
  if (!row?.job) throw new PrintError(500, 'Could not create the print job');
  return { job: row.job, created: !!row.created };
}

export const badgeJobKey = (tenantId, attendeeKind, attendeeId) => `badge:${tenantId}:${attendeeKind}:${attendeeId}`;
const attendeeKindFor = eventType => (eventType === 'complex' ? 'complex_event_booking' : 'booking');

export async function findJobByKey(db, key) {
  const { data, error } = await db.from('print_job').select(JOB_COLUMNS).eq('idempotency_key', key).maybeSingle();
  if (error) throw printDbError(error, 'Could not load the print job');
  return data || null;
}

/** Latest badge job for an attendee (for already-checked-in attendees). */
export async function latestAttendeeJob(db, tenantId, eventType, bookingId) {
  const { data, error } = await db.from('print_job').select(JOB_COLUMNS).eq('tenant_id', tenantId)
    .eq('attendee_kind', attendeeKindFor(eventType)).eq('attendee_id', bookingId).eq('job_type', 'badge')
    .order('job_number', { ascending: false }).limit(1);
  if (error) {
    if (isNotInstalled(error)) return null;
    throw printDbError(error);
  }
  return data?.[0] || null;
}

/**
 * Latest badge job per booking for the check-in dashboard rows. Returns an
 * empty map when printing is not installed. Station names are included.
 */
export async function latestAttendeeJobsByBooking(db, tenantId, eventType, bookingIds) {
  const ids = [...new Set((bookingIds || []).filter(Boolean))];
  const latest = new Map();
  if (!ids.length) return latest;
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db.from('print_job').select(JOB_COLUMNS).eq('tenant_id', tenantId)
      .eq('attendee_kind', attendeeKindFor(eventType)).in('attendee_id', ids.slice(i, i + 200)).eq('job_type', 'badge')
      .order('job_number', { ascending: false }).limit(1000);
    if (error) {
      if (isNotInstalled(error)) return latest;
      throw printDbError(error);
    }
    for (const row of data || []) if (!latest.has(row.attendee_id)) latest.set(row.attendee_id, row);
  }
  const stationIds = [...new Set([...latest.values()].map(j => j.print_station_id).filter(Boolean))];
  const names = new Map();
  if (stationIds.length) {
    const { data } = await db.from('print_station').select('id, name').eq('tenant_id', tenantId).in('id', stationIds);
    for (const s of data || []) names.set(s.id, s.name);
  }
  const out = new Map();
  for (const [bookingId, job] of latest) out.set(bookingId, presentJob(job, names.get(job.print_station_id) || null));
  return out;
}

export function assertStationForEvent(station, eventType, eventId) {
  if (station.event_type !== eventType || station.event_id !== eventId) {
    throw new PrintError(409, 'This Print Station belongs to a different event. Choose a station for this event.', 'WRONG_EVENT');
  }
  if (!station.enabled) throw new PrintError(409, 'This Print Station is disabled. Choose another station.', 'STATION_DISABLED');
}

/**
 * The first badge for an attendee. One per attendee, whichever path creates
 * it (automatic check-in or manual Print Badge); repeats return the same job.
 */
export async function createFirstBadgeJob({ db, tenantId, eventType, eventId, bookingId, stationId, settings, actor, req, resolveAttendee }) {
  const station = await loadStationRow(db, tenantId, stationId);
  assertStationForEvent(station, eventType, eventId);
  assertPhysicalStation(station);
  const attendeeKind = attendeeKindFor(eventType);
  const key = badgeJobKey(tenantId, attendeeKind, bookingId);
  const existing = await findJobByKey(db, key);
  if (existing) return { job: existing, created: false, station };
  const built = await buildAttendeePayload({ db, tenantId, templateId: stationTemplateId(station, settings), kind: eventType, bookingId, req, resolveAttendee });
  return enqueueFirstBadgeSnapshot({ db, tenantId, eventType, bookingId, station, settings, actor, built });
}

/** Queue the exact validated snapshot; never resolve or rebuild it here. */
export async function enqueueFirstBadgeSnapshot({ db, tenantId, eventType, bookingId, station, settings, actor, built }) {
  assertPhysicalStation(station);
  const attendeeKind = attendeeKindFor(eventType);
  const key = badgeJobKey(tenantId, attendeeKind, bookingId);
  const result = await createJobRpc(db, {
    p_tenant: tenantId, p_station: station.id, p_attendee_kind: attendeeKind, p_attendee: bookingId,
    p_display_name: built.displayName, p_job_type: 'badge', p_copies: settings.defaultCopies || 1, p_payload: built.payload,
    p_render_version: built.payload.render_version, p_template: built.templateId, p_template_version: built.templateVersion,
    p_key: key, p_actor: actor, p_original_job: null, p_reprint_mode: null, p_reason: null,
  });
  return { ...result, station };
}

function attendeeFromResolved(resolved) {
  return {
    eventType: resolved.type === 'complex' ? 'complex' : 'simple',
    eventId: resolved.event?.id || null,
    bookingId: resolved.booking?.id || null,
    badge: resolved.attendee?.badge !== false,
  };
}

/**
 * Check-in hook. Runs after a successful mark and never throws: the check-in
 * result is already final and is reported separately from this outcome.
 */
export async function printAfterCheckin({ db, context, resolved, printStationId, deferBadgePrint = false, actor, req, resolveAttendee, log = console }) {
  try {
    const attendee = attendeeFromResolved(resolved);
    if (!attendee.eventId || !attendee.bookingId) return { outcome: 'not_eligible', job: null };
    const settings = await loadSettings(db, context.tenantId, attendee.eventType, attendee.eventId);
    if (!settings || !settings.enabled) return { outcome: 'disabled', job: null };
    if (!attendee.badge) return { outcome: 'not_eligible', job: null, message: 'This attendee does not need a badge.' };
    if (!printStationId) {
      return { outcome: 'no_station', job: null,
        message: settings.requireStation ? 'Choose a Print Station to print this badge.' : undefined };
    }
    if (!UUID.test(String(printStationId))) return { outcome: 'error', job: null, message: 'Print Station not found.' };
    const station = await loadStationRow(db, context.tenantId, printStationId);
    assertStationForEvent(station, attendee.eventType, attendee.eventId);
    if (isDemoStation(station)) return { outcome: 'demo', isDemo: true, job: null,
      message: 'Demo only — nothing will print. Use the badge preview.' };
    if (deferBadgePrint === true || settings.trigger === 'manual') {
      const latest = await latestAttendeeJob(db, context.tenantId, attendee.eventType, attendee.bookingId);
      return { outcome: 'manual', job: latest ? await presentJobWithStation(db, context.tenantId, latest) : null };
    }
    const result = await createFirstBadgeJob({
      db, tenantId: context.tenantId, eventType: attendee.eventType, eventId: attendee.eventId, bookingId: attendee.bookingId,
      stationId: printStationId, settings, actor, req, resolveAttendee,
    });
    return { outcome: result.created ? 'job_created' : 'existing_job', job: presentJob(result.job, result.station.name) };
  } catch (error) {
    const known = error instanceof PrintError || error instanceof BadgeTemplateError;
    if (!known) log.error?.('[print-stations] check-in print failed:', error?.message || error);
    return { outcome: 'error', job: null,
      message: known ? error.message : 'The badge could not be sent to the printer. The check-in was recorded.' };
  }
}

/** Manual Print Badge (manual trigger, or no job yet). */
export async function printBadgeForResolved({ db, context, resolved, printStationId, actor, req, resolveAttendee }) {
  const attendee = attendeeFromResolved(resolved);
  if (!attendee.eventId || !attendee.bookingId) throw new PrintError(400, 'This attendee cannot be printed.');
  const settings = await loadSettings(db, context.tenantId, attendee.eventType, attendee.eventId);
  if (!settings) throw new PrintError(404, 'Badge printing is not available.', 'NOT_INSTALLED');
  if (!settings.enabled) throw new PrintError(409, 'Badge printing is turned off for this event.');
  if (!attendee.badge) throw new PrintError(409, 'This attendee does not need a badge.');
  const result = await createFirstBadgeJob({
    db, tenantId: context.tenantId, eventType: attendee.eventType, eventId: attendee.eventId, bookingId: attendee.bookingId,
    stationId: printStationId, settings, actor, req, resolveAttendee,
  });
  return { job: result.job, created: result.created, stationName: result.station.name };
}

export async function retryJob({ db, tenantId, jobId, printStationId, actor }) {
  if (printStationId != null && !UUID.test(String(printStationId))) throw new PrintError(404, 'Print Station not found');
  await loadJob(db, tenantId, jobId);
  const { data, error } = await db.rpc('print_job_retry', { p_tenant: tenantId, p_job: jobId, p_station: printStationId || null, p_actor: actor });
  if (error) throw printDbError(error, 'Could not retry the print job');
  const row = Array.isArray(data) ? data[0] : data;
  return { job: row.job, created: !!row.created };
}

export async function cancelJob({ db, tenantId, jobId, reason, actor }) {
  await loadJob(db, tenantId, jobId);
  const { data, error } = await db.rpc('print_job_cancel', {
    p_tenant: tenantId, p_job: jobId, p_reason: reason ? String(reason).slice(0, 500) : null, p_actor: actor,
  });
  if (error) throw printDbError(error, 'Could not cancel the print job');
  return data;
}

/**
 * Reprint Original (replays the original immutable payload) or Reprint with
 * Current Details (resolves fresh data). Concurrent duplicate requests for the
 * same original map to the same idempotency key and produce one job.
 */
export async function reprintJob({ db, tenantId, jobId, mode, reason, printStationId, actor, req, resolveAttendee }) {
  if (!['original', 'current'].includes(mode)) throw new PrintError(400, 'Choose Reprint Original or Reprint with Current Details');
  const selected = await loadJob(db, tenantId, jobId);
  const root = selected.original_job_id ? await loadJob(db, tenantId, selected.original_job_id, { withPayload: true })
    : await loadJob(db, tenantId, selected.id, { withPayload: true });
  if (root.job_type !== 'badge' || !root.attendee_id) throw new PrintError(409, 'Only attendee badges can be reprinted.');
  const settings = await loadSettings(db, tenantId, root.event_type, root.event_id);
  if (!settings?.enabled) throw new PrintError(409, 'Badge printing is turned off for this event.');
  if (!settings.allowReprints) throw new PrintError(409, 'Reprints are turned off for this event.');
  const station = await loadStationRow(db, tenantId, printStationId || root.print_station_id);
  assertStationForEvent(station, root.event_type, root.event_id);
  assertPhysicalStation(station);

  const { count, error: countError } = await db.from('print_job').select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId).eq('original_job_id', root.id).eq('is_reprint', true).is('retry_of_job_id', null);
  if (countError) throw printDbError(countError);
  const key = `reprint:${tenantId}:${root.id}:${(count || 0) + 1}`;

  let payload = root.render_payload, templateId = root.badge_template_id, templateVersion = root.badge_template_version;
  let displayName = root.display_name;
  if (mode === 'current') {
    const built = await buildAttendeePayload({ db, tenantId, templateId: stationTemplateId(station, settings),
      kind: root.attendee_kind === 'manual_badge' ? 'manual_badge' : root.event_type, bookingId: root.attendee_id, req, resolveAttendee });
    ({ payload, templateId, templateVersion, displayName } = built);
  }
  const result = await createJobRpc(db, {
    p_tenant: tenantId, p_station: station.id, p_attendee_kind: root.attendee_kind, p_attendee: root.attendee_id,
    p_display_name: displayName, p_job_type: 'badge', p_copies: settings.defaultCopies || root.copies || 1, p_payload: payload,
    p_render_version: payload.render_version, p_template: templateId, p_template_version: templateVersion, p_key: key,
    p_actor: actor, p_original_job: root.id, p_reprint_mode: mode, p_reason: reason ? String(reason).slice(0, 500) : null,
  });
  return { ...result, stationName: station.name };
}

/** Test print with fictional sample data only (never attendee data). */
export async function testPrint({ db, tenantId, stationId, templateId, requestId, actor }) {
  const station = await loadStationRow(db, tenantId, stationId);
  assertPhysicalStation(station);
  if (!station.enabled) throw new PrintError(409, 'This Print Station is disabled.');
  const settings = await loadSettings(db, tenantId, station.event_type, station.event_id);
  const chosen = templateId && UUID.test(String(templateId)) ? templateId : stationTemplateId(station, settings);
  const loaded = await loadTemplateForPrint(db, tenantId, chosen);
  const payload = buildRenderPayload({
    template: { id: loaded.template.id, version: loaded.version, name: loaded.template.name },
    definition: loaded.definition,
    values: badgeSampleValues({ attendee_number: 'TEST-PRINT', qr_code: 'TEST PRINT - NOT A CHECK-IN CODE' }),
    assets: loaded.assets,
  });
  const request = /^[A-Za-z0-9_-]{8,80}$/.test(String(requestId || '')) ? requestId : randomUUID();
  const result = await createJobRpc(db, {
    p_tenant: tenantId, p_station: station.id, p_attendee_kind: null, p_attendee: null, p_display_name: 'Test print',
    p_job_type: 'test_badge', p_copies: 1, p_payload: payload, p_render_version: payload.render_version,
    p_template: loaded.template.id, p_template_version: loaded.version, p_key: `test:${tenantId}:${station.id}:${request}`,
    p_actor: actor, p_original_job: null, p_reprint_mode: null, p_reason: null,
  });
  return { ...result, stationName: station.name };
}

export async function stationByQr(db, tenantId, code) {
  if (!STATION_QR.test(String(code || ''))) throw new PrintError(400, 'Not a Print Station code');
  const { data, error } = await db.from('print_station').select('id').eq('tenant_id', tenantId).eq('qr_code', code).maybeSingle();
  if (error) throw printDbError(error, 'Could not look up the Print Station');
  if (!data) throw new PrintError(404, 'Print Station not found');
  return loadStationRow(db, tenantId, data.id);
}

export async function eventTitle(db, tenantId, eventType, eventId) {
  const { data } = await db.from(eventType === 'complex' ? 'complex_event' : 'event').select('title')
    .eq('tenant_id', tenantId).eq('id', eventId).maybeSingle();
  return data?.title || null;
}

export const actorLabel = context => (context?.tenantUserId && !context?.memberId ? `tenant_user:${context.tenantUserId}`
  : context?.memberId ? `member:${context.memberId}` : context?.tenantUserId ? `tenant_user:${context.tenantUserId}` : 'unknown');
