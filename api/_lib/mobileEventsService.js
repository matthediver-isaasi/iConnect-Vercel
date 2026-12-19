import {
  PUBLIC_SIMPLE_EVENT_STATUSES,
  isImmediateEvent,
  suppressImmediateSchedule,
} from '../../shared/eventTiming.js';
import { isTicketClosed } from '../../shared/ticketRelease.js';
import { filterViewerTickets } from '../../shared/ticketAudienceProjection.js';
import { ticketConfirmation } from '../../shared/ticketConfirmation.js';
import { publicTicketMemberPolicy } from '../../shared/publicTicketMemberPolicy.js';
import { normalizeValidDays } from '../../shared/complexTicketSessionScope.js';
import { normalizeEventDisplayMode } from '../../shared/eventDisplayMode.js';
import { isValidUuid } from '../../shared/uuid.js';
import { projectSimpleEventCapacity } from './simpleEventCapacity.js';
import { getEventCommercialCapacity, mergeTicketCommercialCapacity } from './eventCommercialCapacity.js';
import { projectPublicShoppingAvailability } from './eventFunnelAvailability.js';
import { scopeEventFunnelDiscovery } from './eventFunnelDiscovery.js';
import { findFunnelEntry, listRoutedTickets } from './eventFunnelPublic.js';
import { loadEventPaymentPolicy } from './eventPaymentPolicy.js';
import { assertCreditRoleAllowed } from './complexEventCreditQuote.js';
import { getStripeCredentials } from './stripeCredentials.js';
import {
  MOBILE_EVENTS_ERROR_CODES,
  mobileEventsError,
  mobileEventsUnavailable,
} from './mobileEventsAccess.js';

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;

function viewerScope(viewer) {
  return {
    tenantId: viewer.tenantId,
    userId: viewer.userId,
    ...(viewer.memberId ? { memberId: viewer.memberId } : {}),
  };
}

function parsePositiveInt(raw, fallback, max) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const parsed = Number.parseInt(String(raw), 10);
  if (!Number.isFinite(parsed) || parsed < 1) return null;
  return max ? Math.min(parsed, max) : parsed;
}

function parsePricingConfig(raw) {
  if (!raw) return {};
  if (typeof raw === 'string') {
    try { return JSON.parse(raw) || {}; } catch { return {}; }
  }
  return typeof raw === 'object' ? raw : {};
}

function privateTicketViewerFor(viewer) {
  if (!viewer.memberId) return null;
  return {
    memberId: viewer.memberId,
    tenantId: viewer.tenantId,
    roleId: viewer.roleId,
    organizationTypes: viewer.organizationTypes || [],
  };
}

function computeRegistrationMode(event, { funnelRouted = false, nowMs = Date.now() } = {}) {
  if (event.replace_booking_elements) return 'replacement';
  if (event.cta_override_url && event.cta_override_mode === 'replace') return 'external_cta';
  if (event.event_state === 'closed') return 'closed';
  if (event.registration_closes_at) {
    const closeMs = Date.parse(event.registration_closes_at);
    if (Number.isFinite(closeMs) && closeMs < nowMs) return 'closed';
  }
  if (event.waiting_list_enabled) return 'waiting_list';
  if (funnelRouted) return 'funnel';
  return 'direct';
}

function cheapestTicketPrice(tickets) {
  if (!Array.isArray(tickets) || tickets.length === 0) {
    return { cheapestPrice: 0, isFree: true, currency: 'GBP' };
  }
  let min = Infinity;
  let currency = 'GBP';
  let anyFree = false;
  for (const t of tickets) {
    if (t.is_free || Number(t.price) === 0) {
      anyFree = true;
      min = 0;
      if (t.currency) currency = t.currency;
      continue;
    }
    const p = Number(t.price);
    if (Number.isFinite(p) && p < min) {
      min = p;
      if (t.currency) currency = t.currency;
    }
  }
  if (!Number.isFinite(min)) return { cheapestPrice: null, isFree: anyFree, currency };
  return { cheapestPrice: min, isFree: min === 0, currency };
}

function isEventVisibleInCatalogue(event, viewer, memberGroupSet) {
  if (!event) return false;
  if (event.is_private && !viewer.isPrivileged) return false;
  if (event.member_group_id) {
    if (event.group_event_public === true) return true;
    if (viewer.isPrivileged) return true;
    return memberGroupSet.has(event.member_group_id);
  }
  return true;
}

