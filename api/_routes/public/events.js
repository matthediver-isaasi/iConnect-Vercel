import { ticketConfirmation } from '../../../shared/ticketConfirmation.js';
import { publicTicketMemberPolicy } from '../../../shared/publicTicketMemberPolicy.js';
import { isTicketClosed } from '../../../shared/ticketRelease.js';
import { projectSimpleEventCapacity } from '../../_lib/simpleEventCapacity.js';
import { projectPublicShoppingAvailability } from '../../_lib/eventFunnelAvailability.js';
import { scopeEventFunnelDiscovery } from '../../_lib/eventFunnelDiscovery.js';
import { createClient } from '../../_lib/supabaseClient.js';
import { resolveTenantFromRequest } from '../../_lib/tenantResolver.js';
import {
  PUBLIC_SIMPLE_EVENT_STATUSES,
  isImmediateEvent,
  suppressImmediateSchedule,
} from '../../../shared/eventTiming.js';
import { normalizeEventDisplayMode } from '../../../shared/eventDisplayMode.js';
import { filterViewerTickets } from '../../../shared/ticketAudienceProjection.js';
import { loadPrivateTicketViewer } from '../../_lib/privateTicketAccess.js';
import { isPrivateTicket } from '../../../shared/ticketAudience.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_KEY;

  if (!supabaseUrl || !supabaseServiceKey) {
    return res.status(503).json({ error: 'Supabase not configured' });
  }

  const supabase = createClient(supabaseUrl, supabaseServiceKey);

  try {
    const tenant = await resolveTenantFromRequest(req);

    if (!tenant) {
      return res.status(404).json({ error: 'Workspace not found' });
    }

    let eventsQuery = supabase
      .from('event')
      .select(`
        id,
        is_sample,
        title,
        slug,
        description,
        summary,
        start_date,
        end_date,
        location,
        image_url,
        image_focal_point,
        pricing_config,
        status,
        available_seats,
        capacity_mode,
        total_capacity,
        is_unlimited_registration,
        show_seat_count,
        event_type,
        is_online,
        timezone,
        program_tag,
        event_state,
        registration_closes_at,
        is_featured,
        is_training,
        speaker_display_mode,
        sponsor_display_mode,
        cta_override_url,
        cta_override_mode,
        cta_button_label,
        waiting_list_enabled,
        replace_booking_elements,
        booking_replacement_message,
        booking_replacement_cta_label,
        booking_replacement_title,
        filter_tags,
        member_group_id,
        group_event_public,
        is_private
      `)
      .eq('tenant_id', tenant.id)
      .in('status', PUBLIC_SIMPLE_EVENT_STATUSES)
      // Surface ordinary (non-group) events PLUS public group events
      // (group_event_public = true). Group-only events (false / default) and
      // old bespoke RSVP group events are never leaked to anonymous visitors.
      .or('member_group_id.is.null,group_event_public.is.true')
      .order('start_date', { ascending: true });
    ({query:eventsQuery}=await scopeEventFunnelDiscovery({db:supabase,query:eventsQuery}));
    const {data:rawEvents,error}=await eventsQuery;

    if (error) {
      console.error('[Public Events] Query error:', error);
      return res.status(500).json({ error: 'Failed to fetch events' });
    }

    // Batched agenda summaries for Training events (dates + type label only,
    // never Zoom/LMS links) so cards can show a mini agenda without
    // per-event calls. Immediate events never expose training agenda.
    const trainingIds = (rawEvents || []).filter(e => e.is_training && !isImmediateEvent(e)).map(e => e.id);
    const agendaByEvent = {};
    if (trainingIds.length > 0) {
      const { data: agendaLines, error: agendaError } = await supabase
        .from('event_agenda_item')
        .select('event_id, start_date, end_date, start_time, item_type, sort_order')
        .in('event_id', trainingIds)
        .eq('tenant_id', tenant.id)
        .order('start_date', { ascending: true })
        .order('start_time', { ascending: true, nullsFirst: true })
        .order('sort_order', { ascending: true });
      if (agendaError) {
        console.error('[Public Events] agenda summary error:', agendaError);
      } else {
        for (const l of agendaLines || []) {
          if (!agendaByEvent[l.event_id]) agendaByEvent[l.event_id] = [];
          agendaByEvent[l.event_id].push({
            start_date: l.start_date,
            end_date: l.end_date || null,
            start_time: l.start_time || null,
            item_type: l.item_type || null,
            sort_order: l.sort_order ?? null,
          });
        }
      }
    }

    const viewer = await loadPrivateTicketViewer(req, tenant.id, supabase);
    const capacityEvents = await projectPublicShoppingAvailability(supabase, tenant.id, 'simple',
      await projectSimpleEventCapacity(supabase, rawEvents || []));
    const events = capacityEvents.map(rawEvent => {
      // Immediate events: suppress schedule fields and training agenda
      const event = suppressImmediateSchedule(rawEvent);
      const allTicketClasses = filterViewerTickets(event.pricing_config?.ticket_classes || [], viewer, tenant.id)
        .filter(ticket => !isTicketClosed(ticket));
      const allPrices = allTicketClasses
        .map(tc => {
          if (tc.price === undefined || tc.price === null || tc.price === '') return NaN;
          return Number(tc.price);
        })
        .filter(p => Number.isFinite(p));
      let cheapestPrice = allPrices.length > 0 ? Math.min(...allPrices) : null;
      if (cheapestPrice === null && !(event.pricing_config?.ticket_classes || []).length) {
        const legacy = event.pricing_config?.ticket_price;
        if (legacy !== undefined && legacy !== null && legacy !== '') {
          const n = Number(legacy);
          if (Number.isFinite(n)) cheapestPrice = n;
        }
      }
      const publicTicketClasses = allTicketClasses
        .filter(tc => {
          if (isPrivateTicket(tc)) return tc.private_ticket_eligible === true;
          if (tc.visibility_mode) {
            return tc.visibility_mode === 'members_and_public' || tc.visibility_mode === 'public_only';
          }
          return tc.is_public === true;
        })
        .filter(tc => !isTicketClosed(tc))
        .map(tc => ({
          id: tc.id,
          ...ticketConfirmation(tc),
          name: tc.name,
          description: tc.description,
          price: tc.price,
          currency: tc.currency,
          visibility_mode: tc.visibility_mode,
          audience_mode: tc.audience_mode,
          ...(tc.private_ticket_eligible === true ? { private_ticket_eligible: true } : {}),
          organization_type_enabled: tc.organization_type_enabled === true,
          organization_type_eligible: tc.organization_type_eligible === true,
          ...publicTicketMemberPolicy(tc),
          is_public: tc.is_public,
          early_bird_enabled: tc.early_bird_enabled || false,
          early_bird_price: tc.early_bird_price != null ? tc.early_bird_price : null,
          early_bird_deadline: tc.early_bird_deadline || null,
          release_at: tc.release_at ?? null,
          release_timezone: tc.release_timezone ?? null,
          close_at: tc.close_at ?? null,
          close_timezone: tc.close_timezone ?? null
        }));

      return {
        id: event.id,
        title: event.title,
        is_sample: event.is_sample === true,
        slug: event.slug || null,
        description: event.description,
        summary: event.summary,
        start_date: event.start_date,
        end_date: event.end_date,
        location: event.location,
        image_url: event.image_url,
        image_focal_point: event.image_focal_point,
        status: event.status,
        available_seats: event.available_seats,
        ...(event.shopping_held ? { shopping_held: event.shopping_held } : {}),
        capacity_mode: event.capacity_mode,
        total_capacity: event.total_capacity,
        is_unlimited_registration: event.is_unlimited_registration,
        event_type: event.event_type,
        is_online: event.is_online,
        timezone: event.timezone,
        show_seat_count: event.show_seat_count,
        program_tag: event.program_tag,
        event_state: event.event_state,
        registration_closes_at: event.registration_closes_at,
        is_featured: event.is_featured || false,
        is_training: event.is_training || false,
        speaker_display_mode: normalizeEventDisplayMode(event.speaker_display_mode),
        sponsor_display_mode: normalizeEventDisplayMode(event.sponsor_display_mode),
        cheapest_price: cheapestPrice,
        pricing_config: publicTicketClasses.length > 0 || (event.pricing_config?.ticket_classes || []).length > 0
          ? { ticket_classes: publicTicketClasses, ticket_classes_configured: (event.pricing_config?.ticket_classes || []).length > 0 }
          : null,
        cta_override_url: event.cta_override_url || null,
        cta_override_mode: event.cta_override_mode || 'card',
        cta_button_label: event.cta_button_label || null,
        waiting_list_enabled: event.waiting_list_enabled === true,
        replace_booking_elements: event.replace_booking_elements === true,
        booking_replacement_message: event.booking_replacement_message || null,
        booking_replacement_cta_label: event.booking_replacement_cta_label || null,
        booking_replacement_title: event.booking_replacement_title || null,
        filter_tags: event.filter_tags || [],
        is_private: event.is_private === true,
        agenda_summary: event.is_training ? (agendaByEvent[event.id] || []) : undefined
      };
    });

    res.json(events || []);
  } catch (error) {
    console.error('[Public Events] Error:', error);
    res.status(500).json({ error: 'Failed to fetch events' });
  }
}
