import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess, hasFeatureAccess } from '../../_lib/tenantContext.js';
import { isPublicInvoicePo, publicInvoicePurchaser } from '../../reports/_publicInvoicePo.js';
import { buildEventCheckinFlagMap } from '../../_lib/checkinService.js';
import { normalizeGroupPayment, normalizeGroupPricePaid, normalizeGroupTicketPrices } from '../../reports/_pricePaid.js';
import { attachSalesTicketValues } from '../../_lib/salesTicketValue.js';
import { attachReportCredits } from '../../reports/_credits.js';
import { summarizeRegistrationRevenue } from '../../../shared/eventRegistrationRevenue.mjs';
import { registrationMemberLinks } from '../../_lib/eventRegistrationMemberLinks.js';
import { registrationGroupMatches } from '../../../shared/eventRegistrationSearch.mjs';
import { addUnifiedBookingReportStatus } from '../../_lib/unifiedBookingReport.js';
import { addFunnelInvoiceReportStatus } from '../../_lib/eventFunnelInvoiceReaders.js';
import { salesEventReservations } from '../../_lib/salesEventReservations.js';
import { selectWithTicketDays } from '../../_lib/complexTicketScope.js';
import { ticketDaysLabel, normalizeValidDays } from '../../../shared/complexTicketSessionScope.js';
import { readWaitingListReport } from '../../reports/_waitingList.js';
import { mergeInPersonCheckinAttendance } from '../../_lib/inPersonReportAttendance.js';

// "All Tracks" or the ticket's track names (fallback: count when names are unknown).
function ticketTrackAccessLabel(ticket, trackNames) {
  if (ticket.all_tracks === true) return 'All Tracks';
  const ids = Array.isArray(ticket.linked_track_ids) ? ticket.linked_track_ids : [];
  if (!ids.length) return 'No tracks';
  const names = ids.map(id => trackNames[id]).filter(Boolean);
  return names.length === ids.length ? names.join(', ') : `${ids.length} track(s)`;
}

// Never log provider messages/details: they can contain query values or HTML.
export function reportQueryFailure(stage, error) {
  const failure = new Error('Report query failed');
  failure.stage = stage;
  failure.providerCode = /^(?:[0-9A-Z]{5}|PGRST[0-9]{3})$/.test(error?.code || '')
    ? error.code : 'UNKNOWN';
  failure.httpStatus = Number.isInteger(error?.reportHttpStatus) ? error.reportHttpStatus : null;
  return failure;
}

// Continue until an empty page, not a short page: a deployment's PostgREST
// maximum may be smaller than our requested range. A unique tie-breaker keeps
// same-date/group records from moving between pages.
export async function readAllReportRows(query) {
  const rows = [];
  for (let offset = 0; ; ) {
    const { data, error, status } = await query.range(offset, offset + 499);
    if (error) return { data: null, error: { ...error, reportHttpStatus: status } };
    if (!data?.length) return { data: rows, error: null };
    rows.push(...data);
    offset += data.length;
  }
}

// Bound URL size as well as page size. Factories return builders synchronously.
export async function readReportIds(ids, makeQuery) {
  const rows = [];
  for (let i = 0; i < ids.length; i += 100) {
    const result = await readAllReportRows(makeQuery(ids.slice(i, i + 100)));
    if (result.error) return result;
    rows.push(...result.data);
  }
  return { data: rows, error: null };
}

export function reportInvoiceRecord(bookings) {
  return bookings.find(b => b.accounting_invoice_id || b.xero_invoice_id)
    || bookings.find(b => b.status !== 'cancelled' && b.invoice_recovery_status === 'needs_review')
    || bookings.find(b => b.status !== 'cancelled' && ['pending', 'processing', 'retry'].includes(b.invoice_recovery_status))
    || bookings[0];
}