export async function getMobileEventsCapabilities(db, _env, viewer) {
  const [paymentPolicy, stripeCreds, funnelReadyRes] = await Promise.all([
    loadEventPaymentPolicy(db, viewer.tenantId).catch(() => null),
    getStripeCredentials(viewer.tenantId, { feature: 'events' }).catch(() => null),
    Promise.resolve(db.rpc('event_funnel_readiness')).catch(() => ({ data: null, error: null })),
  ]);

  const publishableKey = stripeCreds?.publishableKey || stripeCreds?.publishable_key || null;
  const eventFunnelsReady = Boolean(
    !funnelReadyRes?.error
    && funnelReadyRes?.data?.version === 1
    && funnelReadyRes?.data?.purchasing === true,
  );

  return {
    scope: viewerScope(viewer),
    eventsRegistrationV1: true,
    supportedEventKinds: ['simple', 'training', 'complex'],
    eventFunnelsV1: eventFunnelsReady,
    stripe: {
      configured: Boolean(publishableKey),
      publishableKey,
      mode: stripeCreds?.mode || null,
    },
    paymentPolicy: {
      cardEnabled: Boolean(publishableKey),
      invoicePoEnabled: true,
      vouchersEnabled: paymentPolicy ? paymentPolicy.allowVoucherPayment !== false : true,
      trainingFundsEnabled: paymentPolicy ? paymentPolicy.allowTrainingFundPayment !== false : true,
    },
  };
}

