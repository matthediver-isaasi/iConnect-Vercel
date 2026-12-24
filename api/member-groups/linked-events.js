import { packageGated } from '../_lib/packageGate.js';
import { supabase } from '../_lib/database.js';
import { getTenantContext, hasAdminAccess } from '../_lib/tenantContext.js';
import { getSessionMember } from '../_lib/session.js';
import {
  LINKED_EVENT_TYPES,
  MAX_LINKED_EVENTS_PER_GROUP,
  isMissingLinkedEventsRelationError,
  loadMemberGroupLinkedAgendas,
  loadMemberGroupLinkedEvents,
} from '../_lib/memberGroupLinkedEvents.js';
import { isValidUuid } from '../../shared/uuid.js';

function isAssignmentActive(assignment, nowMs) {
  if (!assignment) return false;
  if (!assignment.expires_at) return true;
  const expiry = new Date(assignment.expires_at).getTime();
  return Number.isFinite(expiry) && expiry > nowMs;
}

function validatePutPayload(body) {
  if (!body || typeof body !== 'object') {
    return { error: 'Request body must be an object.' };
  }
  const groupId = body.groupId || body.group_id;
  if (typeof groupId !== 'string' || !isValidUuid(groupId)) {
    return { error: 'A valid groupId is required.' };
  }
  if (!Array.isArray(body.items)) {
    return { error: 'items must be an array.' };
  }
  if (body.items.length > MAX_LINKED_EVENTS_PER_GROUP) {
    return { error: `A group may link at most ${MAX_LINKED_EVENTS_PER_GROUP} events.` };
  }

  const seen = new Set();
  const normalized = [];
  for (let i = 0; i < body.items.length; i += 1) {
    const raw = body.items[i];
    if (!raw || typeof raw !== 'object') {
      return { error: `items[${i}] must be an object.` };
    }
    const eventType = raw.eventType ?? raw.event_type;
    const eventId = raw.eventId ?? raw.event_id;
    if (!LINKED_EVENT_TYPES.has(eventType)) {
      return { error: `items[${i}].eventType must be "standard" or "complex".` };
    }
    if (typeof eventId !== 'string' || !isValidUuid(eventId)) {
      return { error: `items[${i}].eventId must be a valid UUID.` };
    }
    const dedupeKey = `${eventType}:${eventId}`;
    if (seen.has(dedupeKey)) {
      return { error: `Duplicate linked event in request: ${eventType} ${eventId}.` };
    }
    seen.add(dedupeKey);

    const showAgenda = raw.showAgenda ?? raw.show_agenda ?? true;
    const includeSponsors = raw.includeSponsors ?? raw.include_sponsors ?? true;
    if (typeof showAgenda !== 'boolean' || typeof includeSponsors !== 'boolean') {
      return { error: `items[${i}] showAgenda and includeSponsors must be booleans.` };
    }

    normalized.push({
      event_type: eventType,
      event_id: eventId,
      show_agenda: showAgenda,
      include_sponsors: includeSponsors,
      display_order: i,
    });
  }

  return { groupId, items: normalized };
}

