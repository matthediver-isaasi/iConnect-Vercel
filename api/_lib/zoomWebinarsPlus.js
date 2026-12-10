// Zoom Webinars Plus & Events API (/v2/zoom_events/*) helper module.
// Strictly tenant-scoped via the caller's Zoom OAuth token; never exposes host credentials.

export const ZOOM_WEBINARS_PLUS_REQUIRED_SCOPES = [
  'zoom_events_hubs:read',
  'zoom_events_basic:read',
  'zoom_events_basic:write',
  'zoom_events_ticket_types:read',
  'zoom_events_ticket_types:write',
  'zoom_events_tickets:read',
  'zoom_events_tickets:write',
  'zoom_events_sessions:read',
  'zoom_events_reports:read',
];

export function isWebinarsPlusWebinar(webinar) {
  if (!webinar || typeof webinar !== 'object') return false;
  return webinar.webinar_mode === 'webinars_plus' || Boolean(webinar.zoom_events_event_id);
}

export function safeZoomWebinarsPlusUrl(value) {
  if (!value || typeof value !== 'string') return null;
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:') return null;
    if (!/(^|\.)zoom\.(us|com)$/.test(u.hostname)) return null;
    if (u.searchParams.has('zak')) return null;
    if (u.hostname === 'events.zoom.us') {
      if (/^\/(ejl|ev|e)\/[^/]+/.test(u.pathname)) return u.href;
      return null;
    }
    return null;
  } catch {
    return null;
  }
}

export function personalisedZoomWebinarsPlusUrl(value) {
  if (!value || typeof value !== 'string') return null;
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.hostname !== 'events.zoom.us') return null;
    if (u.searchParams.has('zak')) return null;
    if (!/^\/ejl\/[^/]+/.test(u.pathname)) return null;
    return u.href;
  } catch {
    return null;
  }
}

function parseZoomErrorBody(text) {
  try {
    return JSON.parse(text);
  } catch {
    return { message: text || 'Unknown Zoom API error' };
  }
}

export function extractMissingScopes(errorBody) {
  const message = typeof errorBody === 'string' ? errorBody : (errorBody?.message || '');
  const match = message.match(/scopes:\s*\[([^\]]+)\]/i);
  if (!match) return [];
  return match[1]
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
}

export async function zoomEventsRequest(token, path, options = {}, { fetchZoom = fetch } = {}) {
  const { deadlineAt, ...requestOptions } = options;
  const remaining = deadlineAt == null ? 15000 : deadlineAt - Date.now();
  if (remaining <= 0) throw new Error('Zoom Webinars Plus request deadline reached');

  const response = await fetchZoom(`https://api.zoom.us/v2/${path}`, {
    ...requestOptions,
    signal: AbortSignal.timeout(Math.min(15000, remaining)),
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(requestOptions.headers || {}),
    },
  });

  if (response.status === 204) return null;
  const text = await response.text();
  const parsed = text ? parseZoomErrorBody(text) : {};

  if (!response.ok) {
    const missingScopes = extractMissingScopes(parsed);
    const err = new Error(
      missingScopes.length > 0
        ? `Zoom Webinars Plus requires additional Zoom OAuth scopes: ${missingScopes.join(', ')}`
        : (parsed.message || `Zoom Webinars Plus request failed (HTTP ${response.status})`)
    );
    err.status = response.status;
    err.zoomCode = parsed.code;
    err.missingScopes = missingScopes;
    err.raw = parsed;
    throw err;
  }

  return parsed;
}

