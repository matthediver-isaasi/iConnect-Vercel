import { createClient } from '../../_lib/supabaseClient.js';
import { ticketConfirmation } from '../../../shared/ticketConfirmation.js';
import { isTicketClosed } from '../../../shared/ticketRelease.js';
import { projectPublicShoppingAvailability } from '../../_lib/eventFunnelAvailability.js';
import { scopeEventFunnelDiscovery } from '../../_lib/eventFunnelDiscovery.js';
import { resolveTenantFromRequest } from '../../_lib/tenantResolver.js';
import { normalizeEventDisplayMode } from '../../../shared/eventDisplayMode.js';
import { filterViewerTickets } from '../../../shared/ticketAudienceProjection.js';
import { loadPrivateTicketViewer } from '../../_lib/privateTicketAccess.js';
import { isPrivateTicket } from '../../../shared/ticketAudience.js';
import { normalizeValidDays } from '../../../shared/complexTicketSessionScope.js';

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
      .from('complex_event')
      .select('id, title, slug, description, summary, start_date, end_date, location, image_url, status, timezone, available_seats, event_state, registration_closes_at, event_type, is_featured, cta_override_url, cta_override_mode, cta_button_label, replace_booking_elements, booking_replacement_message, booking_replacement_cta_label, booking_replacement_title, member_group_id, group_event_public, is_private, custom_duration_explainer, speaker_display_mode, sponsor_display_mode, waiting_list_enabled')
      .eq('tenant_id', tenant.id)
      .in('status', ['published', 'tbc'])
      .or('event_state.is.null,event_state.eq.active,event_state.eq.closed')
      // Surface ordinary (non-group) events PLUS public group events
      // (group_event_public = true). Group-only complex events are never
      // leaked to anonymous visitors.
      .or('member_group_id.is.null,group_event_public.is.true')
      .order('start_date', { ascending: true });
    ({query:eventsQuery}=await scopeEventFunnelDiscovery({db:supabase,query:eventsQuery}));
    const {data:rawEvents,error}=await eventsQuery;

    if (error) {
      console.error('[Public Complex Events] Query error:', error);
      return res.status(500).json({ error: 'Failed to fetch complex events' });
    }

    const eventIds = (rawEvents || []).map(e => e.id);
    const timezoneByEvent = {};
    (rawEvents || []).forEach(e => { timezoneByEvent[e.id] = e.timezone || 'Europe/London'; });

    // Task #3266: bucket each event's sessions by calendar day (in the
    // event's timezone) so cards can show a day count and detect
    // non-consecutive event days.
    const dayKeyFormatters = {};
    const dayKeyForSession = (eventId, startTime) => {
      const tz = timezoneByEvent[eventId] || 'Europe/London';
      if (!dayKeyFormatters[tz]) {
        try {
          dayKeyFormatters[tz] = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
        } catch {
          dayKeyFormatters[tz] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' });
        }
      }
      const d = new Date(startTime);
      if (Number.isNaN(d.getTime())) return null;
      return dayKeyFormatters[tz].format(d); // en-CA => yyyy-mm-dd
    };
    const dayKeysByEvent = {};

    let sessionCountByEvent = {};
    let trackCountByEvent = {};
    if (eventIds.length > 0) {
      const [sessionRes, trackRes] = await Promise.all([
        supabase
          .from('complex_event_session')
          .select('complex_event_id, start_time')
          .in('complex_event_id', eventIds)
          .eq('tenant_id', tenant.id),
        supabase
          .from('complex_event_track')
          .select('complex_event_id')
          .in('complex_event_id', eventIds)
          .eq('tenant_id', tenant.id)
      ]);

      if (sessionRes.error) {
        console.error('[Public Complex Events] Session count query error:', sessionRes.error);
      } else if (sessionRes.data) {
        for (const s of sessionRes.data) {
          sessionCountByEvent[s.complex_event_id] = (sessionCountByEvent[s.complex_event_id] || 0) + 1;
          if (s.start_time) {
            const key = dayKeyForSession(s.complex_event_id, s.start_time);
            if (key) {
              if (!dayKeysByEvent[s.complex_event_id]) dayKeysByEvent[s.complex_event_id] = new Set();
              dayKeysByEvent[s.complex_event_id].add(key);
            }
          }
        }
      }

      if (trackRes.error) {
        console.error('[Public Complex Events] Track count query error:', trackRes.error);
      } else if (trackRes.data) {
        for (const t of trackRes.data) {
          trackCountByEvent[t.complex_event_id] = (trackCountByEvent[t.complex_event_id] || 0) + 1;
        }
      }
    }

    let ticketClassesByEvent = {};
    if (eventIds.length > 0) {
      const { data: ticketClasses, error: tcError } = await supabase
        .from('complex_event_ticket_class')
        .select('*')
        .in('complex_event_id', eventIds)
        .eq('tenant_id', tenant.id)
        .order('display_order', { ascending: true });

      if (tcError) {
        console.error('[Public Complex Events] ticket class query error:', tcError.code, tcError.message);
        return res.status(503).json({ error: 'Unable to load event tickets' });
      }
      if (ticketClasses) {
        for (const tc of ticketClasses) {
          if (!ticketClassesByEvent[tc.complex_event_id]) {
            ticketClassesByEvent[tc.complex_event_id] = [];
          }
          ticketClassesByEvent[tc.complex_event_id].push(tc);
        }
      }
    }

    const viewer = await loadPrivateTicketViewer(req, tenant.id, supabase);
    const capacityEvents = await projectPublicShoppingAvailability(supabase, tenant.id, 'complex', rawEvents || []);
    const events = capacityEvents.map(event => {
      const allTicketClasses = filterViewerTickets(ticketClassesByEvent[event.id] || [], viewer, tenant.id)
        .filter(ticket => !isTicketClosed(ticket));
      const allPrices = allTicketClasses
        .map(tc => Number(tc.price))
        .filter(p => Number.isFinite(p));
      const cheapestPrice = allPrices.length > 0 ? Math.min(...allPrices) : null;
      const publicTicketClasses = allTicketClasses
        .filter(tc => {
          if (isPrivateTicket(tc)) return tc.private_ticket_eligible === true;
          const vis = tc.visibility_mode || 'members_only';
          return vis === 'members_and_public' || vis === 'public_only';
        })
        .filter(tc => !isTicketClosed(tc))
        .map(tc => ({
          id: tc.id,
          ...ticketConfirmation(tc),
          name: tc.name,
          price: Number(tc.price) || 0,
          currency: 'gbp',
          visibility_mode: tc.visibility_mode,
          audience_mode: tc.audience_mode,
          ...(tc.private_ticket_eligible === true ? { private_ticket_eligible: true } : {}),
          organization_type_enabled: tc.organization_type_enabled === true,
          organization_type_eligible: tc.organization_type_eligible === true,
          early_bird_enabled: tc.early_bird_enabled || false,
          early_bird_price: tc.early_bird_price != null ? Number(tc.early_bird_price) : null,
          early_bird_deadline: tc.early_bird_deadline || null,
          release_at: tc.release_at ?? null,
          release_timezone: tc.release_timezone ?? null,
          close_at: tc.close_at ?? null,
          close_timezone: tc.close_timezone ?? null,
          linked_track_ids: tc.linked_track_ids || [],
          all_tracks: tc.all_tracks,
          all_days: tc.all_days !== false,
          valid_days: tc.all_days === false ? normalizeValidDays(tc.valid_days) : []
        }));

      const dayKeys = [...(dayKeysByEvent[event.id] || [])].sort();
      const dayCount = dayKeys.length;
      let daysNonconsecutive = false;
      if (dayCount > 1) {
        const spanDays = Math.round(
          (Date.parse(`${dayKeys[dayCount - 1]}T00:00:00Z`) - Date.parse(`${dayKeys[0]}T00:00:00Z`)) / 86400000
        ) + 1;
        daysNonconsecutive = spanDays > dayCount;
      }

      return {
        id: event.id,
        title: event.title,
        slug: event.slug || null,
        description: event.description,
        summary: event.summary,
        start_date: event.start_date,
        end_date: event.end_date,
        location: event.location,
        image_url: event.image_url,
        status: event.status,
        available_seats: event.available_seats,
        ...(event.shopping_held ? { shopping_held: event.shopping_held } : {}),
        timezone: event.timezone,
        event_state: event.event_state || null,
        registration_closes_at: event.registration_closes_at || null,
        event_type: event.event_type || null,
        is_featured: event.is_featured || false,
        is_private: event.is_private === true,
        is_complex: true,
        speaker_display_mode: normalizeEventDisplayMode(event.speaker_display_mode),
        sponsor_display_mode: normalizeEventDisplayMode(event.sponsor_display_mode),
        session_count: sessionCountByEvent[event.id] || 0,
        day_count: dayCount,
        days_nonconsecutive: daysNonconsecutive,
        custom_duration_explainer: event.custom_duration_explainer || null,
        track_count: trackCountByEvent[event.id] || 0,
        cheapest_price: cheapestPrice,
        pricing_config: publicTicketClasses.length > 0 || (ticketClassesByEvent[event.id] || []).length > 0
          ? { ticket_classes: publicTicketClasses, ticket_classes_configured: (ticketClassesByEvent[event.id] || []).length > 0 }
          : null,
        cta_override_url: event.cta_override_url || null,
        cta_override_mode: event.cta_override_mode || 'card',
        cta_button_label: event.cta_button_label || null,
        waiting_list_enabled: event.waiting_list_enabled === true,
        replace_booking_elements: event.replace_booking_elements === true,
        booking_replacement_message: event.booking_replacement_message || null,
        booking_replacement_cta_label: event.booking_replacement_cta_label || null,
        booking_replacement_title: event.booking_replacement_title || null
      };
    });

    res.json(events);
  } catch (error) {
    console.error('[Public Complex Events] Error:', error);
    res.status(500).json({ error: 'Failed to fetch complex events' });
  }
}