export async function listMobileEvents(db, viewer, query = {}, { now = new Date() } = {}) {
  const page = parsePositiveInt(query.page, 1, 1000);
  const pageSize = parsePositiveInt(query.pageSize ?? query.limit, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
  if (!page || !pageSize) {
    throw mobileEventsError(400, 'page and pageSize must be positive integers', MOBILE_EVENTS_ERROR_CODES.INVALID_REQUEST);
  }

  const timeframe = ['upcoming', 'past', 'all'].includes(String(query.timeframe || 'upcoming').toLowerCase())
    ? String(query.timeframe || 'upcoming').toLowerCase()
    : 'upcoming';
  const kindFilter = ['all', 'simple', 'training', 'complex'].includes(String(query.eventKind || 'all').toLowerCase())
    ? String(query.eventKind || 'all').toLowerCase()
    : 'all';
  const searchLower = typeof (query.q ?? query.search) === 'string' ? (query.q ?? query.search).trim().toLowerCase() : '';
  const eventTypeFilter = typeof query.eventType === 'string' && query.eventType.trim() ? query.eventType.trim().toLowerCase() : '';

  const memberGroupSet = new Set(viewer.memberGroupIds || []);
  const nowMs = now.getTime();
  const privateViewer = privateTicketViewerFor(viewer);

  let simpleQuery = db
    .from('event')
    .select(
      'id, title, slug, summary, start_date, end_date, location, image_url, image_focal_point, pricing_config, ' +
      'status, available_seats, capacity_mode, total_capacity, is_unlimited_registration, show_seat_count, ' +
      'event_type, is_online, timezone, event_state, registration_closes_at, is_featured, is_training, is_complex, ' +
      'cta_override_url, cta_override_mode, cta_button_label, waiting_list_enabled, replace_booking_elements, ' +
      'booking_replacement_title, booking_replacement_message, booking_replacement_cta_label, ' +
      'member_group_id, group_event_public, is_private',
    )
    .eq('tenant_id', viewer.tenantId)
    .in('status', PUBLIC_SIMPLE_EVENT_STATUSES)
    .order('start_date', { ascending: true });

  let complexQuery = db
    .from('complex_event')
    .select(
      'id, title, slug, summary, start_date, end_date, location, image_url, image_focal_point, ' +
      'status, timezone, available_seats, is_unlimited_registration, show_seat_count, event_state, ' +
      'registration_closes_at, event_type, is_featured, cta_override_url, cta_override_mode, cta_button_label, ' +
      'waiting_list_enabled, replace_booking_elements, booking_replacement_title, booking_replacement_message, ' +
      'booking_replacement_cta_label, member_group_id, group_event_public, is_private',
    )
    .eq('tenant_id', viewer.tenantId)
    .in('status', ['published', 'tbc'])
    .or('event_state.is.null,event_state.eq.active,event_state.eq.closed')
    .order('start_date', { ascending: true });

  try {
    ({ query: simpleQuery } = await scopeEventFunnelDiscovery({ db, query: simpleQuery }));
    ({ query: complexQuery } = await scopeEventFunnelDiscovery({ db, query: complexQuery }));
  } catch {
    // Funnel discovery scoping optional if funnel tables are not installed
  }

  const [simpleRes, complexRes, mySimpleBookingsRes, myComplexBookingsRes] = await Promise.all([
    kindFilter === 'complex' ? Promise.resolve({ data: [], error: null }) : simpleQuery,
    ['simple', 'training'].includes(kindFilter) ? Promise.resolve({ data: [], error: null }) : complexQuery,
    viewer.email
      ? db.from('booking').select('event_id').eq('tenant_id', viewer.tenantId).ilike('attendee_email', viewer.email).eq('status', 'confirmed')
      : Promise.resolve({ data: [], error: null }),
    viewer.email
      ? db.from('complex_event_booking').select('event_id').eq('tenant_id', viewer.tenantId).ilike('attendee_email', viewer.email).eq('status', 'confirmed')
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (simpleRes.error) throw mobileEventsUnavailable(simpleRes.error);
  if (complexRes.error) throw mobileEventsUnavailable(complexRes.error);

  const simpleBookingsCount = new Map();
  for (const row of mySimpleBookingsRes.data || []) {
    simpleBookingsCount.set(row.event_id, (simpleBookingsCount.get(row.event_id) || 0) + 1);
  }
  const complexBookingsCount = new Map();
  for (const row of myComplexBookingsRes.data || []) {
    complexBookingsCount.set(row.event_id, (complexBookingsCount.get(row.event_id) || 0) + 1);
  }

  const rawSimple = (simpleRes.data || [])
    .filter((e) => !e.is_complex)
    .filter((e) => isEventVisibleInCatalogue(e, viewer, memberGroupSet));
  const rawComplex = (complexRes.data || [])
    .filter((e) => isEventVisibleInCatalogue(e, viewer, memberGroupSet));

  // Batch load group names, complex ticket classes + counts, and training agenda summaries.
  const groupIds = [...new Set([...rawSimple, ...rawComplex].map((e) => e.member_group_id).filter(Boolean))];
  const complexIds = rawComplex.map((e) => e.id);
  const trainingIds = rawSimple.filter((e) => e.is_training && !isImmediateEvent(e)).map((e) => e.id);

  const [groupsRes, complexTicketsRes, complexSessionsRes, complexTracksRes, trainingAgendaRes] = await Promise.all([
    groupIds.length > 0
      ? db.from('member_group').select('id, name').eq('tenant_id', viewer.tenantId).in('id', groupIds)
      : Promise.resolve({ data: [], error: null }),
    complexIds.length > 0
      ? db.from('complex_event_ticket_class').select('id, complex_event_id, price, is_free, visibility_mode, audience_mode, organization_type_enabled, role_ids, member_group_ids, close_at, close_timezone').eq('tenant_id', viewer.tenantId).in('complex_event_id', complexIds)
      : Promise.resolve({ data: [], error: null }),
    complexIds.length > 0
      ? db.from('complex_event_session').select('complex_event_id, start_time').eq('tenant_id', viewer.tenantId).in('complex_event_id', complexIds)
      : Promise.resolve({ data: [], error: null }),
    complexIds.length > 0
      ? db.from('complex_event_track').select('complex_event_id').eq('tenant_id', viewer.tenantId).in('complex_event_id', complexIds)
      : Promise.resolve({ data: [], error: null }),
    trainingIds.length > 0
      ? db.from('event_agenda_item').select('event_id, start_date, end_date, start_time, item_type, sort_order').eq('tenant_id', viewer.tenantId).in('event_id', trainingIds).order('start_date', { ascending: true }).order('sort_order', { ascending: true })
      : Promise.resolve({ data: [], error: null }),
  ]);

  const groupNameById = new Map((groupsRes.data || []).map((g) => [g.id, g.name || '']));
  const complexTicketsByEvent = new Map();
  for (const t of complexTicketsRes.data || []) {
    let arr = complexTicketsByEvent.get(t.complex_event_id);
    if (!arr) { arr = []; complexTicketsByEvent.set(t.complex_event_id, arr); }
    arr.push(t);
  }
  const sessionCountByEvent = new Map();
  for (const s of complexSessionsRes.data || []) {
    sessionCountByEvent.set(s.complex_event_id, (sessionCountByEvent.get(s.complex_event_id) || 0) + 1);
  }
  const trackCountByEvent = new Map();
  for (const tr of complexTracksRes.data || []) {
    trackCountByEvent.set(tr.complex_event_id, (trackCountByEvent.get(tr.complex_event_id) || 0) + 1);
  }
  const agendaByEvent = new Map();
  for (const item of trainingAgendaRes.data || []) {
    let arr = agendaByEvent.get(item.event_id);
    if (!arr) { arr = []; agendaByEvent.set(item.event_id, arr); }
    arr.push({
      startDate: item.start_date || null,
      endDate: item.end_date || null,
      startTime: item.start_time || null,
      itemType: item.item_type || null,
    });
  }

  const unified = [];

  for (const e of rawSimple) {
    const kind = e.is_training ? 'training' : 'simple';
    if (kindFilter !== 'all' && kindFilter !== kind) continue;
    const pricing = parsePricingConfig(e.pricing_config);
    const visibleTickets = filterViewerTickets(pricing.ticket_classes || [], privateViewer, viewer.tenantId);
    const { cheapestPrice, isFree, currency } = cheapestTicketPrice(visibleTickets);
    const myBookingCount = simpleBookingsCount.get(e.id) || 0;
    const clean = suppressImmediateSchedule(e);

    unified.push({
      id: e.id,
      eventKind: kind,
      slug: e.slug || null,
      title: e.title || 'Event',
      summary: e.summary || '',
      startDate: clean.start_date || null,
      endDate: clean.end_date || null,
      timezone: e.timezone || 'Europe/London',
      location: e.location || null,
      isOnline: Boolean(e.is_online),
      imageUrl: e.image_url || null,
      eventType: e.event_type || null,
      isFeatured: Boolean(e.is_featured),
      status: e.status,
      eventState: e.event_state || 'active',
      registrationClosesAt: e.registration_closes_at || null,
      registrationMode: computeRegistrationMode(e, { nowMs }),
      waitingListEnabled: Boolean(e.waiting_list_enabled),
      cheapestPrice,
      isFree,
      currency,
      isUnlimitedRegistration: Boolean(e.is_unlimited_registration),
      availableSeats: e.is_unlimited_registration ? null : (e.available_seats ?? null),
      showSeatCount: Boolean(e.show_seat_count),
      alreadyRegistered: myBookingCount > 0,
      myBookingCount,
      memberGroupId: e.member_group_id || null,
      memberGroupName: e.member_group_id ? (groupNameById.get(e.member_group_id) || null) : null,
      ...(kind === 'training' ? { trainingAgendaSummary: agendaByEvent.get(e.id) || [] } : {}),
      ...(e.cta_override_url ? { ctaOverrideUrl: e.cta_override_url, ctaButtonLabel: e.cta_button_label || null } : {}),
    });
  }

  for (const e of rawComplex) {
    const rawTcs = complexTicketsByEvent.get(e.id) || [];
    const visibleTickets = filterViewerTickets(rawTcs, privateViewer, viewer.tenantId);
    const { cheapestPrice, isFree, currency } = cheapestTicketPrice(visibleTickets);
    const myBookingCount = complexBookingsCount.get(e.id) || 0;

    unified.push({
      id: e.id,
      eventKind: 'complex',
      slug: e.slug || null,
      title: e.title || 'Event',
      summary: e.summary || '',
      startDate: e.start_date || null,
      endDate: e.end_date || null,
      timezone: e.timezone || 'Europe/London',
      location: e.location || null,
      isOnline: false,
      imageUrl: e.image_url || null,
      eventType: e.event_type || null,
      isFeatured: Boolean(e.is_featured),
      status: e.status,
      eventState: e.event_state || 'active',
      registrationClosesAt: e.registration_closes_at || null,
      registrationMode: computeRegistrationMode(e, { nowMs }),
      waitingListEnabled: Boolean(e.waiting_list_enabled),
      cheapestPrice,
      isFree,
      currency,
      isUnlimitedRegistration: Boolean(e.is_unlimited_registration),
      availableSeats: e.is_unlimited_registration ? null : (e.available_seats ?? null),
      showSeatCount: Boolean(e.show_seat_count),
      alreadyRegistered: myBookingCount > 0,
      myBookingCount,
      memberGroupId: e.member_group_id || null,
      memberGroupName: e.member_group_id ? (groupNameById.get(e.member_group_id) || null) : null,
      trackCount: trackCountByEvent.get(e.id) || 0,
      sessionCount: sessionCountByEvent.get(e.id) || 0,
      ...(e.cta_override_url ? { ctaOverrideUrl: e.cta_override_url, ctaButtonLabel: e.cta_button_label || null } : {}),
    });
  }

  // Filter by timeframe, search, and eventType
  const filtered = unified.filter((item) => {
    const endOrStart = item.endDate || item.startDate;
    const itemMs = endOrStart ? Date.parse(endOrStart) : null;
    if (timeframe === 'upcoming' && itemMs !== null && Number.isFinite(itemMs) && itemMs < nowMs) {
      return false;
    }
    if (timeframe === 'past' && (itemMs === null || !Number.isFinite(itemMs) || itemMs >= nowMs)) {
      return false;
    }
    if (eventTypeFilter) {
      const et = String(item.eventType || '').toLowerCase();
      if (!et.includes(eventTypeFilter)) return false;
    }
    if (searchLower) {
      const hay = `${item.title} ${item.summary} ${item.location || ''} ${item.memberGroupName || ''}`.toLowerCase();
      if (!hay.includes(searchLower)) return false;
    }
    return true;
  });

  // Sort: upcoming ascending by startDate (TBC/null last), past descending
  filtered.sort((a, b) => {
    const aMs = a.startDate ? Date.parse(a.startDate) : Infinity;
    const bMs = b.startDate ? Date.parse(b.startDate) : Infinity;
    if (timeframe === 'past') return (bMs === Infinity ? -Infinity : bMs) - (aMs === Infinity ? -Infinity : aMs);
    return aMs - bMs;
  });

  const total = filtered.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
  const start = (page - 1) * pageSize;
  const items = filtered.slice(start, start + pageSize);

  return {
    scope: viewerScope(viewer),
    items,
    pagination: {
      page,
      pageSize,
      total,
      totalPages,
      hasMore: start + items.length < total,
    },
    appliedFilters: {
      timeframe,
      eventKind: kindFilter,
      eventType: eventTypeFilter || null,
      q: searchLower || '',
    },
  };
}

async function loadMemberRegistrationContext(db, viewer, eventKind, eventId) {
  const prefill = viewer.memberRecord ? {
    firstName: viewer.memberRecord.first_name || '',
    lastName: viewer.memberRecord.last_name || '',
    email: viewer.email || viewer.memberRecord.email || '',
    jobTitle: viewer.memberRecord.job_title || '',
    mobile: viewer.memberRecord.mobile || '',
    organizationId: viewer.memberRecord.organization_id || null,
    organizationName: viewer.memberRecord.supplied_organization_name || null,
  } : {
    firstName: '',
    lastName: '',
    email: viewer.email || '',
    jobTitle: '',
    mobile: '',
    organizationId: null,
    organizationName: null,
  };

  const bookingTable = eventKind === 'complex' ? 'complex_event_booking' : 'booking';

  const [orgRes, vouchersRes, existingBookingsRes, waitingListRes, consentRes, paymentPolicy] = await Promise.all([
    prefill.organizationId
      ? db
        .from('organization')
        .select('id, name, directory_name, training_fund_balance, training_fund_allowed_role_ids')
        .eq('id', prefill.organizationId)
        .eq('tenant_id', viewer.tenantId)
        .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    viewer.memberId
      ? db
        .from('voucher')
        .select('id, code, description, value, currency, status, expires_at, funding_source')
        .eq('tenant_id', viewer.tenantId)
        .eq('member_id', viewer.memberId)
        .eq('status', 'active')
      : Promise.resolve({ data: [], error: null }),
    viewer.email
      ? db
        .from(bookingTable)
        .select('id, booking_reference, status, ticket_class_name, attendee_first_name, attendee_last_name')
        .eq('tenant_id', viewer.tenantId)
        .eq('event_id', eventId)
        .ilike('attendee_email', viewer.email)
        .in('status', ['confirmed', 'pending'])
      : Promise.resolve({ data: [], error: null }),
    viewer.memberId
      ? db
        .from('event_waiting_registration')
        .select('id, created_at')
        .eq('tenant_id', viewer.tenantId)
        .eq('event_id', eventId)
        .eq('event_kind', eventKind === 'complex' ? 'complex' : 'simple')
        .eq('booker_member_id', viewer.memberId)
        .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    db
      .from('system_settings')
      .select('setting_key, setting_value')
      .eq('tenant_id', viewer.tenantId)
      .in('setting_key', ['event_code_of_conduct_enabled', 'event_code_of_conduct_text', 'event_code_of_conduct_version']),
    loadEventPaymentPolicy(db, viewer.tenantId).catch(() => null),
  ]);

  if (orgRes.data) {
    prefill.organizationName = orgRes.data.directory_name || orgRes.data.name || prefill.organizationName;
  }

  let trainingFund = null;
  if (orgRes.data) {
    const policyAllowsTrainingFund = paymentPolicy ? paymentPolicy.allowTrainingFundPayment !== false : true;
    let roleAllowsTrainingFund = true;
    try {
      assertCreditRoleAllowed(
        orgRes.data.training_fund_allowed_role_ids,
        viewer.roleId,
        'the training fund',
      );
    } catch {
      roleAllowsTrainingFund = false;
    }
    const rawBalance = Number(orgRes.data.training_fund_balance ?? 0);
    const eligibleBalance = (policyAllowsTrainingFund && roleAllowsTrainingFund && Number.isFinite(rawBalance) && rawBalance > 0)
      ? Math.round(rawBalance * 100) / 100
      : 0;
    trainingFund = {
      available: eligibleBalance > 0,
      remainingBalance: eligibleBalance,
      currency: 'GBP',
      organizationId: orgRes.data.id,
      organizationName: orgRes.data.directory_name || orgRes.data.name || null,
    };
  }

  const vouchers = (vouchersRes.data || [])
    .filter((v) => Number(v.value ?? 0) > 0)
    .map((v) => ({
      id: v.id,
      code: v.code || null,
      name: v.description || 'Voucher',
      remainingAmount: Number(v.value ?? 0),
      currency: v.currency || 'GBP',
      voucherType: v.funding_source || 'standard',
      expiresAt: v.expires_at || null,
    }));

  const consentMap = new Map((consentRes.data || []).map((r) => [r.setting_key, r.setting_value]));
  const consentRequired = consentMap.get('event_code_of_conduct_enabled') === 'true';

  return {
    prefill,
    credits: {
      vouchers,
      voucherCount: vouchers.length,
      trainingFund,
    },
    existingBookings: (existingBookingsRes.data || []).map((b) => ({
      id: b.id,
      bookingReference: b.booking_reference || null,
      status: b.status,
      ticketName: b.ticket_class_name || null,
      attendeeName: `${b.attendee_first_name || ''} ${b.attendee_last_name || ''}`.trim() || null,
    })),
    waitingList: {
      isOnWaitingList: Boolean(waitingListRes.data?.id),
      entryId: waitingListRes.data?.id || null,
      status: waitingListRes.data?.id ? 'waiting' : null,
    },
    consent: {
      required: consentRequired,
      version: consentMap.get('event_code_of_conduct_version') || null,
      text: consentRequired ? (consentMap.get('event_code_of_conduct_text') || '') : null,
    },
  };
}

export async function getMobileEventDetail(db, viewer, query = {}, { now = new Date() } = {}) {
  const id = typeof query.id === 'string' ? query.id.trim() : '';
  const rawKind = typeof query.eventKind === 'string' ? query.eventKind.trim().toLowerCase() : '';
  if (!isValidUuid(id) || !['simple', 'training', 'complex'].includes(rawKind)) {
    throw mobileEventsError(
      400,
      'Provide a valid eventKind (simple, training, or complex) and UUID id.',
      MOBILE_EVENTS_ERROR_CODES.INVALID_REQUEST,
    );
  }

  const dbKind = rawKind === 'complex' ? 'complex' : 'simple';
  const memberGroupSet = new Set(viewer.memberGroupIds || []);
  const privateViewer = privateTicketViewerFor(viewer);
  const nowMs = now.getTime();

  // Check funnel entry routing (best-effort; degrades cleanly if funnel RPCs are disabled)
  let funnel = { routed: false, routingMode: 'none', versionId: null, routedTicketIds: [] };
  try {
    const entry = await findFunnelEntry(db, viewer.tenantId, dbKind, id, null);
    if (entry?.active === true) {
      const routedTicketIds = entry.routing === 'ticket'
        ? await listRoutedTickets(db, viewer.tenantId, dbKind, id)
        : [];
      funnel = {
        routed: true,
        routingMode: entry.routing || 'event',
        versionId: entry.versionId || null,
        routedTicketIds,
      };
    }
  } catch {
    // No funnel configured or funnel module disabled
  }

  if (dbKind === 'simple') {
    const { data: event, error } = await db
      .from('event')
      .select(
        'id, tenant_id, title, slug, description, summary, start_date, end_date, location, image_url, image_focal_point, ' +
        'pricing_config, allow_public_invoice_po, waiting_list_enabled, members_can_register_others, ' +
        'speaker_display_mode, sponsor_display_mode, status, event_type, is_online, available_seats, capacity_mode, ' +
        'total_capacity, is_unlimited_registration, show_seat_count, timezone, event_state, registration_closes_at, ' +
        'is_complex, is_training, cta_override_url, cta_override_mode, cta_button_label, replace_booking_elements, ' +
        'booking_replacement_title, booking_replacement_message, booking_replacement_cta_label, ' +
        'member_group_id, group_event_public, is_private, dietary_options, allergy_options, accessibility_options',
      )
      .eq('tenant_id', viewer.tenantId)
      .eq('id', id)
      .maybeSingle();

    if (error) throw mobileEventsUnavailable(error);
    if (!event || event.is_complex || !isEventVisibleInCatalogue(event, viewer, memberGroupSet)) {
      throw mobileEventsError(404, 'Event not found', MOBILE_EVENTS_ERROR_CODES.NOT_FOUND);
    }

    const actualKind = event.is_training ? 'training' : 'simple';
    const pricing = parsePricingConfig(event.pricing_config);
    const [projectedCap] = await projectSimpleEventCapacity(db, [event]).catch(() => [event]);
    const visibleTickets = filterViewerTickets(pricing.ticket_classes || [], privateViewer, viewer.tenantId)
      .map((t) => ({
        id: t.id,
        name: t.name || 'Standard Ticket',
        description: t.description || '',
        price: Number(t.price) || 0,
        currency: t.currency || pricing.currency || 'GBP',
        isFree: Boolean(t.is_free || Number(t.price) === 0),
        earlyBirdEnabled: Boolean(t.early_bird_enabled),
        earlyBirdPrice: t.early_bird_enabled ? (Number(t.early_bird_price) || 0) : null,
        earlyBirdDeadline: t.early_bird_deadline || null,
        isGroupTicket: Boolean(t.is_group_ticket),
        groupSize: t.is_group_ticket ? (Number(t.group_size) || 1) : 1,
        availableCount: t.available_count ?? null,
        isUnlimitedTickets: Boolean(t.is_unlimited_tickets),
        isClosed: isTicketClosed(t, now),
        routesToFunnel: funnel.routed && (funnel.routingMode === 'event' || funnel.routedTicketIds.includes(String(t.id))),
        confirmation: ticketConfirmation(t),
        memberPolicy: publicTicketMemberPolicy(t),
      }));

    const [memberCtx, groupRow, agendaRes] = await Promise.all([
      loadMemberRegistrationContext(db, viewer, 'simple', event.id),
      event.member_group_id
        ? db.from('member_group').select('id, name').eq('id', event.member_group_id).maybeSingle()
        : Promise.resolve({ data: null }),
      actualKind === 'training' && !isImmediateEvent(event)
        ? db.from('event_agenda_item').select('id, start_date, end_date, start_time, end_time, item_type, description, location, sort_order').eq('tenant_id', viewer.tenantId).eq('event_id', event.id).order('start_date', { ascending: true }).order('sort_order', { ascending: true })
        : Promise.resolve({ data: [] }),
    ]);

    const clean = suppressImmediateSchedule(event);

    return {
      scope: viewerScope(viewer),
      event: {
        id: event.id,
        eventKind: actualKind,
        slug: event.slug || null,
        title: event.title || 'Event',
        summary: event.summary || '',
        description: event.description || '',
        startDate: clean.start_date || null,
        endDate: clean.end_date || null,
        timezone: event.timezone || 'Europe/London',
        location: event.location || null,
        isOnline: Boolean(event.is_online),
        imageUrl: event.image_url || null,
        eventType: event.event_type || null,
        status: event.status,
        eventState: event.event_state || 'active',
        registrationClosesAt: event.registration_closes_at || null,
        registrationMode: computeRegistrationMode(event, { funnelRouted: funnel.routed && funnel.routingMode === 'event', nowMs }),
        waitingListEnabled: Boolean(event.waiting_list_enabled),
        membersCanRegisterOthers: event.members_can_register_others !== false,
        allowPublicInvoicePo: Boolean(event.allow_public_invoice_po),
        isUnlimitedRegistration: Boolean(event.is_unlimited_registration),
        availableSeats: projectedCap?.available_seats ?? event.available_seats ?? null,
        showSeatCount: Boolean(event.show_seat_count),
        speakerDisplayMode: normalizeEventDisplayMode(event.speaker_display_mode),
        sponsorDisplayMode: normalizeEventDisplayMode(event.sponsor_display_mode),
        memberGroupId: event.member_group_id || null,
        memberGroupName: groupRow?.data?.name || null,
        isMemberOfGroup: event.member_group_id ? memberGroupSet.has(event.member_group_id) : true,
        dietaryOptions: event.dietary_options || null,
        allergyOptions: event.allergy_options || null,
        accessibilityOptions: event.accessibility_options || null,
      },
      tickets: visibleTickets,
      funnel,
      ...(actualKind === 'training' ? { agendaItems: agendaRes.data || [] } : {}),
      ...memberCtx,
    };
  }

  // Complex Event
  const { data: event, error } = await db
    .from('complex_event')
    .select(
      'id, tenant_id, title, slug, description, summary, image_url, image_focal_point, start_date, end_date, ' +
      'location, status, timezone, available_seats, event_state, event_type, member_group_id, group_event_public, ' +
      'is_private, registration_closes_at, is_unlimited_registration, show_seat_count, show_ticket_availability, ' +
      'pricing_config, cta_override_url, cta_override_mode, cta_button_label, replace_booking_elements, ' +
      'booking_replacement_title, booking_replacement_message, booking_replacement_cta_label, ' +
      'allow_public_invoice_po, speaker_display_mode, sponsor_display_mode, waiting_list_enabled, members_can_register_others',
    )
    .eq('tenant_id', viewer.tenantId)
    .eq('id', id)
    .maybeSingle();

  if (error) throw mobileEventsUnavailable(error);
  if (!event || !isEventVisibleInCatalogue(event, viewer, memberGroupSet)) {
    throw mobileEventsError(404, 'Event not found', MOBILE_EVENTS_ERROR_CODES.NOT_FOUND);
  }

  const [ticketsRes, tracksRes, sessionsRes, memberCtx, groupRow, commercial] = await Promise.all([
    db.from('complex_event_ticket_class').select('*').eq('tenant_id', viewer.tenantId).eq('complex_event_id', event.id).order('display_order', { ascending: true }),
    db.from('complex_event_track').select('id, name, colour, description, display_order').eq('tenant_id', viewer.tenantId).eq('complex_event_id', event.id).order('display_order', { ascending: true }),
    db.from('complex_event_session').select('id, title, complex_event_track_id, start_time, end_time, location, description').eq('tenant_id', viewer.tenantId).eq('complex_event_id', event.id).order('start_time', { ascending: true }),
    loadMemberRegistrationContext(db, viewer, 'complex', event.id),
    event.member_group_id
      ? db.from('member_group').select('id, name').eq('id', event.member_group_id).maybeSingle()
      : Promise.resolve({ data: null }),
    getEventCommercialCapacity(db, viewer.tenantId, 'complex', event.id).catch(() => null),
  ]);

  const mergedTcs = (ticketsRes.data || []).map((t) => {
    const tcCommercial = commercial instanceof Map ? commercial.get(t.id) : (commercial?.[t.id] || null);
    if (!tcCommercial) return t;
    const cap = mergeTicketCommercialCapacity(t, tcCommercial);
    return {
      ...t,
      ...(cap.true_available !== null && cap.true_available !== undefined ? { available_count: cap.true_available } : {}),
    };
  });

  const visibleTickets = filterViewerTickets(mergedTcs, privateViewer, viewer.tenantId)
    .map((t) => ({
      id: t.id,
      name: t.name || 'Ticket',
      description: t.description || '',
      price: Number(t.price) || 0,
      currency: t.currency || 'GBP',
      isFree: Boolean(t.is_free || Number(t.price) === 0),
      earlyBirdEnabled: Boolean(t.early_bird_enabled),
      earlyBirdPrice: t.early_bird_enabled ? (Number(t.early_bird_price) || 0) : null,
      earlyBirdDeadline: t.early_bird_deadline || null,
      isGroupTicket: Boolean(t.is_group_ticket),
      groupSize: t.is_group_ticket ? (Number(t.group_size) || 1) : 1,
      availableCount: t.available_count ?? null,
      isUnlimitedTickets: Boolean(t.is_unlimited_tickets),
      isClosed: isTicketClosed(t, now),
      allTracks: t.all_tracks !== false,
      linkedTrackIds: Array.isArray(t.linked_track_ids) ? t.linked_track_ids : [],
      allDays: t.all_days !== false,
      validDays: normalizeValidDays(t.valid_days),
      routesToFunnel: funnel.routed && (funnel.routingMode === 'event' || funnel.routedTicketIds.includes(String(t.id))),
      confirmation: ticketConfirmation(t),
      memberPolicy: publicTicketMemberPolicy(t),
    }));

  return {
    scope: viewerScope(viewer),
    event: {
      id: event.id,
      eventKind: 'complex',
      slug: event.slug || null,
      title: event.title || 'Event',
      summary: event.summary || '',
      description: event.description || '',
      startDate: event.start_date || null,
      endDate: event.end_date || null,
      timezone: event.timezone || 'Europe/London',
      location: event.location || null,
      isOnline: false,
      imageUrl: event.image_url || null,
      eventType: event.event_type || null,
      status: event.status,
      eventState: event.event_state || 'active',
      registrationClosesAt: event.registration_closes_at || null,
      registrationMode: computeRegistrationMode(event, { funnelRouted: funnel.routed && funnel.routingMode === 'event', nowMs }),
      waitingListEnabled: Boolean(event.waiting_list_enabled),
      membersCanRegisterOthers: event.members_can_register_others !== false,
      allowPublicInvoicePo: Boolean(event.allow_public_invoice_po),
      isUnlimitedRegistration: Boolean(event.is_unlimited_registration),
      availableSeats: event.is_unlimited_registration ? null : (event.available_seats ?? null),
      showSeatCount: Boolean(event.show_seat_count),
      showTicketAvailability: Boolean(event.show_ticket_availability),
      speakerDisplayMode: normalizeEventDisplayMode(event.speaker_display_mode),
      sponsorDisplayMode: normalizeEventDisplayMode(event.sponsor_display_mode),
      memberGroupId: event.member_group_id || null,
      memberGroupName: groupRow?.data?.name || null,
      isMemberOfGroup: event.member_group_id ? memberGroupSet.has(event.member_group_id) : true,
    },
    tickets: visibleTickets,
    tracks: (tracksRes.data || []).map((tr) => ({
      id: tr.id,
      name: tr.name,
      color: tr.colour || null,
      description: tr.description || null,
      displayOrder: tr.display_order ?? null,
    })),
    sessions: (sessionsRes.data || []).map((s) => ({
      id: s.id,
      title: s.title,
      trackId: s.complex_event_track_id || null,
      startTime: s.start_time || null,
      endTime: s.end_time || null,
      room: s.location || null,
      description: s.description || null,
    })),
    funnel,
    ...memberCtx,
  };
}
