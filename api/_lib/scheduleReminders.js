import { supabase } from './database.js';
import { loadEventEmailAudienceMatcher } from './eventEmailAudience.js';
import { pickDayAnchorSessions } from './complexEventReminders.js';
import { selectWithTicketDays } from './complexTicketScope.js';
import { buildSessionTrackLinks, coveredSessions } from '../../shared/complexTicketSessionScope.js';
import { trainingReminderTargets, trainingTargetSnapshot } from './trainingReminderTargets.js';
import { fetchTrainingAgendaLines } from './trainingAgenda.js';
import { scheduleEventFollowUps } from './eventFollowUps.js';

export function isAbsoluteReminder(email) {
  return (
    email &&
    email.timing_type === 'custom' &&
    email.custom_unit === 'specific_datetime' &&
    !!email.custom_send_at
  );
}

export function calculateScheduledTime(eventStart, email) {
  const { timing_type, custom_hours_before, custom_unit, custom_send_at } = email;

  if (timing_type === 'custom' && custom_unit === 'specific_datetime') {
    if (custom_send_at) {
      return new Date(custom_send_at);
    }
    return null;
  }

  if (!eventStart) return null;
  const hoursBeforeEvent = getHoursFromTimingType(timing_type, custom_hours_before, custom_unit);
  return new Date(eventStart.getTime() - hoursBeforeEvent * 60 * 60 * 1000);
}

export function getHoursFromTimingType(timingType, customValue, customUnit) {
  switch (timingType) {
    case '7_days_before': return 7 * 24;
    case '3_days_before': return 3 * 24;
    case '1_day_before': return 24;
    case '12_hours_before': return 12;
    case '6_hours_before': return 6;
    case '1_hour_before': return 1;
    case '30_minutes_before': return 0.5;
    case 'custom': {
      const value = customValue || 24;
      switch (customUnit) {
        case 'days': return value * 24;
        case 'minutes': return value / 60;
        case 'hours':
        default: return value;
      }
    }
    default: return 24;
  }
}

function emptyResult() {
  return {
    requeued: 0,
    bookingsScheduled: 0,
    bookingsConsidered: 0,
    schedulingFailures: [],
    skipped: [],
    preserved: 0,
    cancelled: 0,
  };
}

function recordWriteFailure(failureBag, email, error, bookingId) {
  console.error('[scheduleReminders] scheduled_email write failed', {
    timing_type: email.timing_type,
    event_email_id: email.id,
    booking_id: bookingId,
    code: error?.code,
    message: error?.message,
  });
  if (!failureBag.has(email.id)) {
    failureBag.set(email.id, {
      event_email_id: email.id,
      email_type: email.email_type,
      reason: error?.message || 'Unknown error',
      code: error?.code || null,
      failed_booking_count: 0,
    });
  }
  failureBag.get(email.id).failed_booking_count += 1;
}

