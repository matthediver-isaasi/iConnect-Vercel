// Training agenda-item Zoom registration for simple-event bookings.
//
// Agenda items link Zoom meetings/webinars by local row PK. When an
// administrator has turned on Zoom "Require Registration" for such a target,
// each confirmed booker is registered so Zoom issues a personal join link and
// reports the attendee's email/registrant ID for attendance matching.
//
// Rules:
// - Only the live Zoom setting decides. Registration-off targets receive no
//   provider writes, and this module never changes a meeting's settings.
// - Provider reads precede creation, so a replay adopts the existing
//   registration instead of duplicating it.
// - Registrant IDs are stored per agenda item in
//   booking_agenda_zoom_registration. Until that table is installed the Zoom
//   registration still happens; only the stored ID is unavailable.
import { readZoomRegistration, listZoomRegistrations, registerWithZoom, zoomRequest } from './zoomRegistration.js';
import {
  isWebinarsPlusWebinar,
  readZoomWebinarsPlusRegistration,
  listZoomWebinarsPlusTickets,
  registerZoomWebinarsPlusAttendee,
  cancelZoomWebinarsPlusAttendee,
} from './zoomWebinarsPlus.js';

export const AGENDA_ZOOM_TABLE = 'booking_agenda_zoom_registration';
const RECONCILE = 'Agenda Zoom registration needs reconciliation';
const defaultProvider = {
  read: readZoomRegistration,
  list: listZoomRegistrations,
  register: registerWithZoom,
  request: zoomRequest,
  readWebinarsPlus: readZoomWebinarsPlusRegistration,
  listWebinarsPlus: listZoomWebinarsPlusTickets,
  registerWebinarsPlus: registerZoomWebinarsPlusAttendee,
  cancelWebinarsPlus: cancelZoomWebinarsPlusAttendee,
};
const emailOf = value => String(value || '').trim().toLowerCase();
const missingTable = error => ['42P01', 'PGRST205'].includes(error?.code);

/** Registration-on agenda targets, grouped by provider meeting/webinar. */
export async function loadAgendaZoomTargets(db, event) {
  const items = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await db.from('event_agenda_item')
      .select('id, zoom_meeting_id, zoom_webinar_id')
      .eq('tenant_id', event.tenant_id).eq('event_id', event.id)
      .order('id').range(offset, offset + 499);
    if (error || !Array.isArray(data)) throw new Error('Unable to load agenda Zoom links');
    items.push(...data);
    if (data.length < 500) break;
  }
  // A webinar link takes precedence, matching the email link resolver.
  const linked = items.map(item => item.zoom_webinar_id
    ? { agendaItemId: item.id, kind: 'webinars', localId: item.zoom_webinar_id }
    : item.zoom_meeting_id ? { agendaItemId: item.id, kind: 'meetings', localId: item.zoom_meeting_id } : null)
    .filter(Boolean);
  if (!linked.length) return [];
  const resolvedTargets = {};
  for (const [kind, table, column] of [['webinars', 'zoom_webinar', 'zoom_webinar_id'], ['meetings', 'zoom_meeting', 'zoom_meeting_id']]) {
    const ids = [...new Set(linked.filter(row => row.kind === kind).map(row => row.localId))];
    if (!ids.length) continue;
    const { data, error } = await db.from(table).select('*')
      .eq('tenant_id', event.tenant_id).in('id', ids);
    if (error || !Array.isArray(data)) throw new Error('Unable to resolve agenda Zoom links');
    for (const row of data) {
      if (kind === 'webinars' && isWebinarsPlusWebinar(row) && row.zoom_events_event_id) {
        resolvedTargets[`${kind}:${row.id}`] = {
          providerId: String(row.zoom_events_event_id),
          webinarsPlus: true,
          ticketTypeId: row.zoom_events_ticket_type_id || null,
        };
      } else if (row[column]) {
        resolvedTargets[`${kind}:${row.id}`] = {
          providerId: String(row[column]),
          webinarsPlus: false,
          ticketTypeId: null,
        };
      }
    }
  }
  const targets = new Map();
  for (const row of linked) {
    const resolved = resolvedTargets[`${row.kind}:${row.localId}`];
    const providerId = resolved?.providerId || null;
    // An unresolvable link must surface for reconciliation, never be skipped.
    const key = providerId ? `${row.kind}:${providerId}` : `unresolved:${row.kind}:${row.localId}`;
    if (!targets.has(key)) {
      targets.set(key, {
        kind: row.kind,
        providerId,
        webinarsPlus: Boolean(resolved?.webinarsPlus),
        ticketTypeId: resolved?.ticketTypeId || null,
        agendaItemIds: [],
      });
    }
    targets.get(key).agendaItemIds.push(row.agendaItemId);
  }
  return [...targets.values()];
}

