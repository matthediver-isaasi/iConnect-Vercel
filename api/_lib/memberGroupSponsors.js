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

/**
 * Load a member group's sponsors, per-group categories, and assignments with
 * strictly allowlisted public-safe fields (never exposing organization_id or
 * internal sponsor metadata).
 */
export async function loadMemberGroupSponsors(db, tenantId, groupId) {
  let assignments;
  try {
    assignments = await readRows(
      db
        .from('member_group_sponsor_assignment')
        .select(ASSIGNMENT_COLUMNS)
        .eq('tenant_id', tenantId)
        .eq('group_id', groupId),
    );
  } catch (error) {
    if (isMissingRelationError(error)) {
      return { sponsors: [], categories: [], assignments: [] };
    }
    throw error;
  }

  if (assignments.length === 0) {
    return { sponsors: [], categories: [], assignments: [] };
  }

  const sponsorIds = [...new Set(assignments.map((a) => a.sponsor_id).filter(Boolean))];
  const [sponsors, categories] = await Promise.all([
    sponsorIds.length > 0
      ? readRows(
          db
            .from('event_sponsor')
            .select(PUBLIC_SPONSOR_COLUMNS)
            .eq('tenant_id', tenantId)
            .in('id', sponsorIds),
        )
      : Promise.resolve([]),
    readRows(
      db
        .from('member_group_sponsor_category')
        .select(CATEGORY_COLUMNS)
        .eq('tenant_id', tenantId)
        .eq('group_id', groupId)
        .order('display_order', { ascending: true })
        .order('name', { ascending: true }),
    ),
  ]);

  return {
    sponsors: sponsors.map((s) => ({
      id: s.id,
      name: s.name ?? '',
      logo_url: s.logo_url ?? null,
      website_url: s.website_url ?? null,
      description: s.description ?? null,
    })),
    categories: categories.map((c) => ({
      id: c.id,
      name: c.name ?? '',
      display_order: c.display_order ?? 0,
    })),
    assignments: assignments.map((a) => ({
      sponsor_id: a.sponsor_id,
      category_id: a.category_id ?? null,
      sponsorship_detail: a.sponsorship_detail ?? null,
    })),
  };
}
