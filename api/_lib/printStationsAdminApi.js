// Print Stations admin API (hubs, stations, event settings, queue, reporting).
// Tenant-scoped and gated by the fail-closed events.print-stations capability.
import { sampleFlag } from './sampleMarker.js';
import { randomBytes } from 'node:crypto';
import { supabase as defaultSupabase } from './database.js';
import { getTenantContext } from './tenantContext.js';
import { isResourceExcluded } from './roleVisibility.js';
import { normalizePairingCode, pairingCodeHash } from './printHubProtocol.js';
import {
  ACTIVE_STATUSES, PRINT_STATIONS_CAPABILITY, PrintError, UUID, actorLabel, cancelJob, deriveHubStatus, eventTypeOf, loadJob,
  loadSettings, loadStations, presentJobAdmin, presentSettings, presentStationAdmin, printDbError, printerStatusLabel, reprintJob,
  retryJob, testPrint, withHubCredentials,
} from './printStations.js';
import { staffRealtimeSession } from './printStaffRealtime.js';
import { badgeSampleValues, buildRenderPayload, renderBadge } from '../../shared/badgeRenderer/index.js';
import { isDemoStation, loadStationRow, loadTemplateForPrint, stationTemplateId } from './printStations.js';

async function loadStationsAdmin(db, tenantId, scope) {
  return withHubCredentials(db, tenantId, await loadStations(db, tenantId, scope));
}

const STATUSES = new Set([...ACTIVE_STATUSES, 'PRINTED', 'FAILED', 'CANCELLED']);

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body || '{}'); } catch { throw new PrintError(400, 'Invalid JSON request body'); }
  }
  return {};
}

export async function authorizePrintStations(req, { db, getContext }) {
  const context = await getContext(req);
  if (!context?.isAuthenticated || !context.tenantId || context.tenantMismatch) throw new PrintError(401, 'Authentication required');
  // Tenant-dashboard status alone is not this capability: a configurable role is required.
  if (!context.roleId) throw new PrintError(403, 'Print Station access required');
  const { data: role, error } = await db.from('role').select('excluded_features')
    .eq('id', context.roleId).eq('tenant_id', context.tenantId).maybeSingle();
  if (error || !role) throw new PrintError(403, 'Print Station access required');
  const exclusions = [
    ...(Array.isArray(role.excluded_features) ? role.excluded_features : []),
    ...(Array.isArray(context.memberExcludedFeatures) ? context.memberExcludedFeatures : []),
  ];
  if (isResourceExcluded(exclusions, PRINT_STATIONS_CAPABILITY)) throw new PrintError(403, 'Print Station access required');
  return context;
}

function eventScope(source, { required = true } = {}) {
  const eventType = eventTypeOf(source?.eventType);
  const eventId = String(source?.eventId || '');
  if (!eventType || !UUID.test(eventId)) {
    if (!required) return null;
    throw new PrintError(400, 'Choose an event (eventType simple|complex and eventId)');
  }
  return { eventType, eventId };
}

const uuidOrNull = (value, label) => {
  if (value == null || value === '') return null;
  if (!UUID.test(String(value))) throw new PrintError(400, `Invalid ${label}`);
  return String(value);
};

async function rpc(db, name, args, fallback) {
  const { data, error } = await db.rpc(name, args);
  if (error) throw printDbError(error, fallback);
  return Array.isArray(data) ? data[0] : data;
}

function presentHub(hub, { station, activeCredential }, now = Date.now()) {
  return {
    id: hub.id, hubCode: hub.hub_code, name: hub.name, pairedAt: hub.paired_at, pairedBy: hub.paired_by,
    softwareVersion: hub.software_version || null, lastHeartbeatAt: hub.last_heartbeat_at || null,
    status: deriveHubStatus(hub.last_heartbeat_at, now), printerName: hub.printer_name || null, printerType: hub.printer_type || null,
    printerStatus: hub.printer_status || null, printerStatusLabel: printerStatusLabel(hub.printer_status),
    heartbeat: hub.heartbeat || {}, credentialActive: !!activeCredential,
    station: station ? { id: station.id, name: station.name, eventType: station.event_type, eventId: station.event_id } : null,
  };
}

