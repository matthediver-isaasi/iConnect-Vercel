import { packageGated } from '../_lib/packageGate.js';
import { supabase } from '../_lib/database.js';
import { getSessionMember } from '../_lib/session.js';
import { resolveBookingSessions } from '../_lib/complexTicketScope.js';

async function handler(req, res) {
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

  const memberId = sessionMember.id;
  const tenantId = sessionMember.tenant_id;

  if (!memberId || !tenantId) {
    return res.status(400).json({ error: 'Member context required' });
  }

  try {
    const memberEmail = sessionMember.email?.toLowerCase();

    let bookingsQuery = supabase
      .from('complex_event_booking')
      .select('*')
      .eq('tenant_id', tenantId);

    if (memberEmail) {
      bookingsQuery = bookingsQuery.or(`member_id.eq.${memberId},attendee_email.ilike.${memberEmail}`);
    } else {
      bookingsQuery = bookingsQuery.eq('member_id', memberId);
    }

    const { data: bookings, error: bookingsError } = await bookingsQuery
      .order('created_at', { ascending: false });

    if (bookingsError) {
      console.error('[ComplexEventBookings] Error fetching bookings:', bookingsError);
      return res.status(500).json({ error: 'Failed to fetch bookings' });
    }

    if (!bookings || bookings.length === 0) {
      return res.json({ bookings: [], events: {}, sessions: {} });
    }

    const eventIds = [...new Set(bookings.map(b => b.event_id).filter(Boolean))];

    let eventsMap = {};
    if (eventIds.length > 0) {
      const { data: events, error: eventsError } = await supabase
        .from('complex_event')
        .select('id, title, slug, description, summary, image_url, start_date, end_date, location, status, program_tag, timezone')
        .in('id', eventIds)
        .eq('tenant_id', tenantId);

      if (eventsError) {
        console.error('[ComplexEventBookings] Error fetching events:', eventsError);
      } else {
        eventsMap = (events || []).reduce((acc, e) => { acc[e.id] = e; return acc; }, {});
      }
    }

    // Shared ticket entitlement rule (tracks + valid days).
    let bookingSessionsMap = {};
    let programmes = {};
    try {
      const result = await resolveBookingSessions(supabase, tenantId, bookings, { programme: true });
      bookingSessionsMap = result.sessions;
      programmes = result.programmes;
    } catch (sessionsError) {
      console.error('[ComplexEventBookings] Error resolving ticket sessions:', sessionsError?.message || sessionsError);
      programmes = Object.fromEntries(bookings.map(b => [b.id, { status: 'error' }]));
    }

    return res.json({
      // Recovery state is customer-safe; provider diagnostics are admin-only.
      bookings: bookings.map(({ xero_invoice_error, accounting_invoice_error, accounting_sync_error, invoice_recovery_error, invoice_recovery_last_error, ...booking }) => booking),
      events: eventsMap,
      sessions: bookingSessionsMap,
      programmes,
    });
  } catch (err) {
    console.error('[ComplexEventBookings] Error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default packageGated(handler);
