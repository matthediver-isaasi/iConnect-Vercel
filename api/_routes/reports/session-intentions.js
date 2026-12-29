import { supabase } from '../../_lib/database.js';
import { getTenantContext, hasAdminAccess, hasFeatureAccess } from '../../_lib/tenantContext.js';
import { readAllReportRows } from './event-registration-report.js';
import { loadOrganiserSessionIntentionReport } from '../../_lib/sessionIntentions.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseEventDateBound(value) {
  if (!value || typeof value !== 'string') return null;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

function eventMatchesFilters(event, { eventId, eventName, eventDateFrom, eventDateTo }) {
  if (eventId && event.id !== eventId) return false;
  if (eventName && !(event.title || '').toLowerCase().includes(eventName.toLowerCase())) return false;
  const startDay = typeof event.start_date === 'string' ? event.start_date.slice(0, 10) : '';
  if (eventDateFrom && (!startDay || startDay < eventDateFrom)) return false;
  if (eventDateTo && (!startDay || startDay > eventDateTo)) return false;
  return true;
}

export function createSessionIntentionsReportHandler(deps = {}) {
  const db = deps.db || supabase;
  const contextFor = deps.contextFor || getTenantContext;
  const adminAccess = deps.adminAccess || hasAdminAccess;
  const featureAccess = deps.featureAccess || hasFeatureAccess;

  return async function handler(req, res) {
    res.setHeader?.('Cache-Control', 'private, no-store');
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    if (!db) return res.status(503).json({ error: 'Database not configured' });

    try {
      const ctx = await contextFor(req);
      if (!ctx?.tenantId || !ctx.isAuthenticated) return res.status(401).json({ error: 'Unauthorized' });
      if (ctx.tenantMismatch) return res.status(409).json({ error: 'Workspace context changed. Reload this page.' });
      if (!(await adminAccess(ctx))
        || (ctx.roleId && !(await featureAccess(ctx.roleId, 'events.event-report', ctx.memberExcludedFeatures)))) {
        return res.status(403).json({ error: 'You do not have access to the Event Registration Report' });
      }

      const { tenantId } = ctx;
      const eventId = typeof req.query?.eventId === 'string' && req.query.eventId.trim()
        ? req.query.eventId.trim()
        : null;
      if (eventId && !UUID.test(eventId)) {
        return res.status(400).json({ error: 'Valid eventId required' });
      }
      const eventName = typeof req.query?.eventName === 'string' ? req.query.eventName.trim() : '';
      const eventDateFrom = parseEventDateBound(req.query?.eventDateFrom);
      const eventDateTo = parseEventDateBound(req.query?.eventDateTo);

      const complexEventsRes = await readAllReportRows(
        db.from('complex_event')
          .select('id, title, start_date, end_date, timezone')
          .eq('tenant_id', tenantId)
          .order('start_date', { ascending: false })
          .order('id', { ascending: true }),
      );
      if (complexEventsRes.error) throw complexEventsRes.error;

      const matched = (complexEventsRes.data || []).filter(e => eventMatchesFilters(e, {
        eventId,
        eventName,
        eventDateFrom,
        eventDateTo,
      }));

      const report = await loadOrganiserSessionIntentionReport(db, {
        tenantId,
        events: matched,
      });

      return res.status(200).json({
        available: report.available,
        events: report.events,
        lastUpdated: new Date().toISOString(),
      });
    } catch (error) {
      console.error('[Session Intentions Report] Query failed:', error?.message || error);
      return res.status(500).json({ error: 'Failed to load planned session attendance counts' });
    }
  };
}

export default createSessionIntentionsReportHandler();
