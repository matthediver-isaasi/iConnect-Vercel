import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { renderBadge } from '../../shared/badgeRenderer/index.js';
import {
  PrintError, assertStationForEvent, badgeJobKey, buildAttendeePayload, findJobByKey,
  loadJob, loadSettings, loadStationRow, presentJobWithStation, printDbError, stationTemplateId, isDemoStation, assertPhysicalStation,
} from './printStations.js';

export const canonical = value => JSON.stringify(sort(value));
function sort(value) {
  if (Array.isArray(value)) return value.map(sort);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, sort(value[k])]));
  return value;
}
export const fingerprint = value => createHash('sha256').update(canonical(value)).digest('hex');
const stale = () => new PrintError(409, 'Refresh the badge preview and confirm again.', 'BADGE_PREVIEW_STALE');
const TTL = 300000;
function secret(env) {
  if (!env.SESSION_SECRET) throw new PrintError(503, 'Badge preview is not configured');
  return env.SESSION_SECRET;
}
const sign = (value, env) => createHmac('sha256', secret(env)).update(`attendee-badge-v1:${value}`).digest('base64url');
// Heartbeats and queue counts are advisory, not authored preview authority.
// Binding the whole station overview would expire receipts every few seconds.
const digest = c => fingerprint({
  tenantId: c.tenantId, kind: c.kind, id: c.id, version: c.version, eventId: c.eventId, eventType: c.eventType,
  stationId: c.station.id, enabled: c.station.enabled, hubId: c.station.print_hub_id,
  printerConfig: c.station.printer_config || {}, settings: c.settings, built: c.built,
  originalId: c.originalId, mode: c.mode,
});

export async function badgeCandidate({ db, context, detail, body, req }) {
  if (detail.badgeAllowed === false) throw new PrintError(409, 'This attendee does not need a badge.');
  const settings = await loadSettings(db, context.tenantId, detail.eventType, detail.eventId);
  if (!settings?.enabled) throw new PrintError(409, 'Badge printing is turned off for this event.');
  const station = await loadStationRow(db, context.tenantId, body.printStationId);
  assertStationForEvent(station, detail.eventType, detail.eventId);
  const first = await findJobByKey(db, badgeJobKey(context.tenantId, detail.kind, detail.id));
  let original = first ? await loadJob(db, context.tenantId, first.id, { withPayload: true }) : null;
  if (body.jobId) {
    const job = await loadJob(db, context.tenantId, body.jobId);
    if (job.attendee_kind !== detail.kind || job.attendee_id !== detail.id || job.event_id !== detail.eventId)
      throw new PrintError(404, 'Print job not found');
    original = await loadJob(db, context.tenantId, job.original_job_id || job.id, { withPayload: true });
  }
  const mode = body.mode || 'current';
  if (!['current', 'original'].includes(mode)) throw new PrintError(400, 'Choose current or original details');
  if (mode === 'original' && !original) throw new PrintError(409, 'There is no original badge to reprint');
  if (original && !settings.allowReprints) throw new PrintError(409, 'Reprints are turned off for this event.');
  const built = mode === 'original' ? { payload: original.render_payload, templateId: original.badge_template_id,
    templateVersion: original.badge_template_version, displayName: original.display_name }
    : await buildAttendeePayload({ db, tenantId: context.tenantId, templateId: stationTemplateId(station, settings),
      kind: detail.kind === 'manual_badge' ? 'manual_badge' : detail.eventType, bookingId: detail.id, req });
  return {
    tenantId: context.tenantId, kind: detail.kind, id: detail.id, version: detail.version,
    eventId: detail.eventId, eventType: detail.eventType, station, settings, built,
    originalId: original?.id || null, mode,
  };
}