export async function scheduleReminderEmails(eventId) {
  const result = emptyResult();
  const bookingSet = new Set();
  const failureBag = new Map();

  try {
    const { data: event, error: eventError } = await supabase
      .from('event')
      .select('id, start_date, title, is_training, timezone')
      .eq('id', eventId)
      .maybeSingle();

    if (eventError) {
      console.error('[scheduleReminderEmails] event lookup error', eventError);
      result.error = eventError.message;
      return result;
    }
    if (!event) {
      console.log('[scheduleReminderEmails] No event found');
      result.error = 'Event not found';
      return result;
    }

    // Training events expand each relative reminder into one send per agenda
    // line (Task #3419) — handled by a dedicated scheduler that mirrors the
    // complex-event per-day pattern (session_id = agenda line id for dedupe).
    if (event.is_training) {
      return scheduleTrainingEventReminderEmails(event);
    }

    const { data: reminderEmails, error: emailsError } = await supabase
      .from('event_email')
      .select('*')
      .eq('event_id', eventId)
      .eq('email_type', 'reminder')
      .eq('is_enabled', true);

    if (emailsError) {
      console.error('[scheduleReminderEmails] reminder emails fetch error', emailsError);
      result.error = emailsError.message;
      return result;
    }
    if (!reminderEmails || reminderEmails.length === 0) {
      console.log('[scheduleReminderEmails] No reminder emails configured');
      return result;
    }

    const { data: bookings, error: bookingsError } = await supabase
      .from('booking')
      .select('id, attendee_email, ticket_class_id')
      .eq('event_id', eventId)
      .neq('status', 'cancelled');

    if (bookingsError) {
      console.error('[scheduleReminderEmails] bookings fetch error', bookingsError);
      result.error = bookingsError.message;
      return result;
    }
    result.bookingsConsidered = bookings?.length || 0;

    if (!bookings || bookings.length === 0) {
      console.log('[scheduleReminderEmails] No active bookings found');
      for (const email of reminderEmails) {
        result.skipped.push({
          event_email_id: email.id,
          email_type: email.email_type,
          reason: 'no_active_bookings',
        });
      }
      return result;
    }

    const eventStart = event.start_date ? new Date(event.start_date) : null;
    const matchesAudience = await loadEventEmailAudienceMatcher(supabase, reminderEmails, eventId);

    for (const email of reminderEmails) {
      const isAbsolute = isAbsoluteReminder(email);
      if (!isAbsolute && !eventStart) {
        console.log('[scheduleReminderEmails] Skipping relative reminder; event has no start_date');
        result.skipped.push({
          event_email_id: email.id,
          email_type: email.email_type,
          reason: 'event_missing_start_date',
        });
        continue;
      }
      const scheduledTime = calculateScheduledTime(eventStart, email);

      if (!scheduledTime || scheduledTime <= new Date()) {
        result.skipped.push({
          event_email_id: email.id,
          email_type: email.email_type,
          reason: 'past_send_time',
        });
        continue;
      }

      for (const booking of bookings) {
        if (!matchesAudience(email, booking)) continue;
        const { data: existing, error: existingError } = await supabase
          .from('scheduled_email')
          .select('id, status')
          .eq('event_email_id', email.id)
          .eq('booking_id', booking.id)
          .maybeSingle();

        if (existingError) {
          recordWriteFailure(failureBag, email, existingError, booking.id);
          continue;
        }

        if (existing) {
          if (!['pending', 'cancelled'].includes(existing.status)) { result.preserved++; continue; }
          const { data: updated, error: updateError } = await supabase
            .from('scheduled_email')
            .update({
              scheduled_send_time: scheduledTime.toISOString(),
              status: 'pending',
              error_message: null,
            })
            .eq('id', existing.id).eq('status', existing.status).select('id');
          if (updateError) {
            recordWriteFailure(failureBag, email, updateError, booking.id);
            continue;
          }
          if (!updated?.length) { result.preserved++; continue; }
        } else {
          const { error: insertError } = await supabase
            .from('scheduled_email')
            .insert({
              event_email_id: email.id,
              booking_id: booking.id,
              attendee_email: booking.attendee_email,
              scheduled_send_time: scheduledTime.toISOString(),
              status: 'pending',
            });
          if (insertError) {
            recordWriteFailure(failureBag, email, insertError, booking.id);
            continue;
          }
        }

        result.requeued += 1;
        bookingSet.add(booking.id);
      }
    }

    result.bookingsScheduled = bookingSet.size;
    result.schedulingFailures = Array.from(failureBag.values());
    console.log(`[scheduleReminderEmails] Scheduled ${result.requeued} reminder(s) for event ${eventId} across ${result.bookingsScheduled} booking(s); ${result.schedulingFailures.length} failure group(s); ${result.skipped.length} skipped`);
    return result;
  } catch (err) {
    console.error('[scheduleReminderEmails] Error:', err);
    result.bookingsScheduled = bookingSet.size;
    result.schedulingFailures = Array.from(failureBag.values());
    result.error = err.message;
    return result;
  }
}