// Scheduled one-off meetings/webinars that have already ended cannot accept
// registrations; recurring and unknown types are left to Zoom.
function hasEnded(live, now) {
  if (![2, 5].includes(live.type) || !live.start_time) return false;
  const start = Date.parse(live.start_time);
  const minutes = Number(live.duration_minutes);
  if (!Number.isFinite(start) || !Number.isFinite(minutes)) return false;
  return start + Math.max(0, minutes) * 60000 < now;
}

async function storeRegistrations(db, event, booking, target, registrantId, email) {
  const now = new Date().toISOString();
  const rows = target.agendaItemIds.map(agendaItemId => ({
    tenant_id: event.tenant_id, event_id: event.id, booking_id: booking.id,
    agenda_item_id: agendaItemId, zoom_kind: target.kind, zoom_provider_id: target.providerId,
    registrant_id: String(registrantId), attendee_email: email, registered_at: now, cancelled_at: null,
  }));
  const { error } = await db.from(AGENDA_ZOOM_TABLE)
    .upsert(rows, { onConflict: 'booking_id,agenda_item_id,zoom_kind,zoom_provider_id' });
  if (!error) return true;
  if (missingTable(error)) return false;
  throw new Error('Could not save agenda Zoom registration');
}

async function markCancelled(db, event, bookingId, target) {
  const { error } = await db.from(AGENDA_ZOOM_TABLE).update({ cancelled_at: new Date().toISOString() })
    .eq('tenant_id', event.tenant_id).eq('booking_id', bookingId)
    .eq('zoom_kind', target.kind).eq('zoom_provider_id', target.providerId)
    .is('cancelled_at', null);
  if (error && !missingTable(error)) throw new Error('Could not record agenda Zoom cancellation');
}

const failuresFor = (bookings, target) => bookings.map(booking => ({
  email: booking.attendee_email, kind: target?.kind || null, agendaItemIds: target?.agendaItemIds || [],
  success: false, error: RECONCILE,
}));

/**
 * Register confirmed bookings with every registration-on agenda target.
 * Call only after the bookings have committed, and before confirmation emails
 * (the email resolver requires an approved personal registration).
 */
export async function registerBookingAgendaZoom(db, event, bookings, getToken, provider = defaultProvider, { now = Date.now() } = {}) {
  const eligible = (bookings || []).filter(row => row.status === 'confirmed'
    && row.event_id === event.id && row.tenant_id === event.tenant_id);
  if (!eligible.length) return [];
  let targets;
  try { targets = await loadAgendaZoomTargets(db, event); } catch { return failuresFor(eligible, null); }
  if (!targets.length) return [];
  const results = [];
  let token;
  for (const target of targets) {
    if (!target.providerId) { results.push(...failuresFor(eligible, target)); continue; }
    let records;
    try {
      token ??= await getToken(event.tenant_id);
      const readWp = provider.readWebinarsPlus || readZoomWebinarsPlusRegistration;
      const listWp = provider.listWebinarsPlus || listZoomWebinarsPlusTickets;
      const live = target.webinarsPlus
        ? await readWp(token, target.providerId)
        : await provider.read(token, target.kind, target.providerId);
      if (!live.registration_required || hasEnded(live, now)) continue;
      records = target.webinarsPlus
        ? await listWp(token, target.providerId)
        : await provider.list(token, target.kind, target.providerId);
    } catch { results.push(...failuresFor(eligible, target)); continue; }
    for (const booking of eligible) {
      const base = { email: booking.attendee_email, kind: target.kind, agendaItemIds: target.agendaItemIds };
      try {
        const email = emailOf(booking.attendee_email);
        const regWp = provider.registerWebinarsPlus || registerZoomWebinarsPlusAttendee;
        const result = target.webinarsPlus
          ? await regWp(token, target.providerId, target.ticketTypeId || null, {
              email, first_name: booking.attendee_first_name || 'Guest',
              last_name: booking.attendee_last_name || 'Attendee',
            }, records)
          : await provider.register(token, target.kind, target.providerId, {
              email, first_name: booking.attendee_first_name || 'Guest',
              last_name: booking.attendee_last_name || 'Attendee',
            }, records);
        const record = records.get(email);
        const registrantId = result.ticket_id || result.registrant_id || record?.ticket_id || record?.registrant_id || record?.id;
        let stored = false;
        if (result.success && registrantId) stored = await storeRegistrations(db, event, booking, target, registrantId, email);
        results.push({ ...base, ...result, registrantStored: stored });
      } catch { results.push({ ...base, success: false, error: RECONCILE }); }
    }
  }
  return results;
}

async function confirmedEmails(db, event, excludeIds) {
  const held = new Set();
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db.from('booking').select('id, attendee_email')
      .eq('tenant_id', event.tenant_id).eq('event_id', event.id).eq('status', 'confirmed')
      .order('id').range(offset, offset + 999);
    if (error || !Array.isArray(data)) throw new Error('Unable to check other bookings for this attendee');
    for (const row of data) if (!excludeIds.has(row.id) && row.attendee_email) held.add(emailOf(row.attendee_email));
    if (data.length < 1000) return held;
  }
}