export async function previewOperationBadge(options) {
  const candidate = await badgeCandidate(options);
  const env = options.env || process.env;
  const now = options.now ?? Date.now();
  const encoded = Buffer.from(JSON.stringify({ digest: digest(candidate), exp: now + TTL })).toString('base64url');
  const image = await (options.render || renderBadge)(candidate.built.payload, { format: 'png', target: 'preview', dpi: 150 });
  const outputMode = candidate.built.payload.definition.print_profile.output_mode;
  const printer = outputMode === 'variable_only'
    ? await (options.render || renderBadge)(candidate.built.payload, { format: 'png', target: 'print', dpi: 150 }) : null;
  const dataUrl = r => `data:image/png;base64,${Buffer.from(r.body).toString('base64')}`;
  const { data: jobs, error } = await options.db.from('print_job').select('id')
    .eq('tenant_id', options.context.tenantId).eq('attendee_kind', candidate.kind).eq('attendee_id', candidate.id)
    .order('job_number', { ascending: false }).limit(1);
  if (error) throw printDbError(error);
  return {
    previewKey: `${encoded}.${sign(encoded, env)}`, expiresAt: new Date(now + TTL).toISOString(),
    isDemo: isDemoStation(candidate.station), canPrint: !isDemoStation(candidate.station),
    badge: { imageDataUrl: dataUrl(image), printerOutputImageDataUrl: printer ? dataUrl(printer) : null,
      widthMm: image.width_mm, heightMm: image.height_mm, outputMode },
    existingJob: jobs?.[0] ? await presentJobWithStation(options.db, options.context.tenantId,
      await loadJob(options.db, options.context.tenantId, jobs[0].id)) : null,
  };
}

export async function retainedRequest(db, tenantId, requestId, expectedFingerprint) {
  const { data, error } = await db.from('event_badge_request').select('fingerprint, result')
    .eq('tenant_id', tenantId).eq('request_id', requestId).maybeSingle();
  if (error) throw printDbError(error);
  if (!data) return null;
  if (data.fingerprint !== expectedFingerprint) throw new PrintError(409, 'Request ID was already used with different details.', 'IDEMPOTENCY_CONFLICT');
  return data.result;
}

export async function enqueueOperationBadge(options) {
  const { db, context, body, actor, requestId, requestFingerprint } = options;
  // Resolve uncertain network outcomes before checking an expired receipt.
  const retained = await retainedRequest(db, context.tenantId, requestId, requestFingerprint);
  if (retained) return { ...retained, job: await presentJobWithStation(db, context.tenantId,
    await loadJob(db, context.tenantId, retained.job.id)) };
  const candidate = await badgeCandidate(options);
  assertPhysicalStation(candidate.station);
  if (!options.afterSave) {
    const env = options.env || process.env;
    const key = String(body.previewKey || '');
    if (key.length > 1024) throw stale();
    const [encoded, signature, extra] = key.split('.');
    if (!encoded || !signature || extra) throw stale();
    const expected = Buffer.from(sign(encoded, env)), actual = Buffer.from(signature);
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw stale();
    let claims;
    try { claims = JSON.parse(Buffer.from(encoded, 'base64url').toString()); } catch { throw stale(); }
    const now = options.now ?? Date.now();
    if (!Number.isFinite(claims.exp) || claims.exp <= now || claims.exp > now + TTL || claims.digest !== digest(candidate)) throw stale();
  } else if (candidate.version !== options.savedVersion) {
    throw new PrintError(409, 'Changes were saved, but the badge changed again. Review current details before printing.');
  }
  const { data, error } = await db.rpc('event_badge_enqueue', {
    p_tenant: context.tenantId, p_kind: candidate.kind, p_id: candidate.id, p_version: candidate.version,
    p_request: requestId, p_fingerprint: requestFingerprint, p_station: candidate.station.id,
    p_payload: candidate.built.payload, p_template: candidate.built.templateId, p_template_version: candidate.built.templateVersion,
    p_name: candidate.built.displayName, p_actor: actor, p_original: candidate.originalId,
    p_mode: candidate.originalId ? candidate.mode : null,
  });
  if (error) throw printDbError(error);
  return { ...data, job: await presentJobWithStation(db, context.tenantId, await loadJob(db, context.tenantId, data.job.id)) };
}
