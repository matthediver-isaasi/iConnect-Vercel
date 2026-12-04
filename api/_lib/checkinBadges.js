// Shared web/mobile badge lifecycle. Never calls markCheckin or creates members.
import { supabase as defaultDb } from './database.js';
import { authorizeGroupAdminEventAction } from './groupAdminEventWrite.js';
import { hasFeatureAccess } from './tenantContext.js';
import { getActorLabel } from './checkinService.js';
import { isResourceExcluded } from './roleVisibility.js';
import { requiredBadgeFields } from '../../shared/badgeRenderer/index.js';
import {
  PrintError, UUID, JOB_COLUMNS, actorLabel, assertStationForEvent, eventTypeOf, isNotInstalled,
  loadSettings, loadStationRow, loadTemplateForPrint, presentJobAdmin, printDbError, stationTemplateId,
} from './printStations.js';
import { enqueueOperationBadge, fingerprint, previewOperationBadge } from './badgeOperationPrint.js';

export const BADGE_ACTIONS = new Set(['badge-capabilities', 'badge-details', 'badge-form', 'badge-manual-list',
  'badge-history', 'badge-save', 'badge-manual-create', 'badge-preview', 'badge-print']);
const READ = new Set(['badge-capabilities', 'badge-details', 'badge-form', 'badge-manual-list', 'badge-history']);
export const BADGE_LABELS = { first_name: 'First name', last_name: 'Last name', job_title: 'Job title',
  organisation: 'Organisation', 'registration.designation': 'Designation' };
const CORE = ['first_name', 'last_name', 'job_title', 'organisation'];
const kinds = new Set(['booking', 'complex_event_booking', 'manual_badge']);
const unavailable = () => new PrintError(503, 'Attendee badge editing is not installed yet.', 'BADGES_NOT_INSTALLED');