export default async function handler(req, res, publicPoOnly = false) {
  res.setHeader?.('Cache-Control', 'private, no-store');
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!supabase) {
    return res.status(500).json({ error: 'Database not configured' });
  }

  try {
    const tenantContext = await getTenantContext(req);
    if (!tenantContext?.tenantId || !tenantContext.isAuthenticated) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    if (tenantContext.tenantMismatch) {
      return res.status(409).json({ error: 'Workspace context changed. Reload this page.' });
    }
    if (publicPoOnly ? !(tenantContext.roleId
      ? await hasFeatureAccess(tenantContext.roleId, 'events.public-invoice-po-report', tenantContext.memberExcludedFeatures)
      : tenantContext.isSuperAdmin === true) : (!(await hasAdminAccess(tenantContext)) ||
        (tenantContext.roleId && !(await hasFeatureAccess(tenantContext.roleId, 'events.event-report', tenantContext.memberExcludedFeatures))))) {
      return res.status(403).json({ error: 'You do not have access to the Event Registration Report' });
    }

    const { tenantId } = tenantContext;
    const { eventId, eventName, internalReference, dateFrom, dateTo, eventDateFrom, eventDateTo, generate, name, email } =
      publicPoOnly ? { eventId: req.query?.eventId, generate: 'true' } : req.query;
    if ([name, email].some(value => value != null && typeof value !== 'string')) {
      return res.status(400).json({ error: 'Name and Email must be text' });
    }
    if (publicPoOnly && eventId != null && (typeof eventId !== 'string' || !/^[0-9a-f-]{36}$/i.test(eventId))) {
      return res.status(400).json({ error: 'Invalid event selection' });
    }

    let { data: regularEvents, error: eventsError } = await readAllReportRows(supabase
      .from('event')
      .select('id, title, start_date, end_date, status, internal_reference, is_complex, is_online, zoom_meeting_id, zoom_webinar_id, attendance_tracking_enabled, attendance_provider')
      .eq('tenant_id', tenantId)
      .order('start_date', { ascending: false }).order('id'));

    if (eventsError && /end_date/i.test(eventsError.message || '')) {
      console.warn('[Event Registration Report] event.end_date column unavailable, retrying without it');
      const fallback = await readAllReportRows(supabase
        .from('event')
        .select('id, title, start_date, status, internal_reference, is_complex, is_online, zoom_meeting_id, zoom_webinar_id, attendance_tracking_enabled, attendance_provider')
        .eq('tenant_id', tenantId)
        .order('start_date', { ascending: false }).order('id'));
      regularEvents = fallback.data;
      eventsError = fallback.error;
    }

    if (eventsError) {
      console.error('[Event Registration Report] events', { providerCode: reportQueryFailure('events', eventsError).providerCode });
      return res.status(500).json({ error: 'Failed to fetch events' });
    }

    let { data: complexEvents, error: complexEventsError } = await readAllReportRows(supabase
      .from('complex_event')
      .select('id, title, start_date, end_date, status, is_online, attendance_tracking_enabled, attendance_provider')
      .eq('tenant_id', tenantId)
      .order('start_date', { ascending: false }).order('id'));

    if (complexEventsError && /end_date/i.test(complexEventsError.message || '')) {
      console.warn('[Event Registration Report] complex_event.end_date column unavailable, retrying without it');
      const fallback = await readAllReportRows(supabase
        .from('complex_event')
        .select('id, title, start_date, status, is_online, attendance_tracking_enabled, attendance_provider')
        .eq('tenant_id', tenantId)
        .order('start_date', { ascending: false }).order('id'));
      complexEvents = fallback.data;
      complexEventsError = fallback.error;
    }

    if (complexEventsError) {
      console.error('[Event Registration Report] complex_events', { providerCode: reportQueryFailure('complex_events', complexEventsError).providerCode });
      return res.status(500).json({ error: 'Failed to fetch complex events' });
    }

    // TBC events must be discoverable for interest searches. They are excluded
    // from booking/financial paths below, after the separate waiting-list read.

    const allEvents = [
      ...(regularEvents || []).map(e => ({
        ...e,
        source: 'event',
        has_zoom: !!(e.zoom_meeting_id || e.zoom_webinar_id),
        has_attendance: !!e.attendance_tracking_enabled || e.is_online !== true,
      })),
      ...(complexEvents || []).map(e => ({
        ...e,
        is_complex: true,
        internal_reference: null,
        source: 'complex_event',
        has_zoom: false,
        has_attendance: !!e.attendance_tracking_enabled || e.is_online !== true,
      }))
    ].sort((a, b) => {
      const aDate = a.start_date ? new Date(a.start_date) : new Date(0);
      const bDate = b.start_date ? new Date(b.start_date) : new Date(0);
      return bDate - aDate;
    });

    let bookingGroups = [];
    let waitingEntries = [];
    let organizations = {};
    let commercialAllocations = [];
    let hasZoomForSelectedEvents = false;
    let hasAttendanceForSelectedEvents = false;
    let summary = {
      totalRevenue: 0,
      totalVoucher: 0,
      totalTrainingFund: 0,
      totalDiscount: 0,
      totalAccountPayments: 0,
      totalStripePayments: 0,
      hasUnavailableRevenue: false,
      isPartialRevenue: false,
      revenueUnavailableReason: null,
      revenueCountedGroups: 0,
      revenueUnavailableGroups: 0,
      revenueExcludedBookings: 0,
      revenueUnavailableReasons: {},
      revenueExcludedByReason: {},
      hasUnavailableTicketTotal: false,
      hasUnavailableDiscount: false,
      hasUnavailableAfterDiscount: false,
      hasUnavailablePricePaid: false,
      countByMethod: {},
      countByStatus: {},
      totalBookings: 0,
      totalGroups: 0,
    };

    const shouldGenerate = generate === 'true' || eventId;

    if (shouldGenerate) {
      let targetEventIds = [];
      let targetComplexEventIds = [];

      if (eventId) {
        // Validate against this tenant's events, including TBC interest events.
        const isComplexEvent = (complexEvents || []).some(e => e.id === eventId);
        const isRegularEvent = (regularEvents || []).some(e => e.id === eventId);
        if (isComplexEvent) {
          targetComplexEventIds = [eventId];
        } else if (isRegularEvent) {
          targetEventIds = [eventId];
        }
      } else {
        let filteredEvents = allEvents;

        if (eventName) {
          const q = eventName.toLowerCase();
          filteredEvents = filteredEvents.filter(e =>
            (e.title || '').toLowerCase().includes(q)
          );
        }

        if (internalReference) {
          const q = internalReference.toLowerCase();
          filteredEvents = filteredEvents.filter(e =>
            (e.internal_reference || '').toLowerCase().includes(q)
          );
        }

        for (const e of filteredEvents) {
          if (e.source === 'complex_event') {
            targetComplexEventIds.push(e.id);
          } else {
            targetEventIds.push(e.id);
          }
        }
      }

      // Event date range filter: simple events use event.start_date; complex
      // events use the earliest complex_event_session start_time, falling back
      // to complex_event.start_date when the event has no sessions. Applied to
      // the target ID lists (including the direct eventId path) BEFORE bookings
      // are fetched. Bounds are whole days, inclusive.
      if (eventDateFrom || eventDateTo) {
        const fromMs = eventDateFrom ? new Date(eventDateFrom + 'T00:00:00.000Z').getTime() : null;
        let toMs = null;
        if (eventDateTo) {
          const toDate = new Date(eventDateTo + 'T00:00:00.000Z');
          toDate.setUTCDate(toDate.getUTCDate() + 1);
          toMs = toDate.getTime();
        }

        const inRange = (dateValue) => {
          if (!dateValue) return false;
          const ms = new Date(dateValue).getTime();
          if (Number.isNaN(ms)) return false;
          if (fromMs !== null && ms < fromMs) return false;
          if (toMs !== null && ms >= toMs) return false;
          return true;
        };

        if (targetEventIds.length > 0) {
          const startDateById = new Map((regularEvents || []).map(e => [e.id, e.start_date]));
          targetEventIds = targetEventIds.filter(id => inRange(startDateById.get(id)));
        }

        if (targetComplexEventIds.length > 0) {
          const earliestSessionByEvent = new Map();
          const { data: sessionRows, error: sessionsError } = await readReportIds(targetComplexEventIds, ids => supabase
            .from('complex_event_session')
            .select('complex_event_id, start_time')
            .in('complex_event_id', ids)
            .eq('tenant_id', tenantId).order('id'));

          if (sessionsError) {
            throw reportQueryFailure('event_date_sessions', sessionsError);
          } else {
            for (const s of sessionRows || []) {
              if (!s.start_time) continue;
              const ms = new Date(s.start_time).getTime();
              if (Number.isNaN(ms)) continue;
              const existing = earliestSessionByEvent.get(s.complex_event_id);
              if (existing === undefined || ms < existing) {
                earliestSessionByEvent.set(s.complex_event_id, ms);
              }
            }
          }

          const complexStartById = new Map((complexEvents || []).map(e => [e.id, e.start_date]));
          targetComplexEventIds = targetComplexEventIds.filter(id => {
            const sessionMs = earliestSessionByEvent.get(id);
            if (sessionMs !== undefined) {
              if (fromMs !== null && sessionMs < fromMs) return false;
              if (toMs !== null && sessionMs >= toMs) return false;
              return true;
            }
            return inRange(complexStartById.get(id));
          });
        }
      }

      if (!publicPoOnly) {
        try {
          waitingEntries = await readWaitingListReport(supabase, tenantId,
            { simple: targetEventIds, complex: targetComplexEventIds },
            { name, email, dateFrom, dateTo }, readReportIds);
        } catch (error) {
          throw reportQueryFailure('waiting_list', error);
        }
        // Interest-only TBC events must not contribute bookings, allocations,
        // attendance or financial totals, even when selected by exact ID.
        const countableSimple = new Set((regularEvents || []).filter(e => e.status !== 'tbc').map(e => e.id));
        const countableComplex = new Set((complexEvents || []).filter(e => e.status !== 'tbc').map(e => e.id));
        targetEventIds = targetEventIds.filter(id => countableSimple.has(id));
        targetComplexEventIds = targetComplexEventIds.filter(id => countableComplex.has(id));
      }

      const allocationQueries = [];
      if (!publicPoOnly && targetEventIds.length > 0) {
        allocationQueries.push(
          supabase.from('sales_commercial_allocation_totals').select('*')
            .eq('tenant_id', tenantId).eq('event_reference_kind', 'simple')
            .in('event_id', targetEventIds),
        );
      }
      if (!publicPoOnly && targetComplexEventIds.length > 0) {
        allocationQueries.push(
          supabase.from('sales_commercial_allocation_totals').select('*')
            .eq('tenant_id', tenantId).eq('event_reference_kind', 'complex')
            .in('event_id', targetComplexEventIds),
        );
      }
      if (allocationQueries.length > 0) {
        const allocationResults = await Promise.all(allocationQueries);
        for (const result of allocationResults) {
          if (result.error) {
            // The report remains usable while the allocation migration rolls out.
            if (result.error.code !== '42P01' && result.error.code !== 'PGRST205') {
              console.error('[Event Registration Report] commercial_allocations', { providerCode: reportQueryFailure('commercial_allocations', result.error).providerCode });
            }
          } else {
            commercialAllocations.push(...(result.data || []));
          }
        }
      }

      const eventMap = {};
      for (const ev of allEvents) {
        eventMap[ev.id] = {
          title: ev.title,
          internal_reference: ev.internal_reference,
          is_complex: ev.is_complex,
          source: ev.source,
          has_zoom: ev.has_zoom,
           has_attendance: ev.has_attendance,
           has_teams: false,
          start_date: ev.start_date || null,
          end_date: ev.end_date || null,
        };
      }

      let allBookings = [];

      for (let offset = 0; offset < targetEventIds.length; offset += 100) {
        let bookingQuery = supabase
          .from('booking')
          .select('id, event_id, member_id, attendee_email, attendee_first_name, attendee_last_name, ticket_price, total_cost, payment_method, purchaser_context, voucher_amount, training_fund_amount, account_amount, purchase_order_number, po_to_follow, stripe_payment_intent_id, ticket_class_name, ticket_class_id, organization_id, booking_reference, booking_group_reference, xero_invoice_id, xero_invoice_number, xero_invoice_error, accounting_provider, accounting_invoice_id, accounting_invoice_number, invoice_recovery_status, invoice_recovery_next_attempt_at, is_guest_booking, status, created_at, checked_in_at, checked_in_by, third_party_consent, designation, buddy, badge, dietary_selections, allergy_selections, accessibility_selections, discount_code_id, discount_code_amount, attendee_job_title, attendee_phone, guest_organisation_name')
          .in('event_id', targetEventIds.slice(offset, offset + 100))
          .eq('tenant_id', tenantId)
          .order('booking_group_reference', { ascending: true, nullsFirst: false })
          .order('created_at', { ascending: false }).order('id');

        if (publicPoOnly) bookingQuery = bookingQuery.or('payment_method.eq.public_invoice_po,and(purchaser_context->>booking_contract_version.eq.2,purchaser_context->>original_payment_method.eq.public_invoice_po)').eq('purchaser_context->>classification', 'public_non_member');
        if (dateFrom) {
          bookingQuery = bookingQuery.gte('created_at', new Date(dateFrom + 'T00:00:00.000Z').toISOString());
        }
        if (dateTo) {
          const toDate = new Date(dateTo + 'T00:00:00.000Z');
          toDate.setUTCDate(toDate.getUTCDate() + 1);
          bookingQuery = bookingQuery.lt('created_at', toDate.toISOString());
        }

        const { data: bookingData, error: bookingsError } = await readAllReportRows(bookingQuery);

        if (bookingsError) {
          console.error('[Event Registration Report] bookings', { providerCode: reportQueryFailure('bookings', bookingsError).providerCode });
          return res.status(500).json({ error: 'Failed to fetch bookings' });
        }

        allBookings.push(...(bookingData || []).map(b => ({
          ...b,
          _report_booking_source: 'standard',
        })));
      }

      for (let offset = 0; offset < targetComplexEventIds.length; offset += 100) {
        let complexBookingQuery = supabase
          .from('complex_event_booking')
          .select('id, event_id, member_id, attendee_email, attendee_first_name, attendee_last_name, ticket_price, total_paid, payment_method, payment_status, purchaser_context, purchase_order_number, voucher_amount, training_fund_amount, account_balance_amount, stripe_payment_intent_id, ticket_class_name, ticket_class_id, organization_id, booking_reference, booking_group_reference, xero_invoice_id, xero_invoice_number, accounting_provider, accounting_invoice_id, accounting_invoice_number, invoice_recovery_status, invoice_recovery_next_attempt_at, discount_code, discount_amount, status, created_at, third_party_consent, designation, buddy, badge, dietary_selections, allergy_selections, accessibility_selections, attendee_job_title, attendee_phone, attendee_organization')
          .in('event_id', targetComplexEventIds.slice(offset, offset + 100))
          .eq('tenant_id', tenantId)
          .order('booking_group_reference', { ascending: true, nullsFirst: false })
          .order('created_at', { ascending: false }).order('id');

        if (dateFrom) {
          complexBookingQuery = complexBookingQuery.gte('created_at', new Date(dateFrom + 'T00:00:00.000Z').toISOString());
        }
        if (dateTo) {
          const toDate = new Date(dateTo + 'T00:00:00.000Z');
          toDate.setUTCDate(toDate.getUTCDate() + 1);
          complexBookingQuery = complexBookingQuery.lt('created_at', toDate.toISOString());
        }

        if (publicPoOnly) complexBookingQuery = complexBookingQuery.or('payment_method.eq.public_invoice_po,and(purchaser_context->>booking_contract_version.eq.2,purchaser_context->>original_payment_method.eq.public_invoice_po)').eq('purchaser_context->>classification', 'public_non_member');
        const { data: complexBookingData, error: complexBookingsError } = await readAllReportRows(complexBookingQuery);

        if (complexBookingsError) {
          console.error('[Event Registration Report] complex_bookings', { providerCode: reportQueryFailure('complex_bookings', complexBookingsError).providerCode });
          return res.status(500).json({ error: 'Failed to fetch complex event bookings' });
        } else {
          const normalizedComplexBookings = (complexBookingData || []).map(b => ({
            ...b,
            _report_booking_source: 'complex',
            // Invoice intentions have no payment, but retain a registration value.
            total_cost: isPublicInvoicePo(b) ? b.ticket_price : b.total_paid,
            account_amount: b.account_balance_amount || 0,
            purchase_order_number: b.purchase_order_number || null,
            po_to_follow: null,
            is_guest_booking: !b.member_id,
            // Normalize discount-code fields to the common shape used by standard bookings.
            // Complex events store the code amount in `discount_amount` and the code string in `discount_code`;
            // their `total_paid`/`ticket_price` are already net of the code, so folding `discount_amount`
            // into the group discount does NOT double count.
            discount_code_amount: b.discount_amount || 0,
            discount_code_label: b.discount_code || null
          }));
          allBookings.push(...normalizedComplexBookings);
        }
      }

      await attachSalesTicketValues(supabase, tenantId, allBookings);

      const complexEventIds = Object.entries(eventMap)
        .filter(([, ev]) => ev.is_complex)
        .map(([id]) => id);

      let ticketClassMap = {};
      const reportTrackNames = {};
      if (complexEventIds.length > 0) {
        const { data: ticketClasses, error } = await selectWithTicketDays(columns => readReportIds(complexEventIds, ids => supabase
          .from('complex_event_ticket_class')
          .select(columns)
          .in('complex_event_id', ids)
          .eq('tenant_id', tenantId).order('id')), 'id, name, linked_track_ids, all_tracks, complex_event_id');
        if (error) throw reportQueryFailure('ticket_classes', error);

        if (ticketClasses) {
          for (const tc of ticketClasses) {
            ticketClassMap[tc.id] = tc;
          }
        }
        // Track names so the report shows which rooms/tracks (and days) each
        // booking's ticket covers, e.g. "Meeting Room 1 · Tue 12 May".
        const { data: reportTracks, error: tracksError } = await readReportIds(complexEventIds, ids => supabase
          .from('complex_event_track')
          .select('id, name, complex_event_id')
          .in('complex_event_id', ids)
          .eq('tenant_id', tenantId).order('id'));
        if (tracksError) throw reportQueryFailure('ticket_tracks', tracksError);
        for (const t of reportTracks || []) reportTrackNames[t.id] = t.name;
      }

      const orgIds = [...new Set(allBookings.map(b => b.organization_id).filter(Boolean))];
      if (orgIds.length > 0) {
        const { data: orgs, error: orgsError } = await readReportIds(orgIds, ids => supabase
          .from('organization')
          .select('id, name')
          .eq('tenant_id', tenantId)
          .in('id', ids).order('id'));
        if (orgsError) throw reportQueryFailure('registration_organizations', orgsError);

        if (!orgsError && orgs) {
          for (const org of orgs) {
            organizations[org.id] = org.name;
          }
        }
      }

      // Resolve discount-code labels for standard bookings (which store discount_code_id, not the code string).
      // Complex bookings already carry `discount_code_label` from normalization above.
      const discountCodeIds = [...new Set(allBookings.map(b => b.discount_code_id).filter(Boolean))];
      if (discountCodeIds.length > 0) {
        const { data: discountCodes, error } = await readReportIds(discountCodeIds, ids => supabase
          .from('discount_code')
          .select('id, code')
          .in('id', ids)
          .eq('tenant_id', tenantId).order('id'));
        if (error) throw reportQueryFailure('registration_discounts', error);
        const codeById = new Map((discountCodes || []).map(c => [c.id, c.code]));
        for (const b of allBookings) {
          if (b.discount_code_id && !b.discount_code_label) {
            b.discount_code_label = codeById.get(b.discount_code_id) || null;
          }
        }
      }

      const attendanceByBookingId = {};
      const attendanceTargetsByEventId = {};
      const allTargetIds = [...targetEventIds, ...targetComplexEventIds];

      let flagMap = new Map();
      if (allTargetIds.length > 0) {
        flagMap = await buildEventCheckinFlagMap({ tenantId, eventIds: allTargetIds });
      }

      if (allTargetIds.length > 0) {
        // A Teams identity is useful before its first Graph report creates an
        // attendance_target. Surface it rather than making first-sync meetings
        // look like they have no Teams attendance configured.
        const { data: teamBindings, error: teamBindingsError } = await readReportIds(allTargetIds, ids => supabase
          .from('teams_attendance_binding').select('event_id')
          .in('event_id', ids).eq('tenant_id', tenantId).eq('enabled', true).order('id'));
        if (teamBindingsError) {
          console.error('[Event Registration Report] Teams binding unavailable', {
            providerCode: reportQueryFailure('teams_attendance_binding', teamBindingsError).providerCode,
          });
        } else {
          for (const binding of teamBindings || []) {
            if (eventMap[binding.event_id]) eventMap[binding.event_id].has_teams = true;
            const eventSummary = allEvents.find(event => event.id === binding.event_id);
            if (eventSummary) eventSummary.has_teams = true;
          }
        }
        const { data: targets, error: targetsError } = await readReportIds(allTargetIds, ids => supabase
          .from('attendance_target')
          .select('id, provider, target_type, target_id, event_id, provider_target_type, effective_threshold_minutes, tracking_enabled, scheduled_end_at')
          .in('event_id', ids)
          .eq('tenant_id', tenantId).order('id'));

        if (targetsError) {
          throw reportQueryFailure('attendance_target', targetsError);
        } else if (targets?.length) {
          const activeTargets = targets.filter(target => target.tracking_enabled !== false);
          const attendanceTargetIds = activeTargets.map(target => target.id);
          const targetById = new Map(activeTargets.map(target => [target.id, target]));

          for (const target of activeTargets) {
            if (!attendanceTargetsByEventId[target.event_id]) attendanceTargetsByEventId[target.event_id] = [];
            attendanceTargetsByEventId[target.event_id].push(target);
            if (eventMap[target.event_id]) eventMap[target.event_id].has_attendance = true;
            if (eventMap[target.event_id] && target.provider === 'teams') {
              eventMap[target.event_id].has_teams = true;
              const eventSummary = allEvents.find((event) => event.id === target.event_id);
              if (eventSummary) eventSummary.has_teams = true;
            }
          }
          hasAttendanceForSelectedEvents = activeTargets.length > 0;

          const sessionTargetIds = activeTargets
            .filter(target => target.target_type === 'complex_event_session')
            .map(target => target.target_id);
          const agendaTargetIds = activeTargets
            .filter(target => target.target_type === 'agenda_item')
            .map(target => target.target_id);
          const targetLabels = new Map();

          if (sessionTargetIds.length > 0) {
            const { data: sessions, error } = await readReportIds(sessionTargetIds, ids => supabase
              .from('complex_event_session')
              .select('id, title, start_time, end_time')
              .in('id', ids)
              .eq('tenant_id', tenantId).order('id'));
            if (error) {
              throw reportQueryFailure('attendance_session_labels', error);
            } else {
              for (const session of sessions || []) {
                targetLabels.set(session.id, {
                  title: session.title || 'Session',
                  start_at: session.start_time || null,
                  end_at: session.end_time || null,
                });
              }
            }
          }

          if (agendaTargetIds.length > 0) {
            const { data: agendaItems, error } = await readReportIds(agendaTargetIds, ids => supabase
              .from('event_agenda_item')
              .select('id, description, item_type, start_date, end_date')
              .in('id', ids)
              .eq('tenant_id', tenantId).order('id'));
            if (error) {
              throw reportQueryFailure('attendance_agenda_labels', error);
            } else {
              for (const item of agendaItems || []) {
                targetLabels.set(item.id, {
                  title: item.description || item.item_type || 'Agenda item',
                  start_at: item.start_date || null,
                  end_at: item.end_date || null,
                });
              }
            }
          }

          const latestRunByTarget = new Map();
          const { data: syncRuns, error: syncRunsError } = await readReportIds(attendanceTargetIds, ids => supabase
            .from('attendance_sync_run')
            .select('id, attendance_target_id, status, attempted_at, completed_at, error_code, error_message')
            .in('attendance_target_id', ids)
            .eq('tenant_id', tenantId)
            .order('attempted_at', { ascending: false }).order('id'));
          if (syncRunsError) {
            throw reportQueryFailure('attendance_sync_run', syncRunsError);
          } else {
            for (const run of syncRuns || []) {
              if (!latestRunByTarget.has(run.attendance_target_id)) {
                latestRunByTarget.set(run.attendance_target_id, run);
              }
            }
          }

          const bookingIds = allBookings.map(booking => booking.id);
          let currentOutcomes = [];
          let participantMatches = [];
          if (bookingIds.length > 0) {
            // Batch booking IDs, then intersect targets locally. Sending both
            // all-event ID lists produced a >32KB URL rejected by the gateway.
            const selectedTargets = new Set(attendanceTargetIds);
            const outcomesResult = await readReportIds(bookingIds, ids => supabase
              .from('attendance_current_outcome')
              .select('provider, attendance_target_id, booking_type, booking_id, status, duration_seconds, threshold_minutes, updated_at')
              .in('booking_id', ids)
              .eq('tenant_id', tenantId)
              .order('provider').order('attendance_target_id').order('booking_type').order('booking_id'));
            if (outcomesResult.error) {
              throw reportQueryFailure('attendance_current_outcome', outcomesResult.error);
            } else {
              currentOutcomes = (outcomesResult.data || []).filter(row => selectedTargets.has(row.attendance_target_id));
            }

            const matchesResult = await readReportIds(bookingIds, ids => supabase
              .from('attendance_participant_match')
              .select('attendance_target_id, participant_key, booking_id, booking_type, match_status, matched_by')
              .in('booking_id', ids)
              .eq('tenant_id', tenantId).order('id'));
            if (matchesResult.error) {
              throw reportQueryFailure('attendance_participant_match', matchesResult.error);
            } else {
              participantMatches = (matchesResult.data || []).filter(row => selectedTargets.has(row.attendance_target_id));
            }
          }

          const intervalsByTargetAndParticipant = new Map();
          if (participantMatches.length > 0) {
            const { data: intervals, error } = await readReportIds(attendanceTargetIds, ids => supabase
              .from('attendance_participant_interval')
              .select('attendance_target_id, participant_key, joined_at, left_at, duration_seconds')
              .in('attendance_target_id', ids)
              .eq('tenant_id', tenantId).order('id'));
            if (error) {
              throw reportQueryFailure('attendance_participant_interval', error);
            } else {
              for (const interval of intervals || []) {
                const key = `${interval.attendance_target_id}::${interval.participant_key}`;
                if (!intervalsByTargetAndParticipant.has(key)) intervalsByTargetAndParticipant.set(key, []);
                intervalsByTargetAndParticipant.get(key).push(interval);
              }
            }
          }

          const matchByTargetAndBooking = new Map();
          for (const match of participantMatches) {
            matchByTargetAndBooking.set(`${match.attendance_target_id}::${match.booking_id}`, match);
          }
          const outcomeByTargetAndBooking = new Map();
          for (const outcome of currentOutcomes) {
            outcomeByTargetAndBooking.set(`${outcome.attendance_target_id}::${outcome.booking_id}`, outcome);
          }

          for (const booking of allBookings) {
            const bookingType = eventMap[booking.event_id]?.is_complex ? 'complex_event_booking' : 'booking';
            const applicableTargets = attendanceTargetsByEventId[booking.event_id] || [];
            const details = applicableTargets.map(target => {
              const outcome = outcomeByTargetAndBooking.get(`${target.id}::${booking.id}`);
              const run = latestRunByTarget.get(target.id);
              const match = matchByTargetAndBooking.get(`${target.id}::${booking.id}`);
              const intervals = match
                ? (intervalsByTargetAndParticipant.get(`${target.id}::${match.participant_key}`) || [])
                : [];
              const timestamps = intervals
                .filter(interval => interval.joined_at)
                .sort((a, b) => new Date(a.joined_at) - new Date(b.joined_at));
              let status = outcome?.status || null;
              if (!status && (run?.status === 'pending' || run?.status === 'running')) status = 'pending';
              if (!status && run?.status === 'error') status = 'sync_failed';
              if (!status && booking.status === 'confirmed') status = 'pending';
              if (status === 'error') status = 'sync_failed';
              const label = targetLabels.get(target.target_id);
              return {
                target_id: target.target_id,
                attendance_target_id: target.id,
                target_type: target.target_type,
                target_title: label?.title || (target.target_type === 'event' ? eventMap[booking.event_id]?.title : null),
                target_start_at: label?.start_at || null,
                target_end_at: label?.end_at || null,
                provider: outcome?.provider || target.provider,
                provider_target_type: target.provider_target_type,
                booking_type: outcome?.booking_type || bookingType,
                status,
                duration_seconds: outcome?.duration_seconds ?? 0,
                duration_minutes: outcome ? Number((outcome.duration_seconds / 60).toFixed(2)) : 0,
                threshold_minutes: outcome?.threshold_minutes ?? target.effective_threshold_minutes,
                joined_at: timestamps[0]?.joined_at || null,
                left_at: timestamps.length ? timestamps[timestamps.length - 1].left_at : null,
                interval_count: intervals.length,
                match_status: match?.match_status || null,
                matched_by: match?.matched_by || null,
                outcome_updated_at: outcome?.updated_at || null,
                sync_status: run?.status || null,
                sync_attempted_at: run?.attempted_at || null,
                sync_error_code: run?.error_code || null,
                sync_error_message: run?.error_message || null,
              };
            }).filter(detail => detail.status);
            if (details.length) attendanceByBookingId[booking.id] = details;
          }
        }
      }

      // In-person check-in attendance (simple booking.checked_in_at + complex arrival/session check-ins).
      const inPersonComplexEventIds = targetComplexEventIds.filter(id => eventMap[id]?.is_online !== true);
      const complexArrivalByBookingId = new Map();
      const complexSessionsByBookingId = new Map();
      const checkinSessionLabelById = new Map();

      if (inPersonComplexEventIds.length > 0 && allBookings.length > 0) {
        const [arrivalRes, sessionCheckinRes] = await Promise.all([
          readReportIds(inPersonComplexEventIds, ids => supabase
            .from('complex_event_booking_checkin')
            .select('id, booking_id, complex_event_id, checked_in_at, checked_in_by')
            .in('complex_event_id', ids)
            .eq('tenant_id', tenantId)
            .not('checked_in_at', 'is', null)
            .order('id')),
          readReportIds(inPersonComplexEventIds, ids => supabase
            .from('complex_event_session_checkin')
            .select('id, booking_id, complex_event_id, session_id, checked_in_at, checked_in_by')
            .in('complex_event_id', ids)
            .eq('tenant_id', tenantId)
            .not('checked_in_at', 'is', null)
            .order('id')),
        ]);

        if (!arrivalRes.error) {
          for (const row of arrivalRes.data || []) {
            if (row?.booking_id && row.checked_in_at) {
              complexArrivalByBookingId.set(row.booking_id, row);
            }
          }
        } else if (!['42P01', 'PGRST205'].includes(arrivalRes.error.code)) {
          console.error('[Event Registration Report] complex_event_booking_checkin unavailable', {
            providerCode: reportQueryFailure('complex_event_booking_checkin', arrivalRes.error).providerCode,
          });
        }

        const checkedInSessionIds = new Set();
        if (!sessionCheckinRes.error) {
          for (const row of sessionCheckinRes.data || []) {
            if (!row?.booking_id || !row.checked_in_at) continue;
            if (!complexSessionsByBookingId.has(row.booking_id)) {
              complexSessionsByBookingId.set(row.booking_id, []);
            }
            complexSessionsByBookingId.get(row.booking_id).push(row);
            if (row.session_id) checkedInSessionIds.add(row.session_id);
          }
        } else if (!['42P01', 'PGRST205'].includes(sessionCheckinRes.error.code)) {
          console.error('[Event Registration Report] complex_event_session_checkin unavailable', {
            providerCode: reportQueryFailure('complex_event_session_checkin', sessionCheckinRes.error).providerCode,
          });
        }

        if (checkedInSessionIds.size > 0) {
          const { data: sessionMetaRows, error: sessionMetaErr } = await readReportIds([...checkedInSessionIds], ids => supabase
            .from('complex_event_session')
            .select('id, title, start_time, end_time')
            .in('id', ids)
            .eq('tenant_id', tenantId)
            .order('id'));
          if (!sessionMetaErr) {
            for (const s of sessionMetaRows || []) {
              checkinSessionLabelById.set(s.id, s);
            }
          }
        }
      }

      if (allTargetIds.some(id => eventMap[id]?.is_online !== true)) {
        hasAttendanceForSelectedEvents = true;
      }
      if (mergeInPersonCheckinAttendance({
        allBookings,
        eventMap,
        attendanceByBookingId,
        complexArrivalByBookingId,
        complexSessionsByBookingId,
        sessionLabelById: checkinSessionLabelById,
      })) {
        hasAttendanceForSelectedEvents = true;
      }

      if (targetComplexEventIds.length > 0) {
        const { data: ceSessionsWithZoom } = await supabase
          .from('complex_event_session')
          .select('id, zoom_meeting_id, zoom_webinar_id, complex_event_id')
          .in('complex_event_id', targetComplexEventIds)
          .eq('tenant_id', tenantId);

        if (ceSessionsWithZoom) {
          const hasZoomSession = ceSessionsWithZoom.some(s => s.zoom_meeting_id || s.zoom_webinar_id);
          if (hasZoomSession) hasZoomForSelectedEvents = true;
          for (const ceId of targetComplexEventIds) {
            if (eventMap[ceId]) {
              eventMap[ceId].has_zoom = ceSessionsWithZoom.some(s => s.complex_event_id === ceId && (s.zoom_meeting_id || s.zoom_webinar_id));
            }
          }
        }
      }
      if (targetEventIds.length > 0) {
        for (const eid of targetEventIds) {
          if (eventMap[eid]?.has_zoom) hasZoomForSelectedEvents = true;
        }
      }

      const groupMap = new Map();
      for (const b of allBookings) {
        const groupKey = `${b._report_booking_source}:${b.event_id}:${b.booking_group_reference || `single_${b.id}`}`;
        if (!groupMap.has(groupKey)) {
          groupMap.set(groupKey, []);
        }
        groupMap.get(groupKey).push(b);
      }

      const groupBookerInfo = new Map();
      const realGroupRefs = [...new Set(allBookings.filter(b => b._report_booking_source === 'standard').map(b => b.booking_group_reference).filter(Boolean))];

      if (realGroupRefs.length > 0) {
        const { data: egbRows, error } = await readReportIds(realGroupRefs, ids => supabase
          .from('event_group_booking')
          .select('booking_reference, booker_email, booker_first_name, booker_last_name')
          .eq('tenant_id', tenantId)
          .in('booking_reference', ids).order('id'));
        if (error) throw reportQueryFailure('registration_bookers', error);

        if (egbRows) {
          for (const row of egbRows) {
            if (row.booking_reference) {
              for (const [key, members] of groupMap) {
                if (members[0]._report_booking_source === 'standard' && members[0].booking_group_reference === row.booking_reference) {
                  groupBookerInfo.set(key, {
                    email: row.booker_email,
                    first_name: row.booker_first_name || null,
                    last_name: row.booker_last_name || null,
                    source: 'event_group_booking',
                  });
                }
              }
            }
          }
        }
      }

      // Look up member info for booker resolution (groups without explicit booker info)
      // and for the legacy attendee-job-title fallback (all bookings with a member_id).
      const memberIdsToLookup = new Set();
      for (const b of allBookings) {
        if (b.member_id) memberIdsToLookup.add(b.member_id);
      }

      const memberInfoById = new Map();
      if (memberIdsToLookup.size > 0) {
        const { data: memberRows, error } = await readReportIds([...memberIdsToLookup], ids => supabase
          .from('member')
          .select('id, email, first_name, last_name, job_title')
          .eq('tenant_id', tenantId)
          .in('id', ids).order('id'));
        if (error) throw reportQueryFailure('registration_member_identities', error);
        if (memberRows) {
          for (const m of memberRows) {
            memberInfoById.set(m.id, m);
          }
        }
      }

      for (const [groupKey, members] of groupMap) {
        if (groupBookerInfo.has(groupKey)) continue;

        const memberBooking = members.find(b => b.member_id && memberInfoById.has(b.member_id));
        if (memberBooking) {
          const m = memberInfoById.get(memberBooking.member_id);
          if (m?.email) {
            groupBookerInfo.set(groupKey, {
              email: m.email,
              first_name: m.first_name || null,
              last_name: m.last_name || null,
              source: 'member',
            });
            continue;
          }
        }

        const earliest = [...members].sort((a, b) => {
          const aT = a.created_at ? new Date(a.created_at).getTime() : 0;
          const bT = b.created_at ? new Date(b.created_at).getTime() : 0;
          return aT - bT;
        })[0];
        if (earliest?.attendee_email) {
          groupBookerInfo.set(groupKey, {
            email: earliest.attendee_email,
            first_name: earliest.attendee_first_name || null,
            last_name: earliest.attendee_last_name || null,
            source: 'earliest_attendee',
          });
        }
      }

      // Resolve identities against complete groups before any financial aggregation.
      // Literal in-memory matching never interpolates user text into PostgREST syntax.
      for (const [key, members] of groupMap) {
        if (publicPoOnly && members.every(b => String(b.status || '').trim().toLowerCase() === 'cancelled')) {
          groupMap.delete(key);
          continue;
        }
        if (!registrationGroupMatches({
          attendees: members,
          booker: groupBookerInfo.get(key),
          purchasers: members.map(b => publicInvoicePurchaser(b.purchaser_context)).filter(Boolean),
        }, name, email)) groupMap.delete(key);
      }
      allBookings = [...groupMap.values()].flat();

      let totalVoucher = 0;
      let totalTrainingFund = 0;
      let totalDiscount = 0;
      let totalAccountPayments = 0;
      let totalStripePayments = 0;
      let hasUnavailableTicketTotal = false;
      let hasUnavailableDiscount = false;
      let hasUnavailableAfterDiscount = false;
      let hasUnavailablePricePaid = false;
      const countByMethod = {};
      const countByStatus = {};

      for (const [groupKey, members] of groupMap) {
        const groupRef = members[0].booking_group_reference || `single_${members[0].id}`;
        const bookerInfo = groupBookerInfo.get(groupKey) || null;
        const bookerEmailNorm = bookerInfo?.email ? bookerInfo.email.toLowerCase().trim() : null;

        let bookerInAttendees = false;
        if (bookerEmailNorm) {
          const bookerIdx = members.findIndex(b => (b.attendee_email || '').toLowerCase().trim() === bookerEmailNorm);
          if (bookerIdx >= 0) {
            bookerInAttendees = true;
            if (bookerIdx > 0) {
              const [bookerMember] = members.splice(bookerIdx, 1);
              members.unshift(bookerMember);
            }
          }
        }

        const first = members[0];
        const isGroup = members.length > 1;
        const groupPricePaid = normalizeGroupPricePaid(members);
        const canonicalPayment = normalizeGroupPayment(members);
        const groupTicketPrices = normalizeGroupTicketPrices(members);
        if (canonicalPayment.ticketTotal == null) hasUnavailableTicketTotal = true;
        if (canonicalPayment.discount == null) hasUnavailableDiscount = true;
        if (canonicalPayment.totalAfterDiscount == null) hasUnavailableAfterDiscount = true;
        if (groupPricePaid.some(row => row.price_paid == null || row.price_paid_status === 'unavailable')) {
          hasUnavailablePricePaid = true;
        }

        // Preserve raw totalCost for existing settlement cards. Revenue uses
        // canonical booking value after credit attachment below, because
        // complex ticket_price is already code-discounted.
        const hasUnknownCost = members.some(b => b.total_cost == null || b.total_cost === ''
          || !Number.isFinite(Number(b.total_cost))
          || (b.payment_method === 'admin_import' && Number(b.total_cost) === 0));
        const groupTotalCost = hasUnknownCost ? null
          : members.reduce((sum, b) => sum + (Number(b.total_cost) || 0), 0);

        const groupVoucher = members.reduce((sum, b) => sum + (Number(b.voucher_amount) || 0), 0);
        const groupTrainingFund = members.reduce((sum, b) => sum + (Number(b.training_fund_amount) || 0), 0);
        const groupAccountAmount = members.reduce((sum, b) => sum + (Number(b.account_amount) || 0), 0);
        // Legacy card totals intentionally remain based on the old raw source
        // semantics; changing those is outside this footer correction.
        const hasUnknownGross = members.some(b => b.ticket_price == null || b.ticket_price === ''
          || !Number.isFinite(Number(b.ticket_price))
          || (b.payment_method === 'admin_import' && Number(b.ticket_price) === 0));
        const legacyTicketTotal = members.reduce((sum, b) => sum + (Number(b.ticket_price) || 0), 0);
        const legacyOfferDiscount = hasUnknownGross || hasUnknownCost
          ? 0 : Math.max(0, legacyTicketTotal - groupTotalCost);
        const legacyCodeDiscount = members.reduce((sum, b) => sum + (Number(b.discount_code_amount) || 0), 0);
        const legacyDiscount = legacyOfferDiscount + legacyCodeDiscount;
        const groupDiscountCode = (members.find(b => b.discount_code_label)?.discount_code_label) || null;

        totalVoucher += groupVoucher;
        totalTrainingFund += groupTrainingFund;
        totalDiscount += legacyDiscount;
        totalAccountPayments += groupAccountAmount;

        if (first.payment_method === 'card' || first.stripe_payment_intent_id) {
          if (groupTotalCost !== null) totalStripePayments += groupTotalCost - legacyCodeDiscount;
        }

        const method = first.payment_method || 'unknown';
        countByMethod[method] = (countByMethod[method] || 0) + 1;

        for (const b of members) {
          const status = b.status || 'unknown';
          countByStatus[status] = (countByStatus[status] || 0) + 1;
        }

        const eventInfo = eventMap[first.event_id] || {};
        const invoiceRecord = reportInvoiceRecord(members);

        bookingGroups.push({
          bookingSource: first._report_booking_source === 'complex' ? 'complex_event_booking' : 'booking',
          bookingContractVersion: first.purchaser_context?.booking_contract_version || 1,
          isPublicInvoicePo: members.some(isPublicInvoicePo),
          isNonMemberBooking: members.some(b => b.purchaser_context?.booking_contract_version === 2 && b.purchaser_context?.classification === 'public_non_member'),
          invoiceCustomer: first.purchaser_context?.invoice_customer || null,
          publicInvoicePurchaser: publicInvoicePurchaser(members.find(b => isPublicInvoicePo(b)
            || b.purchaser_context?.booking_contract_version === 2 && b.purchaser_context?.classification === 'public_non_member')?.purchaser_context),
          groupRef: groupRef.startsWith('single_') ? null : groupRef,
          isGroup,
          attendeeCount: members.length,
          eventTitle: eventInfo.title || '',
          internalReference: eventInfo.internal_reference || '',
          eventId: first.event_id,
          isComplexEvent: eventInfo.is_complex || false,
          eventStartDate: eventInfo.start_date || null,
          eventEndDate: eventInfo.end_date || null,
          groupPayment: {
            ticketTotal: canonicalPayment.ticketTotal,
            totalCost: groupTotalCost,
            totalAfterDiscount: canonicalPayment.totalAfterDiscount,
            discount: canonicalPayment.discount,
            offerDiscount: canonicalPayment.offerDiscount,
            codeDiscount: canonicalPayment.codeDiscount,
            totalsStatus: canonicalPayment.totalsStatus,
            proposalAttributedTotal: canonicalPayment.proposalAllocationPending ? null : canonicalPayment.proposalAttributedTotal || 0,
            proposalAttributedNet: canonicalPayment.proposalAllocationPending ? null : canonicalPayment.proposalAttributedNet || 0,
            proposalAttributedTax: canonicalPayment.proposalAllocationPending ? null : canonicalPayment.proposalAttributedTax || 0,
            proposalAllocationPending: canonicalPayment.proposalAllocationPending === true,
            discountCode: groupDiscountCode,
            voucherAmount: groupVoucher,
            trainingFundAmount: groupTrainingFund,
            accountAmount: groupAccountAmount,
            paymentMethod: first.payment_method,
            invoiceCustomer: first.purchaser_context?.invoice_customer || null,
            purchaseOrderNumber: first.purchase_order_number,
            poToFollow: first.po_to_follow,
            stripePaymentIntentId: first.stripe_payment_intent_id,
            xeroInvoiceNumber: invoiceRecord.xero_invoice_number || null,
            xeroInvoiceId: invoiceRecord.xero_invoice_id || null,
            xeroInvoiceError: invoiceRecord.xero_invoice_error || null,
            accountingProvider: invoiceRecord.accounting_provider || null,
            accountingInvoiceId: invoiceRecord.accounting_invoice_id || null,
            accountingInvoiceNumber: invoiceRecord.accounting_invoice_number || null,
            invoiceRecoveryStatus: invoiceRecord.invoice_recovery_status || null,
            invoiceRecoveryNextAttemptAt: invoiceRecord.invoice_recovery_next_attempt_at || null,
            status: invoiceRecord.status,
            bookingReference: first.booking_reference,
          },
          hasZoom: eventInfo.has_zoom || false,
          hasTeams: eventInfo.has_teams || false,
          hasAttendance: eventInfo.has_attendance || false,
          booker: bookerInfo ? {
            email: bookerInfo.email,
            first_name: bookerInfo.first_name,
            last_name: bookerInfo.last_name,
            in_attendees: bookerInAttendees,
          } : null,
          attendees: members.map((b, memberIndex) => {
            const tcInfo = b.ticket_class_id ? ticketClassMap[b.ticket_class_id] : null;

            const attendanceDetails = attendanceByBookingId[b.id] || [];
            let attended = null;
            let zoom_join_time = null;
            let zoom_leave_time = null;
            let zoom_duration_minutes = null;
            let attendance_by_session = null;
            const attendanceStatuses = [...new Set(attendanceDetails.map(detail => detail.status))];
            const attendance_status = attendanceStatuses.length === 1
              ? attendanceStatuses[0]
              : (attendanceStatuses.length > 1 ? 'mixed' : null);
            const hasTimedAttendance = attendanceDetails.some(detail => detail.duration_seconds != null);
            const attendance_duration_seconds = hasTimedAttendance
              ? attendanceDetails.reduce((sum, detail) => sum + (Number(detail.duration_seconds) || 0), 0)
              : null;
            const thresholdSnapshots = [...new Set(
              attendanceDetails.map(detail => detail.threshold_minutes).filter(v => v != null),
            )];
            const attendance_threshold_minutes = thresholdSnapshots.length === 1 ? thresholdSnapshots[0] : null;

            // Keep the former fields for existing report consumers, but derive
            // them exclusively from durable provider-neutral outcomes.
            attended = attendance_status === 'attended'
              ? true
              : (attendance_status === 'below_threshold' || attendance_status === 'absent' ? false : null);
            zoom_duration_minutes = hasTimedAttendance
              ? Number((attendance_duration_seconds / 60).toFixed(2))
              : null;
            const timedDetails = attendanceDetails.filter(detail => detail.joined_at);
            if (timedDetails.length) {
              const sorted = [...timedDetails].sort((x, y) => new Date(x.joined_at) - new Date(y.joined_at));
              zoom_join_time = sorted[0].joined_at;
              zoom_leave_time = sorted[sorted.length - 1].left_at;
            }
            const sessionDetails = attendanceDetails.filter(detail => detail.target_type !== 'event');
            if (sessionDetails.length) {
              attendance_by_session = sessionDetails.map(detail => ({
                session_id: detail.target_id,
                target_type: detail.target_type,
                title: detail.target_title,
                status: detail.status,
                attended: detail.status === 'attended',
                join_time: detail.joined_at,
                leave_time: detail.left_at,
                duration_minutes: detail.duration_minutes,
                threshold_minutes: detail.threshold_minutes,
                provider: detail.provider,
              }));
            }

            const isBooker = bookerInAttendees && bookerEmailNorm
              ? (b.attendee_email || '').toLowerCase().trim() === bookerEmailNorm
              : false;

            // Per-attendee job title: stored value wins; legacy fallback to the
            // booker's member-profile title only when the attendee IS the booker
            // (matching email or full name) — never attribute it to someone else.
            let attendeeJobTitle = (b.attendee_job_title || '').trim() || null;
            if (!attendeeJobTitle && b.member_id) {
              const m = memberInfoById.get(b.member_id);
              if (m) {
                const normStr = (v) => (v || '').toLowerCase().trim();
                const emailMatches = normStr(b.attendee_email) && normStr(b.attendee_email) === normStr(m.email);
                const attendeeName = `${normStr(b.attendee_first_name)} ${normStr(b.attendee_last_name)}`.trim();
                const memberName = `${normStr(m.first_name)} ${normStr(m.last_name)}`.trim();
                const nameMatches = attendeeName && attendeeName === memberName;
                if (emailMatches || nameMatches) {
                  attendeeJobTitle = m.job_title || null;
                }
              }
            }

            return {
              id: b.id,
              payment_method: b.payment_method,
              purchase_order_number: b.purchase_order_number || null,
              booking_reference: b.booking_reference,
              attendee_phone: b.attendee_phone || null,
              attendee_organization: b.guest_organisation_name || b.attendee_organization || null,
              attendee_first_name: b.attendee_first_name,
              attendee_last_name: b.attendee_last_name,
              attendee_email: b.attendee_email,
              ticket_class_name: b.ticket_class_name,
              ticket_class_id: b.ticket_class_id || null,
              // Public display is gross/list price. Preserve the persisted
              // source snapshot for consumers that need to audit complex net
              // ticket_price semantics.
              ticket_price: groupTicketPrices[memberIndex],
               ticket_price_status: groupTicketPrices[memberIndex] === null
                 ? (b.payment_method === 'admin_import' ? 'unavailable_import_financials' : 'unavailable_gross_snapshot')
                : 'available',
              raw_ticket_price: b.ticket_price,
              total_cost: b.total_cost,
              price_paid: groupPricePaid[memberIndex].price_paid,
              price_paid_status: groupPricePaid[memberIndex].price_paid_status,
              organization_id: b.organization_id,
              is_guest_booking: b.is_guest_booking,
              member_id: b.member_id,
              status: b.status,
              created_at: b.created_at,
              track_access: tcInfo ? ticketTrackAccessLabel(tcInfo, reportTrackNames) : null,
              day_access: tcInfo ? ticketDaysLabel(tcInfo) : null,
              valid_days: tcInfo && tcInfo.all_days === false ? normalizeValidDays(tcInfo.valid_days) : null,
              attended,
              attendance_status,
              attendance_duration_seconds,
              attendance_duration_minutes: hasTimedAttendance
                ? Number((attendance_duration_seconds / 60).toFixed(2))
                : null,
              attendance_threshold_minutes,
              attendance_details: attendanceDetails,
              zoom_join_time,
              zoom_leave_time,
              zoom_duration_minutes,
              attendance_by_session,
              third_party_consent: b.third_party_consent ?? null,
              designation: b.designation || null,
              attendee_job_title: attendeeJobTitle,
              buddy: !!b.buddy,
              badge: b.badge !== false,
              dietary_selections: b.dietary_selections || null,
              allergy_selections: b.allergy_selections || null,
              accessibility_selections: b.accessibility_selections || null,
              event_id: b.event_id,
              is_booker: isBooker,
              flags: flagMap.get(`${b.event_id}::${(b.attendee_email || '').trim().toLowerCase()}`) || [],
            };
          }),
        });
      }

      await attachReportCredits({ db: supabase, tenantId, bookings: allBookings, groups: bookingGroups });
      const contactLinks = await registrationMemberLinks(supabase, tenantId,
        bookingGroups.flatMap(group => group.attendees.filter(a => !a.member_id).map(a => ({
          id: a.id, isComplex: group.bookingSource === 'complex_event_booking',
        }))));
      // Presentation only, after financial calculations. Historical bookings
      // retain their original guest/payer identity.
      for (const group of bookingGroups) {
        for (const attendee of group.attendees) {
          if (!attendee.member_id) attendee.member_id = contactLinks.get(
            `${group.bookingSource === 'complex_event_booking' ? 'complex' : 'simple'}:${attendee.id}`
          ) || null;
        }
      }

      await addUnifiedBookingReportStatus(supabase, tenantId, bookingGroups);
      await addFunnelInvoiceReportStatus(supabase, tenantId, bookingGroups);
      summary = {
        ...summarizeRegistrationRevenue(bookingGroups),
        totalVoucher,
        totalTrainingFund,
        totalDiscount,
        totalAccountPayments,
        totalStripePayments,
        hasUnavailableTicketTotal,
        hasUnavailableDiscount,
        hasUnavailableAfterDiscount,
        hasUnavailablePricePaid,
        countByMethod,
        countByStatus,
        totalBookings: allBookings.length,
        totalGroups: groupMap.size,
        commercialAllocated: commercialAllocations.reduce((sum, row) => sum + (Number(row.allocated) || 0), 0),
        commercialNamed: commercialAllocations.reduce((sum, row) => sum + (Number(row.named) || 0), 0),
        commercialReserved: commercialAllocations.reduce((sum, row) => sum + (Number(row.reserved) || 0), 0),
        commercialReleased: commercialAllocations.reduce((sum, row) => sum + (Number(row.released) || 0), 0),
        commercialCancelled: commercialAllocations.reduce((sum, row) => sum + (Number(row.cancelled) || 0), 0),
        commercialRemaining: commercialAllocations.reduce((sum, row) => sum + (Number(row.remaining) || 0), 0),
      };
    }

    const formSubmissions = [];
    if (publicPoOnly && bookingGroups.length) {
      const scopedEvents = [...new Set(bookingGroups.map(g => g.eventId))];
      const formResult = await readAllReportRows(supabase.from('form')
        .select('id,title:name,fields,pages,related_event_id,form_type')
        .eq('tenant_id', tenantId).eq('is_event_related', true)
        .in('related_event_id', scopedEvents).order('id'));
      if (formResult.error) throw new Error('Unable to load linked forms');
      for (const form of formResult.data) {
        // Never turn anonymous surveys into named attendee answers.
        if (form.form_type === 'survey') continue;
        const emails = new Set(bookingGroups.filter(g => g.eventId === form.related_event_id)
          .flatMap(g => [g.publicInvoicePurchaser?.email, ...g.attendees.map(a => a.attendee_email)])
          .filter(Boolean).map(email => email.trim().toLowerCase()));
        const submissions = await readAllReportRows(supabase.from('form_submission')
          .select('id,form_id,submitted_by_email,submission_data,created_at:created_date,is_anonymous')
          .eq('tenant_id', tenantId).eq('form_id', form.id).order('id'));
        if (submissions.error) throw new Error('Unable to load linked form answers');
        formSubmissions.push(...submissions.data
          .filter(s => s.is_anonymous !== true && emails.has(s.submitted_by_email?.trim().toLowerCase()))
          .map(s => ({ ...s, form })));
      }
    }
    return res.status(200).json({
      ...(publicPoOnly ? { formSubmissions } : {}),
      tenantId,
      events: allEvents,
      bookingGroups,
      ...(!publicPoOnly ? { waitingEntries } : {}),
      organizations,
      commercialAllocations,
      commercialReservations: publicPoOnly ? [] : await salesEventReservations(supabase, tenantId, commercialAllocations),
      summary,
      hasZoomForSelectedEvents,
      hasAttendanceForSelectedEvents,
      lastUpdated: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[Event Registration Report] Query failed', {
      stage: error?.stage || 'report',
      providerCode: error?.providerCode || 'UNKNOWN',
      httpStatus: error?.httpStatus || null,
    });
    return res.status(500).json({ error: 'Failed to fetch report data' });
  }
}