export async function probeZoomWebinarsPlusCapabilities(token, { fetchZoom = fetch } = {}) {
  try {
    const data = await zoomEventsRequest(token, 'zoom_events/hubs', { method: 'GET' }, { fetchZoom });
    const hubs = (data?.hubs || [])
      .filter(h => h && h.hub_id && h.hub_active !== false)
      .map(h => ({
        hub_id: String(h.hub_id),
        name: h.name || 'Zoom Events Hub',
        description: h.description || '',
        access_level: h.access_level || null,
        public_url: h.public_url || null,
      }));
    return {
      supported: true,
      hubs,
      hubs_count: hubs.length,
      missing_scopes: [],
      required_scopes: ZOOM_WEBINARS_PLUS_REQUIRED_SCOPES,
      message: hubs.length > 0
        ? `Zoom Webinars Plus ready (${hubs.length} active hub${hubs.length === 1 ? '' : 's'} found)`
        : 'Zoom Webinars Plus scopes are enabled, but no active Zoom Events hubs were found.',
    };
  } catch (error) {
    const isScopeError = error.status === 401 || error.status === 403 || error.zoomCode === 104 || error.zoomCode === 4711 || (error.missingScopes?.length > 0);
    const missingScopes = error.missingScopes?.length > 0
      ? error.missingScopes
      : (isScopeError ? ZOOM_WEBINARS_PLUS_REQUIRED_SCOPES : []);
    return {
      supported: false,
      hubs: [],
      hubs_count: 0,
      missing_scopes: missingScopes,
      required_scopes: ZOOM_WEBINARS_PLUS_REQUIRED_SCOPES,
      message: isScopeError
        ? 'Zoom Webinars Plus scopes are not enabled on your Zoom OAuth app. Add the required zoom_events scopes in Zoom Marketplace to use Webinars Plus.'
        : (error.message || 'Could not verify Zoom Webinars Plus capabilities.'),
    };
  }
}

export function stripHtmlToPlainText(html, fallback = 'Zoom Webinars Plus Webinar') {
  const plain = String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return plain || fallback;
}

export function computeEndTimeIso(startTimeUtcIso, durationMinutes) {
  const startMs = Date.parse(startTimeUtcIso);
  if (!Number.isFinite(startMs)) throw new Error('Invalid webinar start_time');
  const dur = Math.max(1, Number(durationMinutes) || 60);
  return new Date(startMs + dur * 60 * 1000).toISOString();
}

export async function createZoomWebinarsPlusEvent(token, {
  hubId,
  topic,
  description,
  startTimeUtc,
  durationMinutes = 60,
  timezone = 'Europe/London',
  currency = 'GBP',
  contactName,
}, { fetchZoom = fetch } = {}) {
  if (!hubId) throw new Error('A Zoom Events Hub is required for Zoom Webinars Plus');
  if (!topic || !startTimeUtc) throw new Error('topic and start_time are required');

  const endTimeUtc = computeEndTimeIso(startTimeUtc, durationMinutes);
  const cleanDescription = stripHtmlToPlainText(description, topic);

  const created = await zoomEventsRequest(token, 'zoom_events/events', {
    method: 'POST',
    body: JSON.stringify({
      name: topic,
      description: cleanDescription,
      timezone,
      event_type: 'SIMPLE_EVENT',
      access_level: 'PRIVATE_UNRESTRICTED',
      meeting_type: 'WEBINAR',
      attendance_type: 'virtual',
      hub_id: hubId,
      start_time: startTimeUtc,
      end_time: endTimeUtc,
      calendar: [{ start_time: startTimeUtc, end_time: endTimeUtc }],
      ...(contactName ? { contact_name: contactName } : {}),
    }),
  }, { fetchZoom });

  const eventId = created?.event_id;
  if (!eventId) {
    throw new Error('Zoom Webinars Plus did not return an event_id');
  }

  let ticketTypeId = null;
  try {
    const existingTypes = await zoomEventsRequest(
      token,
      `zoom_events/events/${encodeURIComponent(eventId)}/ticket_types`,
      { method: 'GET' },
      { fetchZoom },
    );
    ticketTypeId = existingTypes?.ticket_types?.[0]?.ticket_type_id || null;
  } catch {
    // Non-fatal: create a default ticket type below if listing failed or returned none.
  }

  if (!ticketTypeId) {
    const ticketTypeRes = await zoomEventsRequest(
      token,
      `zoom_events/events/${encodeURIComponent(eventId)}/ticket_types`,
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'General Admission',
          currency,
          free: true,
          price: '0',
          start_time: new Date().toISOString(),
          end_time: endTimeUtc,
          attendance_type: 'virtual',
        }),
      },
      { fetchZoom },
    );
    ticketTypeId = ticketTypeRes?.ticket_type_id || null;
  }

  let publishedStatus = created.status || 'DRAFT';
  const publishRes = await zoomEventsRequest(
    token,
    `zoom_events/events/${encodeURIComponent(eventId)}/event_actions`,
    {
      method: 'POST',
      body: JSON.stringify({ operation: 'publish' }),
    },
    { fetchZoom },
  );
  if (publishRes?.status) {
    publishedStatus = publishRes.status;
  } else {
    publishedStatus = 'PUBLISHED';
  }

  let eventUrl = created.event_url || null;
  let numericWebinarId = null;
  try {
    const details = await zoomEventsRequest(
      token,
      `zoom_events/events/${encodeURIComponent(eventId)}`,
      { method: 'GET' },
      { fetchZoom },
    );
    if (details?.event_url) eventUrl = details.event_url;
    if (details?.status) publishedStatus = details.status;
  } catch {
    // Keep created values if follow-up read fails.
  }

  try {
    const sessionsRes = await zoomEventsRequest(
      token,
      `zoom_events/events/${encodeURIComponent(eventId)}/sessions`,
      { method: 'GET' },
      { fetchZoom },
    );
    const webinarSession = (sessionsRes?.sessions || []).find(s => s?.webinar_id);
    if (webinarSession?.webinar_id) numericWebinarId = String(webinarSession.webinar_id);
  } catch {
    // Optional best-effort session lookup.
  }

  return {
    eventId: String(eventId),
    hubId: String(hubId),
    ticketTypeId: ticketTypeId ? String(ticketTypeId) : null,
    status: publishedStatus,
    eventUrl: safeZoomWebinarsPlusUrl(eventUrl) || eventUrl || null,
    numericWebinarId,
  };
}

