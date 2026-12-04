const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isAnalyticsRequest(req) {
  if (req.method !== 'GET') return false;
  const action = req.query?.action;
  return action === 'analytics' || (Array.isArray(action) && action.includes('analytics'))
    || new URL(req.url || '/', 'https://analytics.invalid').searchParams.getAll('action').includes('analytics');
}

export function setAnalyticsHeaders(res) {
  res.setHeader('Cache-Control', 'private, no-store, max-age=0');
  res.setHeader('Vary', 'Cookie, Authorization, X-Tenant-Id');
}

function scalar(query, key, optional = false) {
  const value = query[key];
  if (optional && value === undefined) return undefined;
  if (typeof value !== 'string' || !value) throw new Error(`Invalid ${key}`);
  return value;
}

export function parseAnalyticsQuery(req) {
  const query = req.query || {};
  // Check raw URL too: some routers collapse repeated query parameters.
  const raw = new URL(req.url || '/', 'https://analytics.invalid').searchParams;
  for (const key of ['action', 'eventId', 'eventType', 'windowMinutes']) {
    if (raw.getAll(key).length > 1) throw new Error(`Repeated ${key}`);
  }
  if (scalar(query, 'action') !== 'analytics') throw new Error('Invalid action');
  const eventId = scalar(query, 'eventId');
  const eventType = scalar(query, 'eventType');
  const window = scalar(query, 'windowMinutes', true);
  if (!UUID.test(eventId)) throw new Error('Invalid eventId');
  if (!['simple', 'complex'].includes(eventType)) throw new Error('Invalid eventType');
  if (window !== undefined && (!/^[0-9]+$/.test(window) || Number(window) < 1 || Number(window) > 1440)) {
    throw new Error('windowMinutes must be an integer from 1 to 1440');
  }
  return { eventId, eventType, windowMinutes: window === undefined ? 60 : Number(window) };
}

/** Independent read path: deliberately does not import token/dashboard helpers. */
export async function checkinAnalytics(req, res, context, db) {
  setAnalyticsHeaders(res);
  let params;
  try {
    params = parseAnalyticsQuery(req);
  } catch (error) {
    return res.status(400).json({ error: error.message, code: 'INVALID_ANALYTICS_PARAMETERS' });
  }
  try {
    const { data, error } = await db.rpc('event_checkin_analytics', {
      p_tenant_id: context.tenantId, p_event_id: params.eventId,
      p_event_type: params.eventType, p_window_minutes: params.windowMinutes,
    });
    if (error) throw error;
    if (data === null) return res.status(404).json({ error: 'Event not found', code: 'EVENT_NOT_FOUND' });
    if (!data || data.eventId !== params.eventId.toLowerCase() || data.eventType !== params.eventType
      || !data.coverage || !data.leaderboard || !Array.isArray(data.activity?.buckets)
      || data.activity.buckets.length !== params.windowMinutes) throw new Error('Invalid analytics result');
    return res.status(200).json({ data });
  } catch (error) {
    // Do not expose query text, actor identities, or provider details.
    console.error('[event-checkin analytics] aggregate unavailable', error?.code || 'QUERY_FAILED');
    return res.status(503).json({ error: 'Check-in analytics unavailable', code: 'ANALYTICS_UNAVAILABLE' });
  }
}
