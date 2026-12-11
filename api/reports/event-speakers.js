import { supabase } from '../_lib/database.js';
import { getTenantContext, hasAdminAccess, hasFeatureAccess } from '../_lib/tenantContext.js';
import { readAllReportRows, readReportIds } from './event-registration-report.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

function validEmail(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= 254 && EMAIL_RE.test(trimmed) ? trimmed : null;
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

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

export function createEventSpeakersReportHandler(deps = {}) {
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
      if (ctx.tenantMismatch) return res.status(409).json({ error: 'Tenant context changed. Reload this page.' });
      if (!(await adminAccess(ctx))
        || (ctx.roleId && !(await featureAccess(ctx.roleId, 'events.event-report', ctx.memberExcludedFeatures)))) {
        return res.status(403).json({ error: 'You do not have access to the Event Registration Report' });
      }

      const { tenantId } = ctx;
      const eventId = typeof req.query?.eventId === 'string' && req.query.eventId.trim() ? req.query.eventId.trim() : null;
      if (eventId && !UUID.test(eventId)) return res.status(400).json({ error: 'Valid eventId required' });
      const eventName = typeof req.query?.eventName === 'string' ? req.query.eventName.trim() : '';
      const eventDateFrom = parseEventDateBound(req.query?.eventDateFrom);
      const eventDateTo = parseEventDateBound(req.query?.eventDateTo);
      const nameFilter = typeof req.query?.name === 'string' ? req.query.name.trim().toLowerCase() : '';
      const emailFilter = typeof req.query?.email === 'string' ? req.query.email.trim().toLowerCase() : '';

      const [stdEventsRes, complexEventsRes] = await Promise.all([
        readAllReportRows(
          db.from('event')
            .select('id, title, start_date, end_date, is_training, speaker_ids, speaker_award_config')
            .eq('tenant_id', tenantId)
            .order('start_date', { ascending: false })
            .order('id', { ascending: true })
        ),
        readAllReportRows(
          db.from('complex_event')
            .select('id, title, start_date, end_date, speaker_ids, speaker_award_config')
            .eq('tenant_id', tenantId)
            .order('start_date', { ascending: false })
            .order('id', { ascending: true })
        ),
      ]);
      if (stdEventsRes.error) throw stdEventsRes.error;
      if (complexEventsRes.error) throw complexEventsRes.error;

      const filterOpts = { eventId, eventName, eventDateFrom, eventDateTo };
      const stdEvents = (stdEventsRes.data || []).filter(e => eventMatchesFilters(e, filterOpts));
      const complexEvents = (complexEventsRes.data || []).filter(e => eventMatchesFilters(e, filterOpts));

      const stdIds = stdEvents.map(e => e.id);
      const complexIds = complexEvents.map(e => e.id);
      if (!stdIds.length && !complexIds.length) {
        return res.status(200).json({ speakers: [], delivery_audit_available: true });
      }

      const [agendaRes, sessionsRes, stdGrantsRes, complexGrantsRes, stdRecRes, complexRecRes] = await Promise.all([
        stdIds.length
          ? readReportIds(stdIds, ids =>
              db.from('event_agenda_item')
                .select('id, event_id, description, start_date, end_date, speaker_ids, speaker_award_config')
                .eq('tenant_id', tenantId)
                .in('event_id', ids)
                .order('id', { ascending: true })
            )
          : { data: [], error: null },
        complexIds.length
          ? readReportIds(complexIds, ids =>
              db.from('complex_event_session')
                .select('id, complex_event_id, title, speaker_ids')
                .eq('tenant_id', tenantId)
                .in('complex_event_id', ids)
                .order('id', { ascending: true })
            )
          : { data: [], error: null },
        stdIds.length
          ? readReportIds(stdIds, ids =>
              db.from('speaker_award_grant')
                .select('id, event_type, event_id, agenda_item_id, agenda_snapshot, speaker_id, speaker_name, member_id, organization_id, status, voucher_id, voucher_value, badge_id, member_badge_id, detail, created_at, lifecycle_version, badge_state, voucher_state, badge_issued_at, voucher_issued_at, badge_error, voucher_error, notified_at, member_notified_at, org_notified_at, badge_notified_at, voucher_notified_at')
                .eq('tenant_id', tenantId)
                .eq('event_type', 'event')
                .in('event_id', ids)
                .order('id', { ascending: true })
            )
          : { data: [], error: null },
        complexIds.length
          ? readReportIds(complexIds, ids =>
              db.from('speaker_award_grant')
                .select('id, event_type, event_id, agenda_item_id, agenda_snapshot, speaker_id, speaker_name, member_id, organization_id, status, voucher_id, voucher_value, badge_id, member_badge_id, detail, created_at, lifecycle_version, badge_state, voucher_state, badge_issued_at, voucher_issued_at, badge_error, voucher_error, notified_at, member_notified_at, org_notified_at, badge_notified_at, voucher_notified_at')
                .eq('tenant_id', tenantId)
                .eq('event_type', 'complex_event')
                .in('event_id', ids)
                .order('id', { ascending: true })
            )
          : { data: [], error: null },
        stdIds.length
          ? readReportIds(stdIds, ids =>
              db.from('speaker_recognition')
                .select('id, event_type, event_id, agenda_item_id, speaker_id, member_id, grant_id, badge_id, status, certificate_status, certificate_template_id, issued_at, error, snapshot, created_at')
                .eq('tenant_id', tenantId)
                .eq('event_type', 'event')
                .in('event_id', ids)
                .order('id', { ascending: true })
            )
          : { data: [], error: null },
        complexIds.length
          ? readReportIds(complexIds, ids =>
              db.from('speaker_recognition')
                .select('id, event_type, event_id, agenda_item_id, speaker_id, member_id, grant_id, badge_id, status, certificate_status, certificate_template_id, issued_at, error, snapshot, created_at')
                .eq('tenant_id', tenantId)
                .eq('event_type', 'complex_event')
                .in('event_id', ids)
                .order('id', { ascending: true })
            )
          : { data: [], error: null },
      ]);
      for (const r of [agendaRes, sessionsRes, stdGrantsRes, complexGrantsRes, stdRecRes, complexRecRes]) {
        if (r.error) throw r.error;
      }

      const eventByKey = new Map();
      for (const e of stdEvents) eventByKey.set(`event:${e.id}`, { ...e, event_type: 'event' });
      for (const e of complexEvents) eventByKey.set(`complex_event:${e.id}`, { ...e, event_type: 'complex_event' });

      const agendaById = new Map();
      for (const a of agendaRes.data || []) agendaById.set(a.id, a);

      // Build unified speaker-scope entries keyed by event_type:event_id:agenda_item_id:speaker_id
      const entries = new Map();
      const ensureEntry = ({ eventType, eventId: eId, agendaItemId = null, speakerId }) => {
        if (!speakerId || !UUID.test(speakerId)) return null;
        const key = `${eventType}:${eId}:${agendaItemId || 'event'}:${speakerId}`;
        if (!entries.has(key)) {
          const ev = eventByKey.get(`${eventType}:${eId}`);
          const agenda = agendaItemId ? agendaById.get(agendaItemId) : null;
          entries.set(key, {
            key,
            event_type: eventType,
            event_id: eId,
            event_title: ev?.title || 'Event',
            event_start_date: ev?.start_date || null,
            is_training: Boolean(ev?.is_training),
            agenda_item_id: agendaItemId || null,
            agenda_description: agenda?.description || null,
            speaker_id: speakerId,
            grant: null,
            recognition: null,
            has_award_config: Boolean(
              (agenda?.speaker_award_config?.enabled) || (!ev?.is_training && ev?.speaker_award_config?.enabled)
            ),
          });
        }
        return entries.get(key);
      };

      for (const e of stdEvents) {
        if (!e.is_training) {
          for (const sid of asArray(e.speaker_ids)) {
            ensureEntry({ eventType: 'event', eventId: e.id, agendaItemId: null, speakerId: sid });
          }
        }
      }
      for (const a of agendaRes.data || []) {
        const ev = eventByKey.get(`event:${a.event_id}`);
        if (!ev) continue;
        for (const sid of asArray(a.speaker_ids)) {
          ensureEntry({
            eventType: 'event',
            eventId: a.event_id,
            agendaItemId: ev.is_training ? a.id : null,
            speakerId: sid,
          });
        }
      }
      for (const e of complexEvents) {
        for (const sid of asArray(e.speaker_ids)) {
          ensureEntry({ eventType: 'complex_event', eventId: e.id, agendaItemId: null, speakerId: sid });
        }
      }
      for (const s of sessionsRes.data || []) {
        for (const sid of asArray(s.speaker_ids)) {
          ensureEntry({ eventType: 'complex_event', eventId: s.complex_event_id, agendaItemId: null, speakerId: sid });
        }
      }

      const allGrants = [...(stdGrantsRes.data || []), ...(complexGrantsRes.data || [])];
      for (const g of allGrants) {
        const entry = ensureEntry({
          eventType: g.event_type,
          eventId: g.event_id,
          agendaItemId: g.agenda_item_id || null,
          speakerId: g.speaker_id,
        });
        if (entry) {
          entry.grant = g;
          if (!entry.agenda_description && g.agenda_snapshot?.description) {
            entry.agenda_description = g.agenda_snapshot.description;
          }
        }
      }

      const allRecognitions = [...(stdRecRes.data || []), ...(complexRecRes.data || [])];
      for (const rec of allRecognitions) {
        const entry = ensureEntry({
          eventType: rec.event_type,
          eventId: rec.event_id,
          agendaItemId: rec.agenda_item_id || null,
          speakerId: rec.speaker_id,
        });
        if (entry) {
          entry.recognition = rec;
          if (!entry.agenda_description && rec.snapshot?.agenda_description) {
            entry.agenda_description = rec.snapshot.agenda_description;
          }
        }
      }

      const speakerIds = [...new Set([...entries.values()].map(e => e.speaker_id))];
      const badgeIds = [...new Set([
        ...allGrants.map(g => g.badge_id),
        ...allRecognitions.map(r => r.badge_id),
      ].filter(Boolean))];
      const recognitionIds = allRecognitions.map(r => r.id);

      const [speakersRes, badgesRes] = await Promise.all([
        speakerIds.length
          ? readReportIds(speakerIds, ids =>
              db.from('speaker')
                .select('id, full_name, email, organization, member_id')
                .eq('tenant_id', tenantId)
                .in('id', ids)
                .order('id', { ascending: true })
            )
          : { data: [], error: null },
        badgeIds.length
          ? readReportIds(badgeIds, ids =>
              db.from('badge')
                .select('id, name')
                .eq('tenant_id', tenantId)
                .in('id', ids)
                .order('id', { ascending: true })
            )
          : { data: [], error: null },
      ]);
      if (speakersRes.error) throw speakersRes.error;
      if (badgesRes.error) throw badgesRes.error;

      const speakerById = new Map((speakersRes.data || []).map(s => [s.id, s]));
      const badgeById = new Map((badgesRes.data || []).map(b => [b.id, b.name]));

      const memberIds = [...new Set([
        ...(speakersRes.data || []).map(s => s.member_id),
        ...allGrants.map(g => g.member_id),
        ...allRecognitions.map(r => r.member_id),
      ].filter(Boolean))];

      const membersRes = memberIds.length
        ? await readReportIds(memberIds, ids =>
            db.from('member')
              .select('id, first_name, last_name, email')
              .eq('tenant_id', tenantId)
              .in('id', ids)
              .order('id', { ascending: true })
          )
        : { data: [], error: null };
      if (membersRes.error) throw membersRes.error;
      const memberById = new Map((membersRes.data || []).map(m => [m.id, m]));

      let deliveryAuditAvailable = true;
      const latestDeliveryByRec = new Map();
      if (recognitionIds.length) {
        const delivRes = await readReportIds(recognitionIds, ids =>
          db.from('speaker_certificate_delivery')
            .select('id, recognition_id, status, recipient, created_at, updated_at, error, provider_message_id')
            .eq('tenant_id', tenantId)
            .eq('purpose', 'speaker')
            .in('recognition_id', ids)
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
        );
        if (delivRes.error) {
          if (['42P01', 'PGRST205'].includes(delivRes.error.code)) {
            deliveryAuditAvailable = false;
          } else {
            throw delivRes.error;
          }
        } else {
          for (const row of delivRes.data || []) {
            if (!latestDeliveryByRec.has(row.recognition_id)) {
              latestDeliveryByRec.set(row.recognition_id, {
                id: row.id,
                status: row.status,
                recipient: row.recipient,
                created_at: row.created_at,
                updated_at: row.updated_at,
                error: row.error || null,
                provider_message_id: row.provider_message_id || null,
              });
            }
          }
        }
      }

      const rows = [];
      for (const entry of entries.values()) {
        const sp = speakerById.get(entry.speaker_id);
        const memberId = sp?.member_id || entry.grant?.member_id || entry.recognition?.member_id || null;
        const member = memberId ? memberById.get(memberId) : null;
        const speakerName = sp?.full_name
          || entry.grant?.speaker_name
          || entry.recognition?.snapshot?.speaker_name
          || (member ? `${member.first_name || ''} ${member.last_name || ''}`.trim() : '')
          || 'Speaker';
        const speakerEmail = sp?.email || entry.recognition?.snapshot?.speaker_email || null;
        const memberEmail = member?.email || null;
        const recipientEmail = validEmail(speakerEmail) || validEmail(memberEmail) || null;
        const organization = sp?.organization || entry.recognition?.snapshot?.organization || null;

        if (nameFilter) {
          const hay = `${speakerName} ${organization || ''} ${entry.event_title} ${entry.agenda_description || ''}`.toLowerCase();
          if (!hay.includes(nameFilter)) continue;
        }
        if (emailFilter) {
          const hay = `${speakerEmail || ''} ${memberEmail || ''}`.toLowerCase();
          if (!hay.includes(emailFilter)) continue;
        }

        const g = entry.grant;
        const rec = entry.recognition;
        const badgeName = badgeById.get(g?.badge_id || rec?.badge_id) || null;
        const hasIssuedGrantReward = Boolean(g && (g.voucher_id || g.member_badge_id));

        rows.push({
          key: entry.key,
          event_type: entry.event_type,
          event_id: entry.event_id,
          event_title: entry.event_title,
          event_start_date: entry.event_start_date,
          is_training: entry.is_training,
          agenda_item_id: entry.agenda_item_id,
          agenda_description: entry.agenda_description,
          speaker_id: entry.speaker_id,
          speaker_name: speakerName,
          speaker_email: speakerEmail,
          organization,
          member_id: memberId,
          member_name: member ? `${member.first_name || ''} ${member.last_name || ''}`.trim() : null,
          member_email: memberEmail,
          recipient_email: recipientEmail,
          has_award_config: entry.has_award_config,
          grant: g ? {
            id: g.id,
            status: g.status,
            badge_id: g.badge_id || null,
            badge_name: badgeName,
            badge_state: g.badge_state || null,
            member_badge_id: g.member_badge_id || null,
            voucher_id: g.voucher_id || null,
            voucher_value: g.voucher_value ?? null,
            voucher_state: g.voucher_state || null,
            notified_at: g.notified_at || g.badge_notified_at || g.voucher_notified_at || null,
            detail: g.detail || null,
            badge_error: g.badge_error || null,
            voucher_error: g.voucher_error || null,
          } : null,
          recognition: rec ? {
            id: rec.id,
            status: rec.status,
            certificate_status: rec.certificate_status,
            certificate_template_id: rec.certificate_template_id || null,
            template_name: rec.snapshot?.template?.name || null,
            badge_name: badgeName,
            issued_at: rec.issued_at || null,
            error: rec.error || null,
          } : null,
          latest_certificate_delivery: rec ? (latestDeliveryByRec.get(rec.id) || null) : null,
          can_resend_award_email: hasIssuedGrantReward && Boolean(memberId && validEmail(memberEmail)),
        });
      }

      rows.sort((a, b) => {
        const da = a.event_start_date || '';
        const dbDate = b.event_start_date || '';
        if (da !== dbDate) return dbDate.localeCompare(da);
        return (a.speaker_name || '').localeCompare(b.speaker_name || '');
      });

      return res.status(200).json({
        speakers: rows,
        delivery_audit_available: deliveryAuditAvailable,
      });
    } catch (err) {
      console.error('[reports/event-speakers]', err?.message || err);
      return res.status(500).json({ error: 'Failed to load event speakers' });
    }
  };
}

export default createEventSpeakersReportHandler();
