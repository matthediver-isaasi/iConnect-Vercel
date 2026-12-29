import { packageGated } from '../_lib/packageGate.js';
import { supabase } from '../_lib/database.js';
import { sortEngagementMembers, orderEngagementCategory } from '../_lib/organisationEngagementOrdering.js';
import { getTenantContext, hasAdminAccess } from '../_lib/tenantContext.js';
import { requireCrmListAccess } from '../_lib/crmListAccess.js';
import { loadOrganisationCommunications } from '../_lib/organisationCommunications.js';
import {
  engagementRows, engagementError, loadOrganisationEngagementSettings,
  saveOrganisationEngagementSettings, organisationEngagementPeriod,
} from '../_lib/organisationEngagementSettings.js';
import {
  loadEngagementMembers, loadEngagementLogins, loadOrganisationEngagementCategories,
  engagementEnabled, engagementPage, paginateEngagement,
} from '../_lib/organisationEngagement.js';

const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

export function createOrganisationEngagementHandler(deps = {}) {
  const db = deps.db || supabase;
  const access = deps.access || requireCrmListAccess;
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Vary', 'Cookie, Authorization');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (!['GET', 'PUT'].includes(req.method)) return res.status(405).json({ error: 'Method not allowed' });
    try {
      const context = await (deps.getTenantContext || getTenantContext)(req);
      if (!context?.isAuthenticated || !context.tenantId) throw engagementError('Authentication required', 401);
      if (context.tenantMismatch) throw engagementError('Workspace context mismatch', 409);
      if (!db) throw engagementError('Database unavailable');
      // Report permission alone grants nothing here. CRM + admin authority
      // and member-specific exclusions are independently required.
      if (!await (deps.hasAdminAccess || hasAdminAccess)(context)) throw engagementError('Administrator access required', 403);
      for (const feature of ['admin.role-management', 'crm.organisations', 'crm.members']) await access(db, context, feature);
      const query = req.query || {}, organizationId = query.organizationId;
      if (!uuid(organizationId)) throw engagementError('Valid organisation required', 400);
      const { data: organization, error } = await db.from('organization').select('id,name')
        .eq('tenant_id', context.tenantId).eq('id', organizationId).maybeSingle();
      if (error) throw engagementError('Unable to verify organisation');
      if (!organization) throw engagementError('Organisation not found', 404);
      if (query.settings === 'true') {
        if (req.method === 'PUT') {
          if (req.headers?.['x-organisation-engagement'] !== '1' || req.headers?.['sec-fetch-site'] === 'cross-site'
            || !String(req.headers?.['content-type'] || '').startsWith('application/json')) throw engagementError('Use dashboard settings to save changes', 403);
          await access(db, context, 'membership.member-groups');
        }
        const settings = req.method === 'PUT'
          ? await saveOrganisationEngagementSettings(db, context.tenantId, req.body)
          : await loadOrganisationEngagementSettings(db, context.tenantId);
        let classifications = [], classificationsState = 'available';
        try {
          await access(db, context, 'membership.member-groups');
          classifications = await engagementRows(() => db.from('member_group_classification').select('id,name').eq('tenant_id', context.tenantId));
        } catch (error) { classificationsState = error.status === 403 ? 'restricted' : 'error'; }
        return res.json({ settings, classifications, classificationsState, canManage: true });
      }
      if (req.method !== 'GET') throw engagementError('Method not allowed', 405);
      if (query.view !== undefined && !['timestamps', 'communications'].includes(query.view)) throw engagementError('Invalid engagement view', 400);
      if (query.includeDisabled !== undefined && !['true', 'false'].includes(query.includeDisabled)) throw engagementError('Invalid disabled-member filter', 400);
      const settings = await loadOrganisationEngagementSettings(db, context.tenantId);
      const period = organisationEngagementPeriod(query, settings, deps.now?.() || new Date());
      if (query.eventRegistration !== undefined && !['all', 'none'].includes(query.eventRegistration)) {
        throw engagementError('Invalid event-registration filter', 400);
      }
      const page = engagementPage(query.page), detailPage = engagementPage(query.detailPage);
      const allMembers = await loadEngagementMembers(db, context.tenantId, organizationId);
      const members = allMembers.filter(m => query.includeDisabled === 'true' || engagementEnabled(m));
      if (query.memberId && (!uuid(query.memberId) || !members.some(m => m.id === query.memberId))) throw engagementError('Member not found in the selected organisation and filter', 404);
      if (query.view === 'communications') {
        const communicationsPage = engagementPage(query.communicationsPage);
        const communications = await loadOrganisationCommunications({
          db, context, access, organizationId, includeDisabled: query.includeDisabled === 'true',
          memberId: query.memberId, period, page: communicationsPage, now: deps.now?.() || new Date(),
        });
        // This independent read intentionally ignores the event-registration
        // Members-list filter and never recomputes the other source categories.
        return res.json({ communications });
      }
      if (query.view === 'timestamps') {
        let logins;
        try { logins = await loadEngagementLogins(db, context.tenantId, members, period); }
        catch { logins = { state: 'error', message: 'Login evidence failed to load. Platform activity is shown separately.' }; }
        const hasLogins = Object.values(logins.latestByMember || {}).some(Boolean);
        return res.json({ label: hasLogins ? 'Last login' : 'Last platform activity', state: logins.state,
          explanation: hasLogins ? 'Latest recorded successful workspace login; missing dates are not proof of never logging in. Historical coverage is incomplete.'
            : 'Latest stored platform activity, not a successful login. No workspace login history is established for these members.',
          rows: members.map(m => ({ id: m.id, timestamp: hasLogins ? logins.latestByMember?.[m.id] || null : m.last_activity || null })) });
      }
      const categories = await loadOrganisationEngagementCategories({ db, context, members, settings, period, organizationId, access });
      const eventEvidenceAvailable = ['available', 'empty'].includes(categories.events.state);
      if (query.eventRegistration === 'none' && !eventEvidenceAvailable) {
        throw engagementError('Event registrations are unavailable; members without registrations cannot be determined.', 503);
      }
      const registrations = new Map(), attendances = new Map();
      for (const row of categories.events.rows) for (const id of row.memberIds) {
        registrations.set(id, (registrations.get(id) || 0) + 1);
        if (row.attendance === 'attended') attendances.set(id, (attendances.get(id) || 0) + 1);
      }
      const filteredMembers = query.eventRegistration === 'none' ? members.filter(m => !registrations.has(m.id)) : members;
      if (query.memberId && !filteredMembers.some(m => m.id === query.memberId)) {
        throw engagementError('Member does not match the event-registration filter', 404);
      }
      const memberRows = sortEngagementMembers(filteredMembers.map(m => ({
        id: m.id, name: [m.first_name, m.last_name].filter(Boolean).join(' ') || 'Unnamed member',
        enabled: engagementEnabled(m), lastActivity: m.last_activity || null,
        registrations: ['available', 'empty'].includes(categories.events.state) ? registrations.get(m.id) || 0 : null,
        attendances: ['available', 'empty'].includes(categories.events.state) ? attendances.get(m.id) || 0 : null,
      })), query.sortBy, query.sortDirection);
      const names = new Map(members.map(m => [m.id, [m.first_name, m.last_name].filter(Boolean).join(' ') || 'Unnamed member']));
      const knownCategories = Object.keys(categories);
      if (query.category && !knownCategories.includes(query.category)) throw engagementError('Invalid engagement category', 400);
      for (const [key, category] of Object.entries(categories)) {
        const rows = query.memberId ? category.rows.filter(r => r.memberIds.includes(query.memberId)) : category.rows;
        // Do not leak unrequested identities through internal lookup maps.
        delete category.latestByMember;
        const namedRows = rows.map(row => ({
          ...row,
          memberNames: row.memberIds.map(id => names.get(id) || 'Member'),
          ...(query.memberId && key === 'meetings'
            ? { href: `/members/${encodeURIComponent(query.memberId)}?tab=communications&meeting=${encodeURIComponent(row.id)}` }
            : {}),
        }));
        const paginated = paginateEngagement(orderEngagementCategory(key, namedRows), query.category === key ? detailPage : 1);
        Object.assign(category, paginated);
        if (query.memberId) {
          // Organisation totals are not member-specific metrics.
          category.metrics = [{ label: 'Matching records for this member', value: rows.length }];
          if (!['available', 'empty'].includes(category.state)) category.metrics = [];
          else category.state = rows.length ? 'available' : 'empty';
        }
      }
      return res.json({
        organization, period, settings, canManage: true,
        eventRegistration: query.eventRegistration || 'all',
        membership: { registered: members.length, enabled: members.filter(engagementEnabled).length,
          disabled: members.filter(m => !engagementEnabled(m)).length, selected: members.length },
        members: paginateEngagement(memberRows, page), categories,
        selectedMember: memberRows.find(m => m.id === query.memberId) || null,
        definitions: [
          'Current snapshot of members directly linked to this organisation; deleted/anonymised members are excluded before counting and paging.',
          'Enabled means login_enabled is not false: account access, not paid membership or recent activity.',
          'Include disabled changes every member-derived total and detail, without modifying stored evidence.',
          'Dated activity concerns currently linked members, not historical affiliation. Older former-member coverage is unavailable.',
          'UTC inclusive date-only periods apply to documented activity dates, never to membership or group snapshots.',
          'Last platform activity is only a latest stored timestamp; it cannot establish within-period logins or historical activity totals.',
        ],
      });
    } catch (error) {
      return res.status(error.status || 503).json({ error: error.status ? error.message : 'Organisation engagement failed to load. Retry.' });
    }
  };
}

const packageHandler = createOrganisationEngagementHandler();

export default packageGated(packageHandler);