export async function updateZoomWebinarsPlusEvent(token, eventId, {
  topic,
  description,
  startTimeUtc,
  durationMinutes,
  timezone,
}, { fetchZoom = fetch } = {}) {
  if (!eventId) throw new Error('Zoom Webinars Plus event ID is required');
  const payload = {};
  if (topic) payload.name = topic;
  if (description !== undefined) payload.description = stripHtmlToPlainText(description, topic || 'Zoom Webinars Plus Webinar');
  if (timezone) payload.timezone = timezone;
  if (startTimeUtc && durationMinutes) {
    const endTimeUtc = computeEndTimeIso(startTimeUtc, durationMinutes);
    payload.start_time = startTimeUtc;
    payload.end_time = endTimeUtc;
    payload.calendar = [{ start_time: startTimeUtc, end_time: endTimeUtc }];
  }
  if (Object.keys(payload).length === 0) return null;

  return zoomEventsRequest(
    token,
    `zoom_events/events/${encodeURIComponent(eventId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
    { fetchZoom },
  );
}

export async function cancelOrDeleteZoomWebinarsPlusEvent(token, eventId, { cancelMessage = 'This webinar has been cancelled.' } = {}, { fetchZoom = fetch } = {}) {
  if (!eventId) return true;
  try {
    await zoomEventsRequest(
      token,
      `zoom_events/events/${encodeURIComponent(eventId)}/event_actions`,
      {
        method: 'POST',
        body: JSON.stringify({ operation: 'cancel', cancel_message: cancelMessage }),
      },
      { fetchZoom },
    );
    return true;
  } catch (cancelErr) {
    if (cancelErr.status === 404) return true;
    // Draft events cannot be cancelled via event_actions — fall back to DELETE.
    try {
      await zoomEventsRequest(
        token,
        `zoom_events/events/${encodeURIComponent(eventId)}`,
        { method: 'DELETE' },
        { fetchZoom },
      );
      return true;
    } catch (deleteErr) {
      if (deleteErr.status === 404) return true;
      throw deleteErr;
    }
  }
}

export async function readZoomWebinarsPlusRegistration(token, eventId, { fetchZoom = fetch } = {}) {
  const data = await zoomEventsRequest(
    token,
    `zoom_events/events/${encodeURIComponent(eventId)}`,
    { method: 'GET' },
    { fetchZoom },
  );
  return {
    topic: data.name,
    numericId: String(data.event_id || eventId),
    start_time: data.start_time,
    timezone: data.timezone,
    duration_minutes: data.start_time && data.end_time
      ? Math.max(1, Math.round((Date.parse(data.end_time) - Date.parse(data.start_time)) / 60000))
      : null,
    type: 'webinars_plus',
    webinar_mode: 'webinars_plus',
    status: data.status || 'PUBLISHED',
    registration_required: true,
    approval_type: 0,
    join_url: safeZoomWebinarsPlusUrl(data.event_url),
    checkedAt: new Date().toISOString(),
  };
}

export async function listZoomWebinarsPlusTickets(token, eventId, { fetchZoom = fetch } = {}) {
  const records = new Map();
  let next = '';
  const seen = new Set();

  do {
    const query = new URLSearchParams({ page_size: '300' });
    if (next) query.set('next_page_token', next);
    const data = await zoomEventsRequest(
      token,
      `zoom_events/events/${encodeURIComponent(eventId)}/tickets?${query}`,
      { method: 'GET' },
      { fetchZoom },
    );
    if (!Array.isArray(data?.tickets)) {
      throw new Error('Incomplete Zoom Webinars Plus tickets response');
    }
    for (const ticket of data.tickets) {
      const email = String(ticket?.email || '').trim().toLowerCase();
      if (!email || records.has(email)) continue;
      const joinUrl = personalisedZoomWebinarsPlusUrl(ticket.event_join_link)
        || safeZoomWebinarsPlusUrl(ticket.event_join_link)
        || null;
      records.set(email, {
        id: ticket.ticket_id,
        ticket_id: ticket.ticket_id,
        email,
        first_name: ticket.first_name || '',
        last_name: ticket.last_name || '',
        status: 'approved',
        join_url: joinUrl,
        event_join_link: joinUrl,
        ticket_type_id: ticket.ticket_type_id || null,
      });
    }
    next = data.next_page_token || '';
    if (next && (seen.has(next) || seen.size >= 100)) {
      throw new Error('Zoom Webinars Plus tickets pagination did not complete');
    }
    seen.add(next);
  } while (next);

  return records;
}

export async function registerZoomWebinarsPlusAttendee(token, eventId, ticketTypeId, attendee, records, { fetchZoom = fetch } = {}) {
  const email = String(attendee?.email || '').trim().toLowerCase();
  if (!email) return { success: false, outcome: 'missing_email', error: 'Missing attendee email' };

  const existing = records?.get(email);
  if (existing) {
    return {
      success: true,
      already_registered: true,
      outcome: 'existing',
      join_url: existing.join_url || null,
      ticket_id: existing.ticket_id || existing.id || null,
    };
  }

  const ticketPayload = {
    email,
    first_name: attendee.first_name || 'Guest',
    last_name: attendee.last_name || 'Attendee',
    fast_join: true,
    send_notification: false,
    ...(ticketTypeId ? { ticket_type_id: ticketTypeId } : {}),
  };

  try {
    const data = await zoomEventsRequest(
      token,
      `zoom_events/events/${encodeURIComponent(eventId)}/tickets`,
      {
        method: 'POST',
        body: JSON.stringify({ tickets: [ticketPayload] }),
      },
      { fetchZoom },
    );

    const createdTicket = (data?.tickets || []).find(
      t => String(t?.email || '').trim().toLowerCase() === email
    ) || data?.tickets?.[0];

    if (createdTicket) {
      const joinUrl = personalisedZoomWebinarsPlusUrl(createdTicket.event_join_link)
        || safeZoomWebinarsPlusUrl(createdTicket.event_join_link)
        || null;
      const entry = {
        id: createdTicket.ticket_id,
        ticket_id: createdTicket.ticket_id,
        email,
        first_name: ticketPayload.first_name,
        last_name: ticketPayload.last_name,
        status: 'approved',
        join_url: joinUrl,
        event_join_link: joinUrl,
      };
      records?.set(email, entry);
      return {
        success: true,
        outcome: 'new',
        join_url: joinUrl,
        ticket_id: createdTicket.ticket_id || null,
      };
    }

    const ticketError = (data?.errors || []).find(
      e => String(e?.email || '').trim().toLowerCase() === email
    ) || data?.errors?.[0];
    throw new Error(ticketError?.message || 'Zoom Webinars Plus did not issue a ticket for this attendee');
  } catch (error) {
    // Re-read tickets on error/duplicate so a timed-out or already-registered ticket is never duplicated.
    try {
      const refreshed = await listZoomWebinarsPlusTickets(token, eventId, { fetchZoom });
      const found = refreshed.get(email);
      if (found) {
        records?.set(email, found);
        return {
          success: true,
          already_registered: true,
          outcome: 'existing',
          join_url: found.join_url || null,
          ticket_id: found.ticket_id || found.id || null,
        };
      }
    } catch {
      // Fall through to return the original error.
    }
    return { success: false, outcome: 'failed', error: error.message };
  }
}

export async function cancelZoomWebinarsPlusAttendee(token, eventId, email, { fetchZoom = fetch } = {}) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!eventId || !normalized) return false;
  try {
    const records = await listZoomWebinarsPlusTickets(token, eventId, { fetchZoom });
    const existing = records.get(normalized);
    if (!existing?.ticket_id) return true;
    await zoomEventsRequest(
      token,
      `zoom_events/events/${encodeURIComponent(eventId)}/tickets/${encodeURIComponent(existing.ticket_id)}`,
      { method: 'DELETE' },
      { fetchZoom },
    );
    return true;
  } catch (error) {
    if (error.status === 404) return true;
    console.error('[ZoomWebinarsPlus] Error cancelling attendee ticket:', error.message);
    return false;
  }
}

export async function fetchZoomWebinarsPlusAttendance(token, eventId, { fetchZoom = fetch } = {}) {
  let sessions = [];
  try {
    const sessData = await zoomEventsRequest(
      token,
      `zoom_events/events/${encodeURIComponent(eventId)}/sessions`,
      { method: 'GET' },
      { fetchZoom },
    );
    sessions = sessData?.sessions || [];
  } catch (err) {
    if (err.status === 404) return { participants: [], error: 'not_found' };
    throw err;
  }

  const allParticipants = [];
  const sessionIds = sessions.map(s => s?.session_id).filter(Boolean);

  const collectAttendees = async (path) => {
    let next = '';
    const seen = new Set();
    let page = 0;
    const maxPages = 20;
    do {
      const query = new URLSearchParams({ page_size: '300' });
      if (next) query.set('next_page_token', next);
      let data;
      try {
        data = await zoomEventsRequest(token, `${path}?${query}`, { method: 'GET' }, { fetchZoom });
      } catch (err) {
        if (err.status === 404) return { notFound: true };
        if (err.status === 400) return { badRequest: true };
        throw err;
      }
      const attendees = data?.attendees || [];
      for (const att of attendees) {
        const attended = att.session_attendance ?? att.event_attendance;
        if (attended === false || String(attended || '').toLowerCase() === 'no') continue;
        const durationMinutes = Number(att.duration_spent_in_session ?? 0);
        if (!Number.isFinite(durationMinutes) || durationMinutes < 0) {
          throw new Error('Zoom Webinars Plus attendance report contains an invalid duration');
        }
        const email = String(att.email || '').trim().toLowerCase();
        const name = att.display_name || [att.first_name, att.last_name].filter(Boolean).join(' ').trim() || null;
        const ticketId = Array.isArray(att.tickets) ? (att.tickets[0]?.ticket_id || null) : null;
        allParticipants.push({
          user_email: email || null,
          email: email || null,
          name,
          user_name: name,
          join_time: att.start_time || null,
          leave_time: att.end_time || null,
          duration: Math.round(durationMinutes * 60),
          registrant_id: ticketId,
        });
      }
      next = data?.next_page_token || '';
      if (next && (seen.has(next) || page >= maxPages - 1)) {
        throw new Error('Zoom Webinars Plus attendance report exceeded the page limit; incomplete report was not applied');
      }
      seen.add(next);
      page++;
    } while (next);
    return { ok: true };
  };

  if (sessionIds.length > 0) {
    let anyOk = false;
    let sawNotFound = false;
    let sawBadRequest = false;
    for (const sid of sessionIds) {
      const res = await collectAttendees(
        `zoom_events/events/${encodeURIComponent(eventId)}/reports/sessions/${encodeURIComponent(sid)}/attendance`
      );
      if (res.ok) anyOk = true;
      else if (res.notFound) sawNotFound = true;
      else if (res.badRequest) sawBadRequest = true;
    }
    if (!anyOk && sawNotFound) return { participants: [], error: 'not_found' };
    if (!anyOk && sawBadRequest) return { participants: [], error: 'bad_request' };
    return { participants: allParticipants, error: null };
  }

  const fallback = await collectAttendees(
    `zoom_events/events/${encodeURIComponent(eventId)}/reports/event_attendance`
  );
  if (fallback.notFound) return { participants: [], error: 'not_found' };
  if (fallback.badRequest) return { participants: [], error: 'bad_request' };
  return { participants: allParticipants, error: null };
}