// Training reminders use stable per-entry identity; confirmations and complex
// calendar-day rules are deliberately separate. Saving templates never calls this.
export async function scheduleTrainingEventReminderEmails(event, client = supabase, { bookingId = null, now = new Date() } = {}) {
  const result = emptyResult();
  const bookingSet = new Set();
  const failureBag = new Map();
  const eventId = event.id;

  try {
    const { data: reminderEmails, error: emailsError } = await client
      .from('event_email')
      .select('*')
      .eq('event_id', eventId)
      .eq('email_type', 'reminder');
    if (emailsError) {
      result.error = emailsError.message;
      return result;
    }
    if (!reminderEmails || reminderEmails.length === 0) return result;

    const bookings = [];
    let bookingsError = null;
    for (let offset = 0; ; offset += 500) {
      let query = client.from('booking').select('id, attendee_email, status, ticket_class_id')
        .eq('event_id', eventId).order('id').range(offset, offset + 499);
      if (bookingId) query = query.eq('id', bookingId);
      const page = await query;
      if (page.error) { bookingsError = page.error; break; }
      bookings.push(...(page.data || []));
      if ((page.data || []).length < 500) break;
    }
    if (bookingsError) {
      result.error = bookingsError.message;
      return result;
    }
    result.bookingsConsidered = bookings?.length || 0;
    if (!bookings || bookings.length === 0) {
      for (const email of reminderEmails) {
        result.skipped.push({ event_email_id: email.id, email_type: email.email_type, reason: 'no_active_bookings' });
      }
      return result;
    }

    const agendaLines = await fetchTrainingAgendaLines(eventId, client);
    const matchesAudience = await loadEventEmailAudienceMatcher(client, reminderEmails, eventId);

    for (const email of reminderEmails) {
      const calculation = trainingReminderTargets(event, email, agendaLines, now);
      result.skipped.push(...calculation.skipped.map(s => ({ ...s, event_email_id: email.id })));
      if (!calculation.eligible.length) result.skipped.push({ event_email_id: email.id, reason: 'No future reminder times' });

      for (const booking of bookings) {
        const targets = email.is_enabled && booking.status !== 'cancelled'
          && matchesAudience(email, booking) ? calculation.eligible : [];
        const targetIds = new Set(targets.map(t => t.sessionId));
        // Reconcile: cancel pending line-bound rows whose line no longer exists.
        const { data: existingRows, error: existingRowsError } = await client
          .from('scheduled_email')
          .select('id, session_id')
          .eq('event_email_id', email.id)
          .eq('booking_id', booking.id)
          .eq('status', 'pending');
        if (existingRowsError) {
          recordWriteFailure(failureBag, email, existingRowsError, booking.id);
          continue;
        } else {
          const obsoleteIds = (existingRows || [])
            .filter((r) => !targetIds.has(r.session_id || null))
            .map((r) => r.id);
          if (obsoleteIds.length > 0) {
            const { data: cancelled, error: cancelError } = await client
              .from('scheduled_email')
              .update({ status: 'cancelled' })
              .in('id', obsoleteIds)
              .eq('status', 'pending').select('id');
            if (cancelError) recordWriteFailure(failureBag, email, cancelError, booking.id);
            else result.cancelled += cancelled?.length || 0;
          }
        }

        for (const target of targets) {
          const scheduledTime = target.scheduledTime;

          let lookup = client
            .from('scheduled_email')
            .select('id, status, error_message')
            .eq('event_email_id', email.id)
            .eq('booking_id', booking.id);
          lookup = target.sessionId ? lookup.eq('session_id', target.sessionId) : lookup.is('session_id', null);
          const { data: existing, error: existingError } = await lookup.maybeSingle();
          if (existingError) {
            recordWriteFailure(failureBag, email, existingError, booking.id);
            continue;
          }

          if (existing) {
            // Failed/claimed outcomes may have reached the provider. Never retry
            // them through this administrative scheduling operation.
            if (!['pending', 'cancelled'].includes(existing.status)) { result.preserved++; continue; }
            const { data: updated, error: updateError } = await client
              .from('scheduled_email')
              .update({ scheduled_send_time: scheduledTime.toISOString(), status: 'pending',
                training_target_snapshot: trainingTargetSnapshot(event, email, target), error_message: null })
              .eq('id', existing.id)
              .eq('status', existing.status).select('id');
            if (updateError) { recordWriteFailure(failureBag, email, updateError, booking.id); continue; }
            if (!updated?.length) { result.preserved++; continue; }
          } else {
            const { error: insertError } = await client
              .from('scheduled_email')
              .insert({
                event_email_id: email.id,
                booking_id: booking.id,
                attendee_email: booking.attendee_email,
                scheduled_send_time: scheduledTime.toISOString(),
                status: 'pending',
                session_id: target.sessionId,
                training_target_snapshot: trainingTargetSnapshot(event, email, target),
              });
            if (insertError) {
              if (insertError.code !== '23505') recordWriteFailure(failureBag, email, insertError, booking.id);
              continue;
            }
          }

          result.requeued += 1;
          bookingSet.add(booking.id);
        }
      }
    }

    result.bookingsScheduled = bookingSet.size;
    result.schedulingFailures = Array.from(failureBag.values());
    console.log(`[scheduleTrainingEventReminderEmails] Scheduled ${result.requeued} reminder(s) for training event ${eventId} across ${result.bookingsScheduled} booking(s)`);
    return result;
  } catch (err) {
    console.error('[scheduleTrainingEventReminderEmails] Error:', err);
    result.bookingsScheduled = bookingSet.size;
    result.schedulingFailures = Array.from(failureBag.values());
    result.error = err.message;
    return result;
  }
}