function scopeOf(source) {
  if (!eventTypeOf(source.eventType) || !UUID.test(String(source.eventId || ''))) throw new PrintError(400, 'Choose an event');
  return { eventType: source.eventType, eventId: source.eventId };
}
function targetOf(source, scope) {
  if (!kinds.has(source.kind) || !UUID.test(String(source.id || ''))
    || source.kind === 'booking' && scope.eventType !== 'simple'
    || source.kind === 'complex_event_booking' && scope.eventType !== 'complex') throw new PrintError(400, 'Choose a badge');
  return { kind: source.kind, id: source.id };
}
function requestId(body) {
  if (!UUID.test(String(body.requestId || ''))) throw new PrintError(400, 'A UUID requestId is required');
  return body.requestId;
}
export function validateBadgeFields(input, manual = false) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new PrintError(400, 'fields must be an object');
  const allowed = manual ? Object.keys(BADGE_LABELS) : CORE;
  const result = {};
  for (const [key, value] of Object.entries(input)) {
    if (!allowed.includes(key)) throw new PrintError(400, `Unsupported badge field: ${key}`);
    if (typeof value !== 'string' || value.length > 200) throw new PrintError(400, 'Badge fields must be text of up to 200 characters');
    result[key] = value.replace(/\s+/g, ' ').trim();
  }
  return result;
}
export function presentBadgeDetail(raw, crmAllowed) {
  const { memberId, ...crm } = raw.crm || {};
  const canNames = crm.state !== 'ambiguous' && (crm.state !== 'linked' || crmAllowed);
  return { ...raw, crm: { ...crm, syncAllowed: crm.state === 'linked' && crmAllowed },
    editable: Object.fromEntries((raw.kind === 'manual_badge' ? Object.keys(BADGE_LABELS) : CORE)
      .map(key => [key, key === 'organisation' || raw.kind === 'manual_badge' || canNames])) };
}
async function rpc(db, name, args) {
  const { data, error } = await db.rpc(name, args);
  if (error) {
    if (isNotInstalled(error)) throw unavailable();
    throw printDbError(error);
  }
  return data;
}
async function snapshot(db, context, scope, target) {
  const raw = await rpc(db, 'event_badge_snapshot', { p_tenant: context.tenantId, p_kind: target.kind, p_id: target.id });
  if (raw.eventId !== scope.eventId || raw.eventType !== scope.eventType) throw new PrintError(404, 'Badge not found');
  return raw;
}
async function crmWriteAllowed(db, context) {
  if (context.tenantUserId) return true;
  if (!context.roleId) return false;
  const { data: role, error } = await db.from('role').select('excluded_features')
    .eq('tenant_id', context.tenantId).eq('id', context.roleId).maybeSingle();
  if (error || !role) return false;
  const exclusions = [...(role.excluded_features || []), ...(context.memberExcludedFeatures || [])];
  return ['crm.members', 'admin.member-role-assignment', 'admin.member-role-assignment.edit-members']
    .every(key => !isResourceExcluded(exclusions, key));
}
async function formFor(db, context, scope, source) {
  const station = await loadStationRow(db, context.tenantId, source.printStationId);
  assertStationForEvent(station, scope.eventType, scope.eventId);
  const settings = await loadSettings(db, context.tenantId, scope.eventType, scope.eventId);
  const loaded = await loadTemplateForPrint(db, context.tenantId, stationTemplateId(station, settings));
  const used = requiredBadgeFields(loaded.definition);
  const keys = [...new Set([...CORE, ...used])];
  return { template: { id: loaded.template.id, name: loaded.template.name, version: loaded.version },
    fields: keys.map(key => ({ key, label: BADGE_LABELS[key] || key.replaceAll('_', ' '),
      editable: Object.hasOwn(BADGE_LABELS, key), required: false })),
    notes: ['Enter at least one name. Manual badges are not registrations and have no admission QR code.',
      'Membership, speaker and ticket-derived fields are not editable.'] };
}
const childRequest = id => {
  const h = fingerprint({ savePrint: id });
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

export function createCheckinBadges(deps = {}) {
  return async function handleBadge(action, req, res, context) {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Vary', 'Cookie, Authorization');
    const db = deps.db || defaultDb;
    try {
      if (!BADGE_ACTIONS.has(action)) throw new PrintError(404, 'Unknown badge action');
      if (req.method !== (READ.has(action) ? 'GET' : 'POST')) throw new PrintError(405, 'Method not allowed');
      const body = req.method === 'GET' ? req.query || {} : req.body || {};
      const scope = scopeOf(body);
      // The check-in endpoint has already checked its outer staff permission.
      // Event-management scope is rechecked for every read/write, including
      // audit data and idempotent recovery.
      const manage = await (deps.authorizeEvent || authorizeGroupAdminEventAction)({
        eventId: scope.eventId, eventTable: scope.eventType === 'simple' ? 'event' : 'complex_event',
        tenantCtx: context, req,
      });
      if (!manage.ok && action !== 'badge-capabilities') throw new PrintError(manage.status || 403, manage.error || 'Event management access required');
      // Also respect explicit event feature/member exclusions for tenant admins.
      const featureAllowed = context.tenantUserId || await (deps.hasFeatureAccess || hasFeatureAccess)(
        context.roleId, 'events.event-checkin', context.memberExcludedFeatures || []);
      if (!featureAllowed) throw new PrintError(403, 'Event check-in access required');
      const { data: ready, error: readinessError } = await db.rpc('event_badge_ready');
      if (readinessError && !isNotInstalled(readinessError)) throw printDbError(readinessError);
      if (action === 'badge-capabilities') return res.status(200).json({ data: {
        attendeeBadgesV1: ready === true && !readinessError, canManage: !!manage.ok,
        ...(!manage.ok ? { reason: manage.error || 'Event management access required' } : {}),
      } });
      if (ready !== true || readinessError) throw unavailable();
      const canCrm = await (deps.crmWriteAllowed || crmWriteAllowed)(db, context);
      const decorate = raw => presentBadgeDetail(raw, canCrm);
      if (action === 'badge-form') return res.status(200).json({ data: await formFor(db, context, scope, body) });
      if (action === 'badge-manual-list') {
        const limit = Math.min(100, Math.max(1, Math.floor(Number(body.limit) || 25)));
        let query = db.from('event_badge_record').select('subject_id').eq('tenant_id', context.tenantId)
          .eq('event_type', scope.eventType).eq('event_id', scope.eventId).eq('kind', 'manual_badge');
        if (body.before) {
          if (!UUID.test(String(body.before))) throw new PrintError(400, 'Invalid list cursor');
          query = query.lt('id', body.before);
        }
        const { data, error } = await query.order('id', { ascending: false }).limit(limit);
        if (error) throw printDbError(error);
        const badges = await Promise.all((data || []).map(r => snapshot(db, context, scope, { kind: 'manual_badge', id: r.subject_id }).then(decorate)));
        return res.status(200).json({ data: { badges, nextBefore: badges.length === limit ? badges.at(-1).id : null } });
      }
      if (action === 'badge-manual-create') {
        requestId(body);
        const fields = validateBadgeFields(body.fields, true);
        const form = await formFor(db, context, scope, body);
        const writable = new Set(form.fields.filter(f => f.editable).map(f => f.key));
        if (Object.keys(fields).some(k => !writable.has(k))) throw new PrintError(400, 'Field is not supported by this badge form');
        const result = await rpc(db, 'event_badge_save', {
          p_tenant: context.tenantId, p_event_type: scope.eventType, p_event: scope.eventId, p_kind: 'manual_badge', p_id: null,
          p_version: null, p_fields: fields, p_request: body.requestId, p_fingerprint: fingerprint(body),
          p_actor: getActorLabel(context) || actorLabel(context), p_can_crm: false, p_create: true,
        });
        return res.status(200).json({ data: { ...result, badge: decorate(result.badge), print: { outcome: 'not_requested' } } });
      }
      const target = targetOf(body, scope);
      const raw = await snapshot(db, context, scope, target);
      if (action === 'badge-details') return res.status(200).json({ data: decorate(raw) });
      if (action === 'badge-history') {
        let history = db.from('print_audit_log').select('id, action, actor, details, created_at')
          .eq('tenant_id', context.tenantId).eq('event_type', scope.eventType).eq('event_id', scope.eventId)
          .eq('details->>kind', target.kind).eq('details->>subject_id', target.id);
        if (body.before) {
          if (!/^\d{1,18}$/.test(String(body.before))) throw new PrintError(400, 'Invalid history cursor');
          history = history.lt('id', body.before);
        }
        let jobQuery = db.from('print_job').select(JOB_COLUMNS).eq('tenant_id', context.tenantId)
          .eq('event_type', scope.eventType).eq('event_id', scope.eventId).eq('attendee_kind', target.kind).eq('attendee_id', target.id);
        if (body.jobBefore) {
          if (!/^\d{1,18}$/.test(String(body.jobBefore))) throw new PrintError(400, 'Invalid print history cursor');
          jobQuery = jobQuery.lt('job_number', body.jobBefore);
        }
        const [{ data: entries, error }, { data: jobs, error: jobError }] = await Promise.all([
          history.order('id', { ascending: false }).limit(50),
          jobQuery.order('job_number', { ascending: false }).limit(100),
        ]);
        if (error || jobError) throw printDbError(error || jobError);
        return res.status(200).json({ data: { entries, jobs: (jobs || []).map(j => presentJobAdmin(j)),
          nextBefore: entries?.length === 50 ? entries.at(-1).id : null,
          nextJobBefore: jobs?.length === 100 ? jobs.at(-1).job_number : null } });
      }
      const options = { db, context, detail: raw, body, req, env: deps.env, render: deps.render,
        actor: getActorLabel(context) || actorLabel(context) };
      if (action === 'badge-preview') return res.status(200).json({ data: await previewOperationBadge(options) });
      if (action === 'badge-print') return res.status(200).json({ data: await enqueueOperationBadge({
        ...options, requestId: requestId(body), requestFingerprint: fingerprint(body),
      }) });
      if (action === 'badge-save') {
        requestId(body);
        if (typeof body.version !== 'string' || body.version.length > 100) throw new PrintError(400, 'A badge version is required');
        const fields = validateBadgeFields(body.fields, target.kind === 'manual_badge');
        const result = await rpc(db, 'event_badge_save', {
          p_tenant: context.tenantId, p_event_type: scope.eventType, p_event: scope.eventId, p_kind: target.kind, p_id: target.id,
          p_version: body.version, p_fields: fields, p_request: body.requestId, p_fingerprint: fingerprint(body),
          p_actor: options.actor, p_can_crm: canCrm, p_create: false,
        });
        let print = { outcome: 'not_requested' };
        if (body.printAfterSave === true) {
          try {
            const fresh = await snapshot(db, context, scope, target);
            const queued = await enqueueOperationBadge({ ...options, detail: fresh, afterSave: true, savedVersion: result.badge.version,
              body: { ...body, mode: 'current', jobId: undefined }, requestId: childRequest(body.requestId),
              requestFingerprint: fingerprint({ saveRequest: body.requestId, savedVersion: result.badge.version }) });
            print = { outcome: 'queued', job: queued.job };
          } catch (error) { print = { outcome: 'error', message: printDbError(error).message }; }
        }
        return res.status(200).json({ data: { ...result, badge: decorate(result.badge), print } });
      }
      throw new PrintError(404, 'Unknown badge action');
    } catch (error) {
      let known = printDbError(error);
      if (error?.code === '42501') known = new PrintError(403, error.message);
      if (['BADGE_VERSION_CONFLICT', 'BADGE_PREVIEW_STALE', 'IDEMPOTENCY_CONFLICT'].includes(error?.message))
        known = new PrintError(409, error.message, error.message);
      return res.status(known.status).json({ error: known.message, ...(known.code ? { code: known.code } : {}) });
    }
  };
}