async function listHubs(db, tenantId) {
  const [{ data: hubs, error }, { data: stations, error: stationError }, { data: credentials, error: credentialError }] = await Promise.all([
    db.from('print_hub').select('id, hub_code, name, paired_at, paired_by, software_version, last_heartbeat_at, heartbeat, printer_name, printer_type, printer_status')
      .eq('tenant_id', tenantId).order('name').order('id'),
    db.from('print_station').select('id, name, event_type, event_id, print_hub_id').eq('tenant_id', tenantId).not('print_hub_id', 'is', null),
    db.from('print_hub_credential').select('hub_id').eq('tenant_id', tenantId).is('revoked_at', null),
  ]);
  if (error || stationError || credentialError) throw printDbError(error || stationError || credentialError, 'Could not load Print Hubs');
  const stationByHub = new Map((stations || []).map(s => [s.print_hub_id, s]));
  const active = new Set((credentials || []).map(c => c.hub_id));
  return (hubs || []).map(hub => presentHub(hub, { station: stationByHub.get(hub.id), activeCredential: active.has(hub.id) }));
}

async function listQueue(db, tenantId, query) {
  const scope = eventScope(query);
  let request = db.from('print_job').select('id, job_number, tenant_id, event_type, event_id, attendee_kind, attendee_id, display_name, '
    + 'print_station_id, print_hub_id, badge_template_id, badge_template_version, job_type, status, copies, render_version, created_at, '
    + 'queued_at, dispatched_at, received_at, printing_at, printed_at, failed_at, cancelled_at, updated_at, attempt_count, last_error_code, '
    + 'last_error_message, created_by_user_id, original_job_id, retry_of_job_id, superseded_by_job_id, is_reprint, reprint_mode, '
    + 'reprint_reason, cancel_reason')
    .eq('tenant_id', tenantId).eq('event_type', scope.eventType).eq('event_id', scope.eventId);
  const statuses = String(query.status || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
  if (statuses.some(s => !STATUSES.has(s))) throw new PrintError(400, 'Unknown status filter');
  if (statuses.length) request = request.in('status', statuses);
  if (query.stationId) request = request.eq('print_station_id', uuidOrNull(query.stationId, 'stationId'));
  const before = Number(query.before);
  if (Number.isInteger(before) && before > 0) request = request.lt('job_number', before);
  const limit = Math.min(200, Math.max(1, Number(query.limit) || 50));
  const { data, error } = await request.order('job_number', { ascending: false }).limit(limit);
  if (error) throw printDbError(error, 'Could not load the print queue');
  const stations = await loadStations(db, tenantId, scope);
  const names = new Map(stations.map(s => [s.id, s.name]));
  const jobs = (data || []).map(job => presentJobAdmin(job, names.get(job.print_station_id) || null));
  return { jobs, nextBefore: jobs.length === limit ? jobs[jobs.length - 1].jobNumber : null };
}

async function jobDetail(db, tenantId, jobId) {
  const job = await loadJob(db, tenantId, jobId);
  const [{ data: history, error }, { data: audit, error: auditError }, { data: station }] = await Promise.all([
    db.from('print_job_status_history').select('from_status, to_status, attempt, actor, error_code, error_message, created_at')
      .eq('tenant_id', tenantId).eq('job_id', job.id).order('id'),
    db.from('print_audit_log').select('action, actor, details, created_at').eq('tenant_id', tenantId).eq('print_job_id', job.id).order('id'),
    db.from('print_station').select('name').eq('tenant_id', tenantId).eq('id', job.print_station_id).maybeSingle(),
  ]);
  if (error || auditError) throw printDbError(error || auditError, 'Could not load the print job');
  return { job: presentJobAdmin(job, station?.name || null), history: history || [], audit: audit || [] };
}

async function listAudit(db, tenantId, query) {
  let request = db.from('print_audit_log').select('id, action, actor, print_hub_id, print_station_id, print_job_id, event_type, event_id, details, created_at')
    .eq('tenant_id', tenantId);
  const scope = eventScope(query, { required: false });
  if (scope) request = request.eq('event_type', scope.eventType).eq('event_id', scope.eventId);
  if (query.hubId) request = request.eq('print_hub_id', uuidOrNull(query.hubId, 'hubId'));
  const before = Number(query.before);
  if (Number.isInteger(before) && before > 0) request = request.lt('id', before);
  const limit = Math.min(200, Math.max(1, Number(query.limit) || 100));
  const { data, error } = await request.order('id', { ascending: false }).limit(limit);
  if (error) throw printDbError(error, 'Could not load the audit trail');
  return { entries: data || [], nextBefore: (data || []).length === limit ? data[data.length - 1].id : null };
}

const newQrCode = () => `ps_${randomBytes(12).toString('base64url')}`;

async function saveStation(db, context, body) {
  const id = uuidOrNull(body?.id, 'station id');
  const name = body?.name == null ? null : String(body.name).trim();
  if (!id && (!name || name.length > 120)) throw new PrintError(400, 'Enter a station name of up to 120 characters');
  if (name != null && (!name || name.length > 120)) throw new PrintError(400, 'Enter a station name of up to 120 characters');
  const printerConfig = body?.printerConfig == null ? null : body.printerConfig;
  if (printerConfig != null && (typeof printerConfig !== 'object' || Array.isArray(printerConfig) || JSON.stringify(printerConfig).length > 4000)) {
    throw new PrintError(400, 'printerConfig must be a small JSON object');
  }
  let current = null;
  if (id) {
    [current] = await loadStations(db, context.tenantId, { stationId: id });
    if (!current) throw new PrintError(404, 'Print Station not found');
  }
  if (body?.isDemo != null && typeof body.isDemo !== 'boolean') throw new PrintError(400, 'isDemo must be a boolean');
  const demo = id ? isDemoStation(current) : body?.isDemo === true;
  if (id && Object.hasOwn(body || {}, 'isDemo') && body.isDemo !== demo) {
    throw new PrintError(409, 'Station mode cannot change; create a separate station');
  }
  if (printerConfig && Object.hasOwn(printerConfig, 'is_demo')) {
    throw new PrintError(400, 'Use isDemo when creating a Demo station, not printerConfig.is_demo');
  }
  if (demo && !id) {
    const { data, error } = await db.rpc('print_demo_stations_ready');
    if (error && !['42883', 'PGRST202'].includes(error.code)) throw printDbError(error, 'Could not check Demo station availability');
    if (error || data !== true) throw new PrintError(503,
      'Demo stations need the approved database migration installed first.', 'DEMO_STATIONS_NOT_READY');
  }
  const config = demo ? { ...(printerConfig || current?.printer_config || {}), is_demo: true } : printerConfig;
  const scope = id ? { eventType: current.event_type, eventId: current.event_id } : eventScope(body);
  const templateId = body && 'badgeTemplateId' in body ? uuidOrNull(body.badgeTemplateId, 'badgeTemplateId') : current?.badge_template_id || null;
  const description = body && 'description' in body ? (body.description ? String(body.description).slice(0, 1000) : null) : current?.description ?? null;
  const saved = await rpc(db, 'print_station_save', {
    p_tenant: context.tenantId, p_station: id, p_event_type: scope.eventType, p_event: scope.eventId, p_name: name,
    p_description: description, p_enabled: typeof body?.enabled === 'boolean' ? body.enabled : null,
    p_printer_config: config, p_template: templateId, p_qr_code: newQrCode(), p_actor: actorLabel(context),
  }, 'Could not save the Print Station');
  const [row] = await loadStationsAdmin(db, context.tenantId, { stationId: saved.id });
  return presentStationAdmin(row);
}

async function saveSettings(db, context, body) {
  const scope = eventScope(body);
  const current = await loadSettings(db, context.tenantId, scope.eventType, scope.eventId);
  if (!current) throw new PrintError(503, 'Badge printing is not installed yet.', 'NOT_INSTALLED');
  const pick = (key, fallback) => (body && key in body ? body[key] : fallback);
  const trigger = pick('trigger', current.trigger);
  if (!['automatic', 'manual'].includes(trigger)) throw new PrintError(400, 'trigger must be automatic or manual');
  const copies = Number(pick('defaultCopies', current.defaultCopies));
  if (!Number.isInteger(copies) || copies < 1 || copies > 10) throw new PrintError(400, 'defaultCopies must be between 1 and 10');
  const row = await rpc(db, 'print_event_settings_save', {
    p_tenant: context.tenantId, p_event_type: scope.eventType, p_event: scope.eventId,
    p_enabled: !!pick('enabled', current.enabled), p_trigger: trigger,
    p_template: uuidOrNull(pick('defaultTemplateId', current.defaultTemplateId), 'defaultTemplateId'),
    p_require_station: !!pick('requireStation', current.requireStation), p_allow_reprints: !!pick('allowReprints', current.allowReprints),
    p_copies: copies, p_actor: actorLabel(context),
  }, 'Could not save badge printing settings');
  return presentSettings(row);
}

/** In-person events for the station picker; authorised by events.print-stations, not check-in. */
async function listEvents(db, tenantId) {
  const [simple, complex] = await Promise.all([
    db.from('event').select('id, title, start_date, end_date, is_complex, is_sample').eq('tenant_id', tenantId).eq('is_online', false)
      .order('start_date', { ascending: false }).limit(200),
    db.from('complex_event').select('id, title, start_date, end_date').eq('tenant_id', tenantId).eq('is_online', false)
      .order('start_date', { ascending: false }).limit(200),
  ]);
  if (simple.error) throw printDbError(simple.error, 'Could not load events');
  if (complex.error) throw printDbError(complex.error, 'Could not load events');
  const shape = type => e => ({ id: e.id, title: e.title, start_date: e.start_date, end_date: e.end_date, type, ...sampleFlag(e) });
  return [
    ...(simple.data || []).filter(e => !e.is_complex).map(shape('simple')),
    ...(complex.data || []).map(shape('complex')),
  ];
}

async function handleGet(db, context, query, dependencies = {}) {
  const action = String(query.action || 'stations');
  if (action === 'events') return { events: await listEvents(db, context.tenantId) };
  if (action === 'stations') {
    const scope = eventScope(query, { required: false });
    return { stations: (await loadStationsAdmin(db, context.tenantId, scope || {})).map(row => presentStationAdmin(row)) };
  }
  if (action === 'station') {
    const [row] = await loadStationsAdmin(db, context.tenantId, { stationId: uuidOrNull(query.id, 'id') });
    if (!row) throw new PrintError(404, 'Print Station not found');
    return { station: presentStationAdmin(row) };
  }
  if (action === 'realtime-token') {
    return staffRealtimeSession({ db, context, query, scope: 'admin', env: dependencies.env, now: dependencies.now ? dependencies.now() : Date.now() });
  }
  if (action === 'hubs') return { hubs: await listHubs(db, context.tenantId) };
  if (action === 'pairing-lookup') {
    if (!normalizePairingCode(query.code)) throw new PrintError(400, 'Enter the 8-character code shown on the Print Hub, e.g. H7K4-P92M');
    const row = await rpc(db, 'print_hub_find_pairing', { p_tenant: context.tenantId, p_code_hash: pairingCodeHash(query.code) }, 'Could not look up the code');
    if (!row) throw new PrintError(404, 'Pairing code not recognised or expired. Check the code shown on the Print Hub.');
    return { hub: { id: row.hub_id, hubCode: row.hub_code, softwareVersion: row.software_version, expiresAt: row.expires_at, status: row.status } };
  }
  if (action === 'settings') {
    const scope = eventScope(query);
    const settings = await loadSettings(db, context.tenantId, scope.eventType, scope.eventId);
    if (!settings) throw new PrintError(503, 'Badge printing is not installed yet.', 'NOT_INSTALLED');
    return { settings };
  }
  if (action === 'queue') return await listQueue(db, context.tenantId, query);
  if (action === 'job') return await jobDetail(db, context.tenantId, query.id);
  if (action === 'audit') return await listAudit(db, context.tenantId, query);
  if (action === 'report') {
    const scope = eventScope(query);
    const { data, error } = await db.rpc('print_event_report', { p_tenant: context.tenantId, p_event_type: scope.eventType, p_event: scope.eventId });
    if (error) throw printDbError(error, 'Could not load the report');
    return { report: data };
  }
  throw new PrintError(404, 'Unknown action');
}

async function handlePost(db, context, action, body, req) {
  const actor = actorLabel(context);
  const tenantId = context.tenantId;
  if (action === 'pair') {
    if (!normalizePairingCode(body?.code)) throw new PrintError(400, 'Enter the 8-character code shown on the Print Hub, e.g. H7K4-P92M');
    const name = body?.name == null ? null : String(body.name).trim().slice(0, 120);
    const hub = await rpc(db, 'print_hub_approve_pairing', { p_tenant: tenantId, p_code_hash: pairingCodeHash(body.code), p_name: name, p_actor: actor }, 'Could not pair the Print Hub');
    return { status: 201, data: { hub: (await listHubs(db, tenantId)).find(h => h.id === hub.id) || { id: hub.id, hubCode: hub.hub_code, name: hub.name } } };
  }
  if (action === 'hub-rename') {
    const name = String(body?.name || '').trim();
    if (!name || name.length > 120) throw new PrintError(400, 'Enter a hub name of up to 120 characters');
    await rpc(db, 'print_hub_rename', { p_tenant: tenantId, p_hub: uuidOrNull(body?.hubId, 'hubId'), p_name: name, p_actor: actor }, 'Could not rename the Print Hub');
    return { data: { hubs: await listHubs(db, tenantId) } };
  }
  if (action === 'hub-unpair') {
    await rpc(db, 'print_hub_unpair', { p_tenant: tenantId, p_hub: uuidOrNull(body?.hubId, 'hubId'), p_actor: actor }, 'Could not unpair the Print Hub');
    return { data: { unpaired: true } };
  }
  if (action === 'hub-revoke') {
    const { data, error } = await db.rpc('print_hub_revoke_credentials', { p_tenant: tenantId, p_hub: uuidOrNull(body?.hubId, 'hubId'), p_actor: actor });
    if (error) throw printDbError(error, 'Could not revoke the Print Hub credential');
    return { data: { revoked: data } };
  }
  if (action === 'station-save') return { data: { station: await saveStation(db, context, body) } };
  if (action === 'demo-preview') {
    const station = await loadStationRow(db, tenantId, uuidOrNull(body?.stationId, 'stationId'));
    if (!isDemoStation(station)) throw new PrintError(409, 'Choose a Demo station for this preview');
    if (!station.enabled) throw new PrintError(409, 'This Print Station is disabled');
    const settings = await loadSettings(db, tenantId, station.event_type, station.event_id);
    const loaded = await loadTemplateForPrint(db, tenantId, stationTemplateId(station, settings));
    const payload = buildRenderPayload({
      template: { id: loaded.template.id, name: loaded.template.name, version: loaded.version },
      definition: loaded.definition, assets: loaded.assets,
      values: badgeSampleValues({ attendee_number: 'DEMO', qr_code: 'DEMO ONLY - NOT A CHECK-IN CODE' }),
    });
    const image = await renderBadge(payload, { format: 'png', target: 'preview', dpi: 150 });
    return { data: { isDemo: true, station: { id: station.id, name: station.name },
      badge: { imageDataUrl: `data:image/png;base64,${Buffer.from(image.body).toString('base64')}`,
        widthMm: image.width_mm, heightMm: image.height_mm },
      message: 'Demo only — nothing will print.' } };
  }
  if (action === 'station-delete') {
    await rpc(db, 'print_station_delete', { p_tenant: tenantId, p_station: uuidOrNull(body?.stationId, 'stationId'), p_actor: actor }, 'Could not delete the Print Station');
    return { data: { deleted: true } };
  }
  if (action === 'station-assign-hub') {
    const hubId = uuidOrNull(body?.hubId, 'hubId');
    const station = await loadStationRow(db, tenantId, uuidOrNull(body?.stationId, 'stationId'));
    if (hubId && isDemoStation(station)) throw new PrintError(409, 'Demo stations cannot have hardware assigned', 'DEMO_STATION');
    if (hubId) {
      // A hub whose access was revoked cannot print, so it must be re-paired before use.
      const { data: credentials, error } = await db.from('print_hub_credential').select('hub_id')
        .eq('tenant_id', tenantId).eq('hub_id', hubId).is('revoked_at', null).limit(1);
      if (error) throw printDbError(error, 'Could not check the Print Hub');
      if (!(credentials || []).length) throw new PrintError(409, "This Print Hub's access has been revoked. Pair it again before assigning it to a station.", 'HUB_REVOKED');
    }
    const saved = await rpc(db, 'print_station_assign_hub', { p_tenant: tenantId, p_station: uuidOrNull(body?.stationId, 'stationId'),
      p_hub: hubId, p_actor: actor }, 'Could not assign the Print Hub');
    const [row] = await loadStationsAdmin(db, tenantId, { stationId: saved.id });
    return { data: { station: presentStationAdmin(row) } };
  }
  if (action === 'settings-save') return { data: { settings: await saveSettings(db, context, body) } };
  if (action === 'retry') {
    const result = await retryJob({ db, tenantId, jobId: body?.jobId, printStationId: body?.printStationId || null, actor });
    return { status: result.created ? 201 : 200, data: { job: presentJobAdmin(result.job), created: result.created } };
  }
  if (action === 'cancel') return { data: { job: presentJobAdmin(await cancelJob({ db, tenantId, jobId: body?.jobId, reason: body?.reason, actor })) } };
  if (action === 'reprint') {
    const result = await reprintJob({ db, tenantId, jobId: body?.jobId, mode: body?.mode, reason: body?.reason,
      printStationId: body?.printStationId || null, actor, req });
    return { status: result.created ? 201 : 200, data: { job: presentJobAdmin(result.job, result.stationName), created: result.created } };
  }
  if (action === 'test-print') {
    const result = await testPrint({ db, tenantId, stationId: body?.stationId, templateId: body?.templateId, requestId: body?.requestId, actor });
    return { status: result.created ? 201 : 200, data: { job: presentJobAdmin(result.job, result.stationName), created: result.created } };
  }
  throw new PrintError(404, 'Unknown action');
}

export function createPrintStationsAdminHandler(dependencies = {}) {
  return async function printStationsAdminHandler(req, res) {
    const db = dependencies.db || defaultSupabase;
    const getContext = dependencies.getContext || getTenantContext;
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!db) throw new PrintError(503, 'Database unavailable');
      const context = await authorizePrintStations(req, { db, getContext });
      if (req.method === 'GET') return res.status(200).json({ data: await handleGet(db, context, req.query || {}, dependencies) });
      if (req.method === 'POST') {
        const body = await readBody(req);
        const result = await handlePost(db, context, String(req.query?.action || body?.action || ''), body, req);
        return res.status(result.status || 200).json({ data: result.data });
      }
      throw new PrintError(405, 'Method not allowed');
    } catch (error) {
      const known = error instanceof PrintError ? error : printDbError(error);
      if (known.status >= 500 && !(error instanceof PrintError)) console.error('[print-stations]', error?.message || error);
      return res.status(known.status).json({ error: known.message, ...(known.code ? { code: known.code } : {}) });
    }
  };
}