export async function scheduleComplexEventReminderEmails(eventId, client = supabase) {
  const result = emptyResult();
  const bookingSet = new Set();
  const failureBag = new Map();

  try {
    const { data: complexEvent } = await client
      .from('complex_event')
      .select('id, timezone')
      .eq('id', eventId)
      .maybeSingle();
    const eventTimezone = complexEvent?.timezone || 'UTC';

    const { data: sessions, error: sessionsError } = await client
      .from('complex_event_session')
      .select('id, title, start_time, complex_event_track_id')
      .eq('complex_event_id', eventId)
      .order('start_time', { ascending: true });

    if (sessionsError) {
      console.error('[scheduleComplexEventReminderEmails] sessions fetch error', sessionsError);
      result.error = sessionsError.message;
      return result;
    }

    const sessionList = sessions || [];
    const sessionIds = sessionList.map(s => s.id);

    let junctions = [];
    if (sessionIds.length > 0) {
      const { data: junctionsData, error: junctionsError } = await client
        .from('complex_event_session_track')
        .select('complex_event_session_id, complex_event_track_id')
        .in('complex_event_session_id', sessionIds);
      if (junctionsError) {
        console.error('[scheduleComplexEventReminderEmails] junctions fetch error', junctionsError);
      }
      junctions = junctionsData || [];
    }

    const sessionLinks = buildSessionTrackLinks(sessionList, junctions);

    const { data: reminderEmails, error: emailsError } = await client
      .from('event_email')
      .select('*')
      .eq('event_id', eventId)
      .eq('email_type', 'reminder')
      .eq('is_enabled', true);

    if (emailsError) {
      console.error('[scheduleComplexEventReminderEmails] reminder emails fetch error', emailsError);
      result.error = emailsError.message;
      return result;
    }
    if (!reminderEmails || reminderEmails.length === 0) {
      console.log('[scheduleComplexEventReminderEmails] No reminder emails configured');
      return result;
    }

    const { data: bookings, error: bookingsError } = await client
      .from('complex_event_booking')
      .select('id, attendee_email, ticket_class_id')
      .eq('event_id', eventId)
      .neq('status', 'cancelled');

    if (bookingsError) {
      console.error('[scheduleComplexEventReminderEmails] bookings fetch error', bookingsError);
      result.error = bookingsError.message;
      return result;
    }
    result.bookingsConsidered = bookings?.length || 0;

    if (!bookings || bookings.length === 0) {
      console.log('[scheduleComplexEventReminderEmails] No active bookings found');
      for (const email of reminderEmails) {
        result.skipped.push({
          event_email_id: email.id,
          email_type: email.email_type,
          reason: 'no_active_bookings',
        });
      }
      return result;
    }

    const { data: ticketClasses } = await selectWithTicketDays(columns => client
      .from('complex_event_ticket_class')
      .select(columns)
      .eq('complex_event_id', eventId), 'id, linked_track_ids, all_tracks');

    const ticketClassMap = {};
    for (const tc of (ticketClasses || [])) {
      ticketClassMap[tc.id] = tc;
    }
    const matchesAudience = await loadEventEmailAudienceMatcher(client, reminderEmails, eventId, true);

    for (const email of reminderEmails) {
      if (isAbsoluteReminder(email)) {
        const scheduledTime = calculateScheduledTime(null, email);
        if (!scheduledTime || scheduledTime <= new Date()) {
          result.skipped.push({
            event_email_id: email.id,
            email_type: email.email_type,
            reason: 'past_send_time',
          });
          continue;
        }

        for (const booking of bookings) {
          if (!matchesAudience(email, booking)) continue;
          const { data: existing, error: existingError } = await client
            .from('scheduled_email')
            .select('id, status')
            .eq('event_email_id', email.id)
            .eq('booking_id', booking.id)
            .is('session_id', null)
            .maybeSingle();

          if (existingError) {
            recordWriteFailure(failureBag, email, existingError, booking.id);
            continue;
          }

          if (existing) {
            if (!['pending', 'cancelled'].includes(existing.status)) { result.preserved++; continue; }
            const { data: updated, error: updateError } = await client
              .from('scheduled_email')
              .update({
                scheduled_send_time: scheduledTime.toISOString(),
                status: 'pending',
                error_message: null,
              })
              .eq('id', existing.id).eq('status', existing.status).select('id');
            if (updateError) {
              recordWriteFailure(failureBag, email, updateError, booking.id);
              continue;
            }
            if (!updated?.length) { result.preserved++; continue; }
          } else {
            const { error: insertError } = await client
              .from('scheduled_email')
              .insert({
                event_email_id: email.id,
                booking_id: booking.id,
                attendee_email: booking.attendee_email,
                scheduled_send_time: scheduledTime.toISOString(),
                session_id: null,
                status: 'pending',
              });
            if (insertError) {
              recordWriteFailure(failureBag, email, insertError, booking.id);
              continue;
            }
          }

          result.requeued += 1;
          bookingSet.add(booking.id);
        }
        continue;
      }

      // Relative reminder: one per calendar day (event timezone) per booking,
      // anchored to the earliest session that day the booking's ticket class
      // can access. session_id stores the day's anchor session for dedupe.
      let scheduledForThisEmail = 0;
      for (const booking of bookings) {
        if (!matchesAudience(email, booking)) continue;
        const tc = booking.ticket_class_id ? ticketClassMap[booking.ticket_class_id] : null;
        // Shared ticket entitlement rule: tracks AND valid days. Per-day
        // anchors below are then picked only from the ticket's covered days.
        const accessibleSessions = coveredSessions(tc, sessionList, {
          links: sessionLinks, timezone: complexEvent?.timezone || null,
        });

        const dayAnchors = pickDayAnchorSessions(accessibleSessions, eventTimezone);

        // Reconcile legacy per-session rows: cancel any pending session-bound
        // rows that are not one of the desired day anchors (e.g. rows created
        // by the former per-session scheduler for later same-day sessions, or
        // for sessions the ticket class can no longer access).
        const anchorIds = new Set(dayAnchors.map(a => a.session.id));
        const { data: existingRows, error: existingRowsError } = await client
          .from('scheduled_email')
          .select('id, session_id')
          .eq('event_email_id', email.id)
          .eq('booking_id', booking.id)
          .eq('status', 'pending');
        if (existingRowsError) {
          recordWriteFailure(failureBag, email, existingRowsError, booking.id);
        } else {
          const obsoleteIds = (existingRows || [])
            .filter(r => r.session_id != null && !anchorIds.has(r.session_id))
            .map(r => r.id);
          if (obsoleteIds.length > 0) {
            const { error: cancelError } = await client
              .from('scheduled_email')
              .update({ status: 'cancelled' })
              .in('id', obsoleteIds);
            if (cancelError) {
              recordWriteFailure(failureBag, email, cancelError, booking.id);
            } else {
              console.log(`[scheduleComplexEventReminderEmails] Cancelled ${obsoleteIds.length} obsolete per-session reminder row(s) for booking ${booking.id}`);
            }
          }
        }

        for (const anchor of dayAnchors) {
          const { session, startMs } = anchor;
          const scheduledTime = calculateScheduledTime(new Date(startMs), email);

          if (!scheduledTime || scheduledTime <= new Date()) {
            continue;
          }

          const { data: existing, error: existingError } = await client
            .from('scheduled_email')
            .select('id, status')
            .eq('event_email_id', email.id)
            .eq('booking_id', booking.id)
            .eq('session_id', session.id)
            .maybeSingle();

          if (existingError) {
            recordWriteFailure(failureBag, email, existingError, booking.id);
            continue;
          }

          if (existing) {
            if (!['pending', 'cancelled'].includes(existing.status)) { result.preserved++; continue; }
            const { data: updated, error: updateError } = await client
              .from('scheduled_email')
              .update({
                scheduled_send_time: scheduledTime.toISOString(),
                status: 'pending',
                error_message: null,
              })
              .eq('id', existing.id).eq('status', existing.status).select('id');
            if (updateError) {
              recordWriteFailure(failureBag, email, updateError, booking.id);
              continue;
            }
            if (!updated?.length) { result.preserved++; continue; }
          } else {
            const { error: insertError } = await client
              .from('scheduled_email')
              .insert({
                event_email_id: email.id,
                booking_id: booking.id,
                attendee_email: booking.attendee_email,
                scheduled_send_time: scheduledTime.toISOString(),
                session_id: session.id,
                status: 'pending',
              });
            if (insertError) {
              recordWriteFailure(failureBag, email, insertError, booking.id);
              continue;
            }
          }

          result.requeued += 1;
          bookingSet.add(booking.id);
          scheduledForThisEmail += 1;
        }
      }

      if (scheduledForThisEmail === 0 && !failureBag.has(email.id)) {
        result.skipped.push({
          event_email_id: email.id,
          email_type: email.email_type,
          reason: 'past_send_time',
        });
      }
    }

    result.bookingsScheduled = bookingSet.size;
    result.schedulingFailures = Array.from(failureBag.values());
    console.log(`[scheduleComplexEventReminderEmails] Scheduled ${result.requeued} reminder(s) for complex event ${eventId} across ${result.bookingsScheduled} booking(s); ${result.schedulingFailures.length} failure group(s); ${result.skipped.length} skipped`);
    return result;
  } catch (err) {
    console.error('[scheduleComplexEventReminderEmails] Error:', err);
    result.bookingsScheduled = bookingSet.size;
    result.schedulingFailures = Array.from(failureBag.values());
    result.error = err.message;
    return result;
  }
}

