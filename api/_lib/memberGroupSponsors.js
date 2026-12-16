import {
  isLinkedEventPublished,
  loadRawMemberGroupLinkedEvents,
} from './memberGroupLinkedEvents.js';

const MEMBER_GROUP_SPONSOR_ENTITIES = new Set([
  'membergroupsponsorcategory',
  'membergroupsponsorassignment',
]);

export function isMemberGroupSponsorEntity(entity) {
  const norm = String(entity || '').replace(/[-_]/g, '').toLowerCase();
  return MEMBER_GROUP_SPONSOR_ENTITIES.has(norm);
}

/**
 * Portal-admin-only write enforcement for MemberGroupSponsorCategory and
 * MemberGroupSponsorAssignment. Non-portal group admins and regular members
 * cannot create, update, or delete group sponsor categories or assignments.
 */
export async function authorizeMemberGroupSponsorEntityRequest({
  entity,
  method,
  tenantCtx,
  hasAdminAccess,
}) {
  if (!isMemberGroupSponsorEntity(entity)) return null;
  if (!tenantCtx?.isAuthenticated || !tenantCtx?.tenantId) {
    return { status: 401, error: 'Authentication required' };
  }
  if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(String(method || '').toUpperCase())) {
    const isAdmin = await hasAdminAccess(tenantCtx);
    if (!isAdmin) {
      return {
        status: 403,
        error: 'Portal administrator access required to manage group sponsors.',
      };
    }
  }
  return null;
}

const PUBLIC_SPONSOR_COLUMNS = 'id,name,logo_url,website_url,description';
const CATEGORY_COLUMNS = 'id,name,display_order';
const ASSIGNMENT_COLUMNS = 'sponsor_id,category_id,sponsorship_detail';

function isMissingRelationError(error) {
  return error?.code === '42P01' || error?.code === 'PGRST205';
}

async function readRows(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data || [];
}

function normalizeCategoryKey(name) {
  return typeof name === 'string' ? name.trim().toLowerCase() : '';
}

async function loadLinkedEventSponsorSources(db, tenantId, groupId) {
  const rawLinks = await loadRawMemberGroupLinkedEvents(db, tenantId, groupId);
  const sponsorLinks = rawLinks.filter((l) => l.include_sponsors !== false);
  if (sponsorLinks.length === 0) return [];

  const standardIds = [...new Set(sponsorLinks.filter((l) => l.event_type === 'standard').map((l) => l.event_id))];
  const complexIds = [...new Set(sponsorLinks.filter((l) => l.event_type === 'complex').map((l) => l.event_id))];

  const [standardEvents, complexEvents] = await Promise.all([
    standardIds.length > 0
      ? readRows(db.from('event').select('id,status,event_state').eq('tenant_id', tenantId).in('id', standardIds))
      : Promise.resolve([]),
    complexIds.length > 0
      ? readRows(db.from('complex_event').select('id,status,event_state').eq('tenant_id', tenantId).in('id', complexIds))
      : Promise.resolve([]),
  ]);

  const publishedStandard = new Set(standardEvents.filter(isLinkedEventPublished).map((e) => e.id));
  const publishedComplex = new Set(complexEvents.filter(isLinkedEventPublished).map((e) => e.id));

  const activeLinks = sponsorLinks.filter((l) => (
    l.event_type === 'complex'
      ? publishedComplex.has(l.event_id)
      : publishedStandard.has(l.event_id)
  ));
  if (activeLinks.length === 0) return [];

  return Promise.all(
    activeLinks.map(async (link) => {
      const sponsorEventType = link.event_type === 'complex' ? 'complex' : 'simple';
      const [assignments, categories] = await Promise.all([
        readRows(
          db
            .from('event_sponsor_assignment')
            .select(ASSIGNMENT_COLUMNS)
            .eq('tenant_id', tenantId)
            .eq('event_id', link.event_id)
            .eq('event_type', sponsorEventType),
        ).catch((err) => {
          if (isMissingRelationError(err)) return [];
          throw err;
        }),
        readRows(
          db
            .from('event_sponsor_category')
            .select(CATEGORY_COLUMNS)
            .eq('tenant_id', tenantId)
            .eq('event_id', link.event_id)
            .eq('event_type', sponsorEventType)
            .order('display_order', { ascending: true })
            .order('name', { ascending: true }),
        ).catch((err) => {
          if (isMissingRelationError(err)) return [];
          throw err;
        }),
      ]);
      return { link, assignments, categories };
    }),
  );
}

