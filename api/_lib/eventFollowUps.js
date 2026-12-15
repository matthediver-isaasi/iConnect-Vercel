import { fetchTrainingAgendaLines } from './trainingAgenda.js';
import { eventEmailBookingEligible, loadEventEmailAudienceMatcher } from './eventEmailAudience.js';
import { coveredSessions } from '../../shared/complexTicketSessionScope.js';
import { followUpTargets, followUpSnapshot, followUpBookingEligible } from './eventFollowUpTargets.js';
import { recordedAudienceAttendance } from './campaignRecordedAttendance.js';

export async function followUpPages(client, table, filter) {
  const rows = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await filter(client.from(table).select('*')).order('id').range(offset, offset + 499);
    if (error) throw error;
    rows.push(...(data || []));
    if ((data || []).length < 500) return rows;
  }
}

export async function loadFollowUpProgramme(client, event) {
  if (!event.is_complex) {
    const entries = await fetchTrainingAgendaLines(event.id, client);
    return { entries, tickets: [], tracks: [], junctions: [] };
  }
  const entries = await followUpPages(client, 'complex_event_session', q => q.eq('complex_event_id', event.id));
  const tickets = await followUpPages(client, 'complex_event_ticket_class', q => q.eq('complex_event_id', event.id));
  const tracks = await followUpPages(client, 'complex_event_track', q => q.eq('complex_event_id', event.id));
  const junctions = [];
  for (let i = 0; i < entries.length; i += 100) {
    junctions.push(...await followUpPages(client, 'complex_event_session_track',
      q => q.in('complex_event_session_id', entries.slice(i, i + 100).map(e => e.id))));
  }
  return { entries, tickets, tracks, junctions };
}

export function accessibleFollowUpEntries(event, booking, programme) {
  if (!event.is_complex) return programme.entries.map(e => e.id);
  const ticket = programme.tickets.find(t => t.id === booking.ticket_class_id);
  if (!ticket) return [];
  const links = ticket.linked_track_ids;
  // Follow-ups stay fail-closed on malformed or dangling track choices.
  if (ticket.all_tracks !== true && (ticket.all_tracks !== false || !Array.isArray(links) || !links.length
    || links.some(id => !programme.tracks.some(t => t.id === id)))) return [];
  // Shared ticket entitlement rule: tracks AND valid days (event timezone).
  return coveredSessions(ticket, programme.entries, { junctions: programme.junctions, timezone: event.timezone })
    .map(e => e.id);
}

export async function loadFollowUpEvent(client, eventId) {
  for (const table of ['event', 'complex_event']) {
    const { data, error } = await client.from(table).select('*').eq('id', eventId).maybeSingle();
    if (error) throw error;
    if (data) return { ...data, is_complex: table === 'complex_event' };
  }
  throw new Error('Event not found');
}

export function calculateBookingFollowUps(event, email, programme, booking, now) {
  return followUpTargets({ event, email, entries: programme.entries,
    accessibleIds: accessibleFollowUpEntries(event, booking, programme), now });
}

export async function isKnownFollowUpAttendee(client, { event, booking, bookingTable, target }) {
  if (!booking?.id) return false;
  if (bookingTable === 'booking') {
    if (booking.checked_in_at && !booking.check_in_reversed_at) return true;
  } else if (bookingTable === 'complex_event_booking') {
    let checkinQuery = client
      .from('complex_event_session_checkin')
      .select('id')
      .eq('booking_id', booking.id)
      .not('checked_in_at', 'is', null)
      .is('check_in_reversed_at', null);
    if (event?.tenant_id) checkinQuery = checkinQuery.eq('tenant_id', event.tenant_id);
    if (target?.scope === 'session' && target?.sessionId) {
      checkinQuery = checkinQuery.eq('session_id', target.sessionId);
    }
    const { data: checkins, error: checkinError } = await checkinQuery.limit(1);
    if (checkinError) throw checkinError;
    if (Array.isArray(checkins) && checkins.length > 0) return true;
  }
  if (event?.tenant_id) {
    const attended = await recordedAudienceAttendance(client, event.tenant_id, bookingTable, [booking.id]);
    if (attended.has(booking.id)) return true;
  }
  return false;
}