export async function scheduleRemindersForEvent(eventId) {
  const followUps = await scheduleEventFollowUps(supabase, eventId);
  const { data: emails } = await supabase
    .from('event_email')
    .select('is_complex_event')
    .eq('event_id', eventId)
    .limit(1);

  let isComplex = !!(emails && emails[0] && emails[0].is_complex_event);

  if (!isComplex) {
    const { data: complexEvent } = await supabase
      .from('complex_event')
      .select('id')
      .eq('id', eventId)
      .maybeSingle();
    if (complexEvent) isComplex = true;
  }

  const reminders = isComplex ? await scheduleComplexEventReminderEmails(eventId) : await scheduleReminderEmails(eventId);
  return {
    ...reminders, mode: isComplex ? 'complex' : 'standard', followUps,
    requeued: reminders.requeued + followUps.requeued,
    bookingsScheduled: Math.max(reminders.bookingsScheduled, followUps.bookingsScheduled),
    bookingsConsidered: Math.max(reminders.bookingsConsidered, followUps.bookingsConsidered),
    preserved: (reminders.preserved || 0) + followUps.preserved,
    cancelled: (reminders.cancelled || 0) + followUps.cancelled,
    skipped: [...reminders.skipped, ...followUps.skipped],
    error: [reminders.error, followUps.error].filter(Boolean).join('; ') || null,
  };
}
