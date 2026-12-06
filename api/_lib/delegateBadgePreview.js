import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { buildAttendeePayload, loadSettings } from './printStations.js';
import { resolveBadgeFieldsForAttendee, PREVIEW_PLACEHOLDER_TOKEN } from './badgeFieldResolver.js';
import { badgePixelSize, layoutBadge, normalizeBadgeDefinition, referencedBadgeAssets } from '../../shared/badgeRenderer/index.js';
import { conferenceOwnBookings, conferenceScope, eventsFor, loadComplex } from './conferenceService.js';
import { conferenceError, conferenceUnavailable } from './conferenceAccess.js';
import { bookingQrReady } from './bookingQr.js';
import { renderDelegateBadge } from './delegateBadgeRender.js';

export const DELEGATE_BADGE_LIMITS = Object.freeze({
  dpi: 150, edge: 1800, pixels: 3200000, bytes: 2097152, encoded: 2796204,
  payloadBytes: 8 * 1024 * 1024, assetBytes: 6 * 1024 * 1024,
  assetPixels: 8000000, totalAssetPixels: 16000000, ttlMs: 60000, requestMs: 20000,
});
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const changed = () => conferenceError(409, 'Badge preview changed. Please retry.', 'BADGE_PREVIEW_CHANGED');
const limit = () => { throw Object.assign(new Error('Badge limit'), { badgeCode: 'BADGE_LIMIT_EXCEEDED' }); };
const notFound = () => conferenceError(404, 'Registration or event not found', 'CONFERENCE_NOT_FOUND');
const readMethods = new Set(['select', 'eq', 'ilike', 'in', 'order', 'range', 'limit', 'maybeSingle', 'single', 'is', 'not', 'gte', 'lte', 'gt', 'lt', 'neq', 'or', 'abortSignal']);
const readTables = new Set([
  'booking', 'complex_event_booking', 'event', 'complex_event', 'complex_event_booking_checkin',
  'complex_event_session', 'complex_event_session_track', 'complex_event_ticket_class', 'complex_event_track',
  'event_badge_print_settings', 'badge_template', 'badge_template_version', 'badge_template_asset',
  'event_badge_record', 'member', 'organization', 'speaker', 'org_membership_year', 'membership_year',
  'membership_type', 'membership_tier', 'member_membership_year', 'membership_tier_config',
  'member_membership_history', 'organisation_membership_history', 'member_membership_amendment_application',
  'bnms_dd_alpha_membership_recognition', 'bnms_membership_recognition_beta_pilot', 'bnms_dd_manual_membership_recognition',
]);
/** Least-authority adapter: even accidental shared-helper writes fail closed. */
export function badgeReadOnlyDatabase(db, signal) {
  const wrap = query => new Proxy(query, { get(target, key) {
    if (key === 'then') {
      if (typeof target.then !== 'function') return undefined;
      // Supabase from() itself has no abortSignal; it exists on the selected
      // PostgREST builder. Attach only at execution, after select/filtering.
      const executable = signal ? target.abortSignal(signal) : target;
      return executable.then.bind(executable);
    }
    if (!readMethods.has(key)) throw new Error('Badge database operation forbidden');
    return (...args) => wrap(target[key](...args));
  } });
  return {
    from(table) {
      if (!readTables.has(table)) throw new Error('Badge database table forbidden');
      return wrap(db.from(table));
    },
    rpc(name, args) {
      if (!['complex_booking_qr_ready', 'training_speaker_ids'].includes(name)) throw new Error('Badge database operation forbidden');
      const query = db.rpc(name, args);
      return signal && typeof query.abortSignal === 'function' ? query.abortSignal(signal) : query;
    },
  };
}
async function one(q) {
  const { data, error } = await q;
  if (error) throw conferenceUnavailable('read-failed', error);
  return data;
}
async function bookingToken(db, viewer, type, booking) {
  if (type === 'simple') return booking.check_in_token || null;
  return (await one(db.from('complex_event_booking_checkin').select('token').eq('tenant_id', viewer.tenantId)
    .eq('complex_event_id', booking.event_id).eq('booking_id', booking.id).maybeSingle()))?.token || null;
}
async function authority(db, viewer, type, bookingId, now, withToken = false) {
  const bookings = await conferenceOwnBookings(db, viewer, type, { bookingId });
  if (bookings.length !== 1 || bookings[0].status !== 'confirmed') throw notFound();
  const booking = bookings[0];
  const event = (await eventsFor(db, viewer, type, bookings, now)).get(booking.event_id);
  if (!event) throw notFound();
  if (event.raw.is_online || event.raw.qr_on_confirmation === false) {
    throw conferenceError(409, 'Ticket is not eligible for an admission QR', 'CONFERENCE_TICKET_INELIGIBLE');
  }
  const allocation = type === 'complex' ? await loadComplex(db, viewer, bookings) : null;
  const flags = await one(db.from(type === 'simple' ? 'booking' : 'complex_event_booking')
    .select('badge').eq('tenant_id', viewer.tenantId).eq('id', bookingId).maybeSingle());
  if (!flags) throw notFound();
  const token = withToken ? await bookingToken(db, viewer, type, booking) : null;
  return { booking, event: event.raw, allocation, badge: flags.badge !== false, token };
}
async function candidate(db, viewer, type, bookingId, scope) {
  const settings = await loadSettings(db, viewer.tenantId, type, scope.booking.event_id);
  if (!settings || !Object.hasOwn(settings, 'updatedAt')) return { status: 'not_configured', code: 'BADGE_NOT_CONFIGURED' };
  if (!scope.badge || !settings.enabled) return { status: 'disabled', code: 'BADGE_DISABLED' };
  if (!settings.defaultTemplateId) return { status: 'not_configured', code: 'BADGE_NOT_CONFIGURED' };
  const template = await one(db.from('badge_template').select('id,current_version,archived_at')
    .eq('tenant_id', viewer.tenantId).eq('id', settings.defaultTemplateId).maybeSingle());
  if (!template || template.archived_at || !template.current_version) return { status: 'not_configured', code: 'BADGE_NOT_CONFIGURED' };
  // Inspect small metadata before allowing the shared loader to fetch embedded
  // asset bodies. Otherwise 100 valid 2 MiB assets could exhaust hosting memory.
  const version = await one(db.from('badge_template_version').select('definition')
    .eq('tenant_id', viewer.tenantId).eq('template_id', template.id).eq('version', template.current_version).maybeSingle());
  if (!version) throw Object.assign(new Error('Missing published version'), { badgeCode: 'BADGE_TEMPLATE_INVALID' });
  let definition;
  try { definition = normalizeBadgeDefinition(version.definition); }
  catch { throw Object.assign(new Error('Invalid published definition'), { badgeCode: 'BADGE_TEMPLATE_INVALID' }); }
  const refs = referencedBadgeAssets(definition);
  if (refs.length) {
    const assets = await one(db.from('badge_template_asset').select('id,byte_size,width,height')
      .eq('tenant_id', viewer.tenantId).in('id', refs.map(ref => ref.asset_id)));
    if (!Array.isArray(assets) || new Set(assets.map(a => a.id)).size !== new Set(refs.map(r => r.asset_id)).size) {
      throw Object.assign(new Error('Missing asset'), { badgeCode: 'BADGE_TEMPLATE_INVALID' });
    }
    let bytes = 0, pixels = 0;
    for (const asset of assets) {
      if (!Number.isSafeInteger(asset.byte_size) || asset.byte_size <= 0 || asset.byte_size > 2 * 1024 * 1024 ||
          !Number.isSafeInteger(asset.width) || !Number.isSafeInteger(asset.height) || asset.width <= 0 || asset.height <= 0 ||
          asset.width * asset.height > DELEGATE_BADGE_LIMITS.assetPixels) limit();
      bytes += asset.byte_size; pixels += asset.width * asset.height;
    }
    if (bytes > DELEGATE_BADGE_LIMITS.assetBytes || pixels > DELEGATE_BADGE_LIMITS.totalAssetPixels) limit();
  }
  let built;
  try {
    built = await buildAttendeePayload({
      db, tenantId: viewer.tenantId, templateId: settings.defaultTemplateId, kind: type, bookingId,
      resolveAttendee: args => resolveBadgeFieldsForAttendee({ ...args, admissionQr: scope.token }),
    });
  } catch (error) {
    if (error.code === 'NO_TEMPLATE') return { status: 'not_configured', code: 'BADGE_NOT_CONFIGURED' };
    throw Object.assign(new Error('Template resolution failed'), { badgeCode: 'BADGE_TEMPLATE_INVALID' });
  }
  const layout = layoutBadge(built.payload.definition, built.payload.values, { target: 'preview' });
  const visible = layout.ops.filter(op => op.kind === 'qr');
  const qrElements = built.payload.definition.elements.filter(e => e.type === 'qr' && !layout.report.hidden.includes(e.id));
  if (visible.length !== 1 || qrElements.length !== 1 || qrElements[0].field !== 'qr_code') {
    return { status: 'ambiguous', code: 'BADGE_AMBIGUOUS' };
  }
  const size = badgePixelSize(layout.width_mm, layout.height_mm, 150);
  if (size.width > DELEGATE_BADGE_LIMITS.edge || size.height > DELEGATE_BADGE_LIMITS.edge ||
      size.width * size.height > DELEGATE_BADGE_LIMITS.pixels ||
      Buffer.byteLength(JSON.stringify(built.payload)) > DELEGATE_BADGE_LIMITS.payloadBytes) limit();
  let bytes = 0, pixels = 0;
  for (const asset of Object.values(built.payload.assets)) {
    const buffer = Buffer.from(asset.data_base64, 'base64');
    bytes += buffer.length;
    if (bytes > DELEGATE_BADGE_LIMITS.assetBytes) limit();
    const meta = await sharp(buffer, { limitInputPixels: DELEGATE_BADGE_LIMITS.assetPixels }).metadata();
    if (!['png', 'jpeg'].includes(meta.format) || (meta.pages || 1) !== 1 ||
        !meta.width || !meta.height || meta.width * meta.height > DELEGATE_BADGE_LIMITS.assetPixels) limit();
    pixels += meta.width * meta.height;
    if (pixels > DELEGATE_BADGE_LIMITS.totalAssetPixels) limit();
  }
  return { built, settings, size, template };
}
async function outputImage(body, c) {
  const bytes = Buffer.from(body);
  if (bytes.length > DELEGATE_BADGE_LIMITS.bytes) limit();
  const meta = await sharp(bytes, { limitInputPixels: DELEGATE_BADGE_LIMITS.pixels }).metadata();
  if (meta.format !== 'png' || (meta.pages || 1) !== 1 ||
      meta.width !== c.size.width || meta.height !== c.size.height) throw new Error('Invalid badge image');
  const base64 = bytes.toString('base64');
  if (base64.length > DELEGATE_BADGE_LIMITS.encoded) limit();
  const def = c.built.payload.definition;
  return { mimeType: 'image/png', base64, pixelWidth: meta.width, pixelHeight: meta.height,
    widthMm: def.width_mm, heightMm: def.height_mm, aspectRatio: def.width_mm / def.height_mm };
}
export async function delegateBadgePreview({ db: rawDb, viewer, type, bookingId, now, revalidateViewer, signal, render = renderDelegateBadge }) {
  conferenceScope(type, bookingId);
  const db = badgeReadOnlyDatabase(rawDb, signal);
  const assertActive = () => { if (signal?.aborted) throw conferenceUnavailable(); };
  const scope = await authority(db, viewer, type, bookingId, now);
  const binding = { delegateBadgePreviewV1: true, eventType: type, eventId: scope.booking.event_id, bookingId };
  const status = (state, code) => ({ ...binding, status: state, code });
  if (!await bookingQrReady(db)) return status('unsupported', 'BADGE_QR_UNSUPPORTED');
  scope.token = await bookingToken(db, viewer, type, scope.booking);
  if (!scope.token || scope.token === PREVIEW_PLACEHOLDER_TOKEN) return status('preparation_required', 'BADGE_PREPARATION_REQUIRED');
  let c, image;
  try {
    c = await candidate(db, viewer, type, bookingId, scope);
    if (c.status) return { ...binding, ...c };
    assertActive();
    image = await outputImage(await render(c.built.payload), c);
  } catch (error) {
    return status('unavailable', [
      'BADGE_LIMIT_EXCEEDED', 'BADGE_RENDER_TIMEOUT', 'BADGE_TEMPLATE_INVALID',
    ].includes(error.badgeCode) ? error.badgeCode : 'BADGE_RENDERER_UNAVAILABLE');
  }
  // Re-read session/member/role as well as booking/event/allocation/QR/template.
  // No previously rendered byte is returned when any authority has changed.
  const currentViewer = await revalidateViewer();
  if (hash(currentViewer) !== hash(viewer)) throw changed();
  const currentScope = await authority(db, currentViewer, type, bookingId, now, true);
  if (hash(currentScope) !== hash(scope) || !await bookingQrReady(db)) throw changed();
  let current;
  try { current = await candidate(db, currentViewer, type, bookingId, currentScope); }
  catch { throw changed(); }
  if (hash(current) !== hash(c)) throw changed();
  if (hash(await authority(db, currentViewer, type, bookingId, now, true)) !== hash(scope)) throw changed();
  // The final potentially slow reads above also may race with revocation.
  if (hash(await revalidateViewer()) !== hash(viewer)) throw changed();
  assertActive();
  const generatedAt = new Date();
  return { ...binding, status: 'ready', image,
    template: { id: c.built.templateId, version: c.built.templateVersion },
    generatedAt: generatedAt.toISOString(),
    expiresAt: new Date(+generatedAt + DELEGATE_BADGE_LIMITS.ttlMs).toISOString(),
    freshnessId: randomUUID() };
}