export function createMemberGroupLinkedEventsHandler({
  db = supabase,
  getTenantContextFn = getTenantContext,
  hasAdminAccessFn = hasAdminAccess,
  getSessionMemberFn = getSessionMember,
  now = () => Date.now(),
} = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');
    if (!['GET', 'PUT'].includes(req.method)) {
      res.setHeader('Allow', 'GET, PUT');
      return res.status(405).json({ error: 'Method not allowed' });
    }
    if (!db) {
      return res.status(503).json({ error: 'Service unavailable.' });
    }

    try {
      const tenantCtx = await getTenantContextFn(req);
      if (!tenantCtx?.isAuthenticated || !tenantCtx?.tenantId) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      if (tenantCtx.tenantMismatch) {
        return res.status(409).json({
          error: 'Your browser session has switched to a different organisation. Reload this tab to continue.',
          code: 'TENANT_CONTEXT_CHANGED',
        });
      }

      const isAdmin = await hasAdminAccessFn(tenantCtx);

      if (req.method === 'PUT') {
        if (!isAdmin) {
          return res.status(403).json({
            error: 'Portal administrator access required to manage linked events.',
          });
        }

        const parsed = validatePutPayload(req.body);
        if (parsed.error) {
          return res.status(400).json({ error: parsed.error });
        }

        const { groupId, items } = parsed;
        const { data: group, error: groupError } = await db
          .from('member_group')
          .select('id')
          .eq('tenant_id', tenantCtx.tenantId)
          .eq('id', groupId)
          .maybeSingle();

        if (groupError) throw groupError;
        if (!group) {
          return res.status(404).json({ error: 'Group not found.' });
        }

        // Verify all target events exist in this tenant before mutating.
        const standardIds = items.filter((i) => i.event_type === 'standard').map((i) => i.event_id);
        const complexIds = items.filter((i) => i.event_type === 'complex').map((i) => i.event_id);

        const [standardRows, complexRows] = await Promise.all([
          standardIds.length > 0
            ? db.from('event').select('id').eq('tenant_id', tenantCtx.tenantId).in('id', standardIds)
            : Promise.resolve({ data: [], error: null }),
          complexIds.length > 0
            ? db.from('complex_event').select('id').eq('tenant_id', tenantCtx.tenantId).in('id', complexIds)
            : Promise.resolve({ data: [], error: null }),
        ]);
        if (standardRows.error) throw standardRows.error;
        if (complexRows.error) throw complexRows.error;

        const validStandard = new Set((standardRows.data || []).map((r) => r.id));
        const validComplex = new Set((complexRows.data || []).map((r) => r.id));
        for (const item of items) {
          const valid = item.event_type === 'complex'
            ? validComplex.has(item.event_id)
            : validStandard.has(item.event_id);
          if (!valid) {
            return res.status(400).json({
              error: `Selected ${item.event_type} event "${item.event_id}" does not exist in this organisation.`,
            });
          }
        }

        const { error: deleteError } = await db
          .from('member_group_linked_event')
          .delete()
          .eq('tenant_id', tenantCtx.tenantId)
          .eq('group_id', group.id);
        if (deleteError) {
          if (isMissingLinkedEventsRelationError(deleteError)) {
            return res.status(503).json({
              error: 'Linked events storage is not yet installed. Run the linked events migration first.',
              code: 'LINKED_EVENTS_SETUP_REQUIRED',
            });
          }
          throw deleteError;
        }

        if (items.length > 0) {
          const { error: insertError } = await db
            .from('member_group_linked_event')
            .insert(items.map((item) => ({
              tenant_id: tenantCtx.tenantId,
              group_id: group.id,
              ...item,
            })));
          if (insertError) throw insertError;
        }

        const saved = await loadMemberGroupLinkedEvents(db, tenantCtx.tenantId, group.id, {
          publishedOnly: false,
        });
        return res.status(200).json({ items: saved });
      }

      // GET: read linked events or resolved agendas for a visible group.
      const groupId = req.query?.groupId || req.query?.group_id;
      if (typeof groupId !== 'string' || !isValidUuid(groupId)) {
        return res.status(400).json({ error: 'A valid groupId is required.' });
      }

      const { data: group, error: groupError } = await db
        .from('member_group')
        .select('id,is_active,allow_self_join')
        .eq('tenant_id', tenantCtx.tenantId)
        .eq('id', groupId)
        .maybeSingle();

      if (groupError) throw groupError;
      if (!group) {
        return res.status(404).json({ error: 'Group not found.' });
      }

      let isMemberOrGroupAdmin = isAdmin;
      if (!isAdmin) {
        let activeAssignments = [];
        if (tenantCtx.memberId) {
          const { data: memberAssignments, error: assignError } = await db
            .from('member_group_assignment')
            .select('id,is_group_admin,expires_at')
            .eq('tenant_id', tenantCtx.tenantId)
            .eq('group_id', group.id)
            .eq('member_id', tenantCtx.memberId);

          if (assignError) throw assignError;
          const nowMs = now();
          activeAssignments = (memberAssignments || []).filter((a) => isAssignmentActive(a, nowMs));
        }

        const isGroupAdmin = activeAssignments.some((a) => a.is_group_admin === true);
        if (group.is_active === false && !isGroupAdmin) {
          return res.status(404).json({ error: 'Group not found.' });
        }
        if (group.allow_self_join !== true && activeAssignments.length === 0) {
          return res.status(404).json({ error: 'Group not found.' });
        }
        isMemberOrGroupAdmin = activeAssignments.length > 0;
      }

      const action = req.query?.action || 'list';
      if (action === 'agenda') {
        if (!isMemberOrGroupAdmin) {
          const links = await loadMemberGroupLinkedEvents(db, tenantCtx.tenantId, group.id, {
            publishedOnly: true,
          });
          const hasAgendaLinks = links.some((l) => l.showAgenda);
          return res.status(200).json({ locked: hasAgendaLinks, agendas: [] });
        }
        const eventId = req.query?.eventId || req.query?.event_id || null;
        const eventType = req.query?.eventType || req.query?.event_type || null;
        if (eventId && (typeof eventId !== 'string' || !isValidUuid(eventId))) {
          return res.status(400).json({ error: 'eventId must be a valid UUID.' });
        }
        if (eventType && !LINKED_EVENT_TYPES.has(eventType)) {
          return res.status(400).json({ error: 'eventType must be "standard" or "complex".' });
        }
        const viewerMember = tenantCtx.memberId
          ? await getSessionMemberFn(req).catch(() => null)
          : null;
        const agendas = await loadMemberGroupLinkedAgendas(db, tenantCtx.tenantId, group.id, {
          eventId,
          eventType,
          viewerMember,
          isGuest: false,
        });
        return res.status(200).json({ locked: false, agendas });
      }

      const items = await loadMemberGroupLinkedEvents(db, tenantCtx.tenantId, group.id, {
        publishedOnly: !isAdmin,
      });
      return res.status(200).json({ items });
    } catch (error) {
      console.error('[Member group linked events]', error?.message || error);
      return res.status(503).json({ error: 'Unable to load or save linked events. Please try again.' });
    }
  };
}

const packageHandler = createMemberGroupLinkedEventsHandler();

export default packageGated(packageHandler);