export async function scheduleEventFollowUps(client, eventId, { bookingId = null, now = new Date() } = {}) {
  const result = { requeued: 0, bookingsScheduled: 0, bookingsConsidered: 0, preserved: 0, cancelled: 0, skipped: [], schedulingFailures: [] };
  try {
    const emails = await followUpPages(client, 'event_email', q => q.eq('event_id', eventId).eq('email_type', 'follow_up'));
    if (!emails.length) return result;
    const event = await loadFollowUpEvent(client, eventId);
    const programme = await loadFollowUpProgramme(client, event);
    const matchesAudience = await loadEventEmailAudienceMatcher(client, emails, eventId, event.is_complex);
    const bookingTables = event.is_complex ? ['booking', 'complex_event_booking'] : ['booking'];
    const scheduled = new Set();

    // Batch-load existing scheduled_email rows upfront (1 paged query per email
    // instead of 1 query per booking) so large events stay well under serverless timeouts.
    const existingByKey = new Map();
    for (const email of emails) {
      const existingRows = await followUpPages(client, 'scheduled_email', q => {
        q = q.eq('event_email_id', email.id);
        return bookingId ? q.eq('booking_id', bookingId) : q;
      });
      for (const row of existingRows) {
        const k = `${email.id}:${row.booking_id}`;
        let list = existingByKey.get(k);
        if (!list) { list = []; existingByKey.set(k, list); }
        list.push(row);
      }
    }

    const idsToCancel = [];
    const rowsToInsert = [];
    const rowsToUpdate = [];

    for (const table of bookingTables) {
      const bookings = await followUpPages(client, table, q => {
        q = q.eq('event_id', eventId);
        return bookingId ? q.eq('id', bookingId) : q;
      });
      result.bookingsConsidered += bookings.length;
      for (const booking of bookings) for (const email of emails) {
        const calculation = calculateBookingFollowUps(event, email, programme, booking, now);
        const targets = email.is_enabled && followUpBookingEligible(booking, event)
          && matchesAudience(email, booking) ? calculation.eligible : [];
        result.skipped.push(...calculation.skipped.map(s => ({ ...s, event_email_id: email.id })));
        if (!targets.length) result.skipped.push({ event_email_id: email.id, reason: 'No eligible future follow-up targets; check end times, ticket entitlement and delay.' });
        const rows = existingByKey.get(`${email.id}:${booking.id}`) || [];
        for (const row of rows) {
          if (row.status !== 'pending' || targets.some(t => t.key === row.follow_up_target_key)) continue;
          idsToCancel.push(row.id);
        }
        for (const target of targets) {
          const existing = rows.find(r => r.follow_up_target_key === target.key);
          if (existing && !['pending', 'cancelled'].includes(existing.status)) { result.preserved++; continue; }
          const payload = { scheduled_send_time: target.scheduledTime.toISOString(), status: 'pending', error_message: null,
            attendee_email: booking.attendee_email, follow_up_target_snapshot: followUpSnapshot(event, email, target, booking),
            follow_up_booking_table: table };
          if (existing) {
            rowsToUpdate.push({ id: existing.id, prevStatus: existing.status, bookingId: booking.id, payload });
          } else {
            rowsToInsert.push({ ...payload, event_email_id: email.id, booking_id: booking.id, follow_up_target_key: target.key });
          }
        }
      }
    }

    // Batch cancel obsolete pending rows in chunks of 100.
    for (let i = 0; i < idsToCancel.length; i += 100) {
      const chunk = idsToCancel.slice(i, i + 100);
      const { data, error } = await client.from('scheduled_email').update({ status: 'cancelled' })
        .in('id', chunk).eq('status', 'pending').select('id');
      if (error) throw error;
      result.cancelled += data?.length || 0;
    }

    // Batch insert new rows in chunks of 100 (fall back to per-row on 23505 conflict).
    for (let i = 0; i < rowsToInsert.length; i += 100) {
      const chunk = rowsToInsert.slice(i, i + 100);
      const { data, error } = await client.from('scheduled_email').insert(chunk).select('id, booking_id');
      if (!error) {
        for (const inserted of data || []) {
          result.requeued++;
          scheduled.add(inserted.booking_id);
        }
        continue;
      }
      if (error.code !== '23505') throw error;
      for (const item of chunk) {
        const { data: single, error: singleErr } = await client.from('scheduled_email').insert(item).select('id');
        if (singleErr && singleErr.code !== '23505') throw singleErr;
        if (!single?.length) { result.preserved++; continue; }
        result.requeued++;
        scheduled.add(item.booking_id);
      }
    }

    // Run updates in bounded parallel batches of 10.
    for (let i = 0; i < rowsToUpdate.length; i += 10) {
      await Promise.all(rowsToUpdate.slice(i, i + 10).map(async (u) => {
        const { data, error } = await client.from('scheduled_email').update(u.payload)
          .eq('id', u.id).eq('status', u.prevStatus).select('id');
        if (error && error.code !== '23505') throw error;
        if (!data?.length) { result.preserved++; return; }
        result.requeued++;
        scheduled.add(u.bookingId);
      }));
    }

    result.bookingsScheduled = scheduled.size;
  } catch (error) { result.error = error.message; }
  return result;
}

export async function validateFollowUpDelivery(client, row, email, now = new Date()) {
  if (!email.is_enabled || email.email_type !== 'follow_up') return { reason: 'Follow-up disabled or removed' };
  if (!['booking', 'complex_event_booking'].includes(row.follow_up_booking_table)) return { reason: 'Missing follow-up booking identity' };
  const event = await loadFollowUpEvent(client, email.event_id);
  const { data: booking, error } = await client.from(row.follow_up_booking_table).select('*').eq('id', row.booking_id)
    .eq('event_id', email.event_id).maybeSingle();
  if (error) throw error;
  if (!followUpBookingEligible(booking, event)) return { reason: 'Booking or event no longer eligible' };
  if (!await eventEmailBookingEligible(client, { ...email, is_complex_event: event.is_complex }, booking)) {
    return { reason: 'Booking ticket is outside this email audience' };
  }
  const programme = await loadFollowUpProgramme(client, event);
  const calculation = calculateBookingFollowUps(event, email, programme, booking, now);
  const target = calculation.targets.find(t => t.key === row.follow_up_target_key);
  if (!target || target.end > now || target.scheduledTime > now
    || target.scheduledTime.toISOString() !== row.scheduled_send_time && target.scheduledTime.getTime() !== new Date(row.scheduled_send_time).getTime()
    || followUpSnapshot(event, email, target, booking) !== row.follow_up_target_snapshot) {
    return { reason: 'Follow-up target, entitlement, recipient or timing changed; explicitly schedule again.' };
  }
  if (email.follow_up_attendees_only === true) {
    const attended = await isKnownFollowUpAttendee(client, {
      event, booking, bookingTable: row.follow_up_booking_table, target,
    });
    if (!attended) {
      return { reason: 'Not a known attendee (no recorded check-in or attendance)' };
    }
  }
  return { event, booking, programme, target, timezone: calculation.timezone };
}