/**
 * Cancel agenda Zoom registrations for bookings that no longer hold a place
 * (cancelled, or the original attendee of a transferred booking). An email
 * still used by another confirmed booking of the event keeps its registration.
 */
export async function cancelBookingAgendaZoom(db, event, bookings, getToken, provider = defaultProvider) {
  const eligible = (bookings || []).filter(row => row.event_id === event.id
    && row.tenant_id === event.tenant_id && emailOf(row.attendee_email));
  if (!eligible.length) return [];
  let targets, held;
  try {
    targets = await loadAgendaZoomTargets(db, event);
    if (!targets.length) return [];
    held = await confirmedEmails(db, event, new Set(eligible.map(row => row.id)));
  } catch { return failuresFor(eligible, null); }
  const results = [];
  let token;
  for (const target of targets) {
    if (!target.providerId) { results.push(...failuresFor(eligible, target)); continue; }
    let records;
    try {
      token ??= await getToken(event.tenant_id);
      const readWp = provider.readWebinarsPlus || readZoomWebinarsPlusRegistration;
      const listWp = provider.listWebinarsPlus || listZoomWebinarsPlusTickets;
      const live = target.webinarsPlus
        ? await readWp(token, target.providerId)
        : await provider.read(token, target.kind, target.providerId);
      if (!live.registration_required) continue;
      records = target.webinarsPlus
        ? await listWp(token, target.providerId)
        : await provider.list(token, target.kind, target.providerId);
    } catch { results.push(...failuresFor(eligible, target)); continue; }
    for (const booking of eligible) {
      const email = emailOf(booking.attendee_email);
      const base = { email: booking.attendee_email, kind: target.kind, agendaItemIds: target.agendaItemIds };
      try {
        if (held.has(email)) {
          // Another confirmed booking still uses this registration.
          await markCancelled(db, event, booking.id, target);
          results.push({ ...base, success: true, outcome: 'retained' });
          continue;
        }
        const record = records.get(email);
        if (record && record.status !== 'denied') {
          if (target.webinarsPlus) {
            const cancelWp = provider.cancelWebinarsPlus || cancelZoomWebinarsPlusAttendee;
            const ok = await cancelWp(token, target.providerId, email);
            if (!ok) throw new Error('Webinars Plus cancellation failed');
          } else {
            await provider.request(token, `${target.kind}/${encodeURIComponent(target.providerId)}/registrants/status`, {
              method: 'PUT', body: JSON.stringify({ action: 'cancel', registrants: [{ id: record.id, email: record.email || email }] }),
            });
          }
          records.delete(email);
        }
        await markCancelled(db, event, booking.id, target);
        results.push({ ...base, success: true, outcome: record ? 'cancelled' : 'not_registered' });
      } catch { results.push({ ...base, success: false, error: RECONCILE }); }
    }
  }
  return results;
}

/**
 * Attendee change on a confirmed booking: cancel the original attendee's
 * agenda registrations, then register the booking's current attendee.
 */
export async function changeBookingAgendaZoomAttendee(db, event, booking, originalEmail, getToken, provider = defaultProvider, options = {}) {
  const cancelled = emailOf(originalEmail) && emailOf(originalEmail) !== emailOf(booking.attendee_email)
    ? await cancelBookingAgendaZoom(db, event, [{ ...booking, attendee_email: originalEmail }], getToken, provider)
    : [];
  const registered = await registerBookingAgendaZoom(db, event, [booking], getToken, provider, options);
  return { cancelled, registered };
}

/**
 * Attendance identity for one agenda item's synchronized Zoom target: a
 * booking's whole-event registrant ID belongs to a different target, so
 * replace it with the booking's active registration for exactly this agenda
 * item and provider target (or none, leaving email matching). Rows for a
 * target the agenda item was previously linked to are never used.
 */
export async function agendaIdentityBookings(db, tenantId, agendaItemId, target, bookings) {
  const ids = target?.providerId && ['meetings', 'webinars'].includes(target.kind)
    ? (bookings || []).map(row => row.id) : [];
  const registrant = new Map();
  for (let offset = 0; ids.length && offset < ids.length; offset += 200) {
    const { data, error } = await db.from(AGENDA_ZOOM_TABLE).select('booking_id, registrant_id')
      .eq('tenant_id', tenantId).eq('agenda_item_id', agendaItemId)
      .eq('zoom_kind', target.kind).eq('zoom_provider_id', target.providerId).is('cancelled_at', null)
      .in('booking_id', ids.slice(offset, offset + 200));
    if (error) {
      if (missingTable(error)) break;
      throw new Error('Unable to load agenda Zoom registrations');
    }
    for (const row of data || []) registrant.set(row.booking_id, row.registrant_id);
  }
  return (bookings || []).map(row => ({ ...row, zoom_registrant_id: registrant.get(row.id) || null }));
}
