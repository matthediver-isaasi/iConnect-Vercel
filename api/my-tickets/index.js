import { supabase } from '../_lib/database.js';
import { getSessionMember } from '../_lib/session.js';
import { resolveBookingSessions } from '../_lib/complexTicketScope.js';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (!supabase) {
    return res.status(503).json({ error: 'Database not configured' });
  }

  const sessionMember = await getSessionMember(req);
  if (!sessionMember) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  const tenantId = sessionMember.tenant_id;
  const memberEmail = (sessionMember.email || '').toLowerCase().trim();

  if (!tenantId || !memberEmail) {
    return res.status(400).json({ error: 'Member context required' });
  }

  try {
    const [regularResult, complexResult] = await Promise.all([
      supabase
        .from('booking')
        .select('*')
        .eq('tenant_id', tenantId)
        .ilike('attendee_email', memberEmail),
      supabase
        .from('complex_event_booking')
        .select('*')
        .eq('tenant_id', tenantId)
        .ilike('attendee_email', memberEmail)
        .order('created_at', { ascending: false }),
    ]);

    if (regularResult.error) {
      console.error('[MyTickets] Error fetching regular bookings:', regularResult.error);
      return res.status(500).json({ error: 'Failed to fetch tickets' });
    }
    if (complexResult.error) {
      console.error('[MyTickets] Error fetching complex bookings:', complexResult.error);
      return res.status(500).json({ error: 'Failed to fetch tickets' });
    }

    const bookings = regularResult.data || [];
    const complexBookings = complexResult.data || [];

    // Resolve regular booking event titles/dates and bookers (member_id).
    // Booker member IDs come from both regular and complex bookings so the
    // "Booked by" label works for both ticket types.
    const regularEventIds = [...new Set(bookings.map(b => b.event_id).filter(Boolean))];
    const complexEventIds = [...new Set(complexBookings.map(b => b.event_id).filter(Boolean))];
    const bookerMemberIds = [...new Set([
      ...bookings.map(b => b.member_id).filter(Boolean),
      ...complexBookings.map(b => b.member_id).filter(Boolean),
    ])];

    const [eventsRes, membersRes, complexEventsRes] = await Promise.all([
      regularEventIds.length > 0
        ? supabase
            .from('event')
            .select('*')
            .in('id', regularEventIds)
            .eq('tenant_id', tenantId)
        : Promise.resolve({ data: [], error: null }),
      bookerMemberIds.length > 0
        ? supabase
            .from('member')
            .select('id, first_name, last_name, email')
            .in('id', bookerMemberIds)
        : Promise.resolve({ data: [], error: null }),
      complexEventIds.length > 0
        ? supabase
            .from('complex_event')
            .select('id, title, slug, description, summary, image_url, start_date, end_date, location, status, program_tag, timezone')
            .in('id', complexEventIds)
            .eq('tenant_id', tenantId)
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (eventsRes.error) {
      console.error('[MyTickets] Error fetching events:', eventsRes.error);
    }
    if (membersRes.error) {
      console.error('[MyTickets] Error fetching booker members:', membersRes.error);
    }
    if (complexEventsRes.error) {
      console.error('[MyTickets] Error fetching complex events:', complexEventsRes.error);
    }

    const events = eventsRes.data || [];
    const members = membersRes.data || [];
    const complexEvents = (complexEventsRes.data || []).reduce((acc, e) => {
      acc[e.id] = e;
      return acc;
    }, {});

    // Sessions & scoped programme metadata for complex events (mirrors /api/complex-event-bookings)
    // Shared ticket entitlement rule (tracks + valid days).
    let complexSessionsByBooking = {};
    let complexProgrammesByBooking = {};
    try {
      const result = await resolveBookingSessions(supabase, tenantId, complexBookings, { programme: true });
      complexSessionsByBooking = result.sessions;
      complexProgrammesByBooking = result.programmes;
    } catch (sessionsError) {
      console.error('[MyTickets] Error resolving ticket sessions:', sessionsError?.message || sessionsError);
      complexProgrammesByBooking = Object.fromEntries(complexBookings.map(b => [b.id, { status: 'error' }]));
    }

    return res.json({
      bookings,
      events,
      members,
      complexBookings,
      complexEvents,
      complexSessions: complexSessionsByBooking,
      complexProgrammes: complexProgrammesByBooking,
    });
  } catch (err) {
    console.error('[MyTickets] Error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