/**
 * Load a member group's sponsors, per-group categories, and assignments with
 * strictly allowlisted public-safe fields (never exposing organization_id or
 * internal sponsor metadata). Also merges sponsors from linked events whose
 * include_sponsors toggle is enabled, with direct group assignments taking
 * precedence on duplicate sponsors.
 */
export async function loadMemberGroupSponsors(db, tenantId, groupId) {
  let directAssignments = [];
  let directSponsorTablesInstalled = true;
  try {
    directAssignments = await readRows(
      db
        .from('member_group_sponsor_assignment')
        .select(ASSIGNMENT_COLUMNS)
        .eq('tenant_id', tenantId)
        .eq('group_id', groupId),
    );
  } catch (error) {
    if (isMissingRelationError(error)) {
      directSponsorTablesInstalled = false;
      directAssignments = [];
    } else {
      throw error;
    }
  }

  const [directCategories, linkedSources] = await Promise.all([
    directSponsorTablesInstalled && directAssignments.length > 0
      ? readRows(
          db
            .from('member_group_sponsor_category')
            .select(CATEGORY_COLUMNS)
            .eq('tenant_id', tenantId)
            .eq('group_id', groupId)
            .order('display_order', { ascending: true })
            .order('name', { ascending: true }),
        )
      : Promise.resolve([]),
    loadLinkedEventSponsorSources(db, tenantId, groupId),
  ]);

  const mergedCategories = directCategories.map((c) => ({
    id: c.id,
    name: c.name ?? '',
    display_order: c.display_order ?? 0,
  }));

  const categoryIdByNormName = new Map();
  let maxDisplayOrder = 0;
  for (const cat of mergedCategories) {
    const key = normalizeCategoryKey(cat.name);
    if (key && !categoryIdByNormName.has(key)) {
      categoryIdByNormName.set(key, cat.id);
    }
    if (typeof cat.display_order === 'number' && cat.display_order > maxDisplayOrder) {
      maxDisplayOrder = cat.display_order;
    }
  }

  const seenSponsorIds = new Set();
  const mergedAssignments = [];

  for (const a of directAssignments) {
    if (!a.sponsor_id || seenSponsorIds.has(a.sponsor_id)) continue;
    seenSponsorIds.add(a.sponsor_id);
    mergedAssignments.push({
      sponsor_id: a.sponsor_id,
      category_id: a.category_id ?? null,
      sponsorship_detail: a.sponsorship_detail ?? null,
    });
  }

  let linkedOrderOffset = maxDisplayOrder + 100;
  for (const source of linkedSources) {
    const eventCategoryById = new Map((source.categories || []).map((c) => [c.id, c]));
    for (const a of source.assignments || []) {
      if (!a.sponsor_id || seenSponsorIds.has(a.sponsor_id)) continue;
      seenSponsorIds.add(a.sponsor_id);

      let resolvedCategoryId = null;
      const evCat = a.category_id ? eventCategoryById.get(a.category_id) : null;
      const normName = normalizeCategoryKey(evCat?.name);
      if (evCat && normName) {
        if (categoryIdByNormName.has(normName)) {
          resolvedCategoryId = categoryIdByNormName.get(normName);
        } else {
          resolvedCategoryId = `event-cat:${evCat.id}`;
          const order = linkedOrderOffset + (evCat.display_order ?? 0);
          mergedCategories.push({
            id: resolvedCategoryId,
            name: evCat.name.trim(),
            display_order: order,
          });
          categoryIdByNormName.set(normName, resolvedCategoryId);
        }
      }

      mergedAssignments.push({
        sponsor_id: a.sponsor_id,
        category_id: resolvedCategoryId,
        sponsorship_detail: a.sponsorship_detail ?? null,
      });
    }
    linkedOrderOffset += 100;
  }

  if (mergedAssignments.length === 0) {
    return { sponsors: [], categories: [], assignments: [] };
  }

  const sponsorIds = [...seenSponsorIds];
  const sponsors = await readRows(
    db
      .from('event_sponsor')
      .select(PUBLIC_SPONSOR_COLUMNS)
      .eq('tenant_id', tenantId)
      .in('id', sponsorIds),
  );

  return {
    sponsors: sponsors.map((s) => ({
      id: s.id,
      name: s.name ?? '',
      logo_url: s.logo_url ?? null,
      website_url: s.website_url ?? null,
      description: s.description ?? null,
    })),
    categories: mergedCategories,
    assignments: mergedAssignments,
  };
}
