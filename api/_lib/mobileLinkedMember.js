const LINKED_MEMBER_COLUMNS = 'id,tenant_id,role_id,organization_id,email,first_name,last_name,member_excluded_features';

function isSoftDeletedMember(member) {
  if (!member) return true;
  if (member.login_enabled === false) return false;
  const email = typeof member.email === 'string' ? member.email.toLowerCase() : '';
  return email.startsWith('deleted_') && email.endsWith('@deleted.local');
}

function linkedMemberUnavailable(cause) {
  return Object.assign(new Error('Linked member lookup unavailable'), {
    status: 503,
    cause,
  });
}

/**
 * Resolve an active member record in the same tenant for a dual-access
 * tenant_user session (e.g. mobile bearer login for an admin who is also a
 * member). Fails closed with 503 on database errors and avoids guessing when
 * multiple active rows match without an explicit link.
 */
export async function resolveLinkedMemberForTenantUser(db, {
  tenantId,
  identityId = null,
  membershipId = null,
  email = null,
} = {}) {
  if (!db || !tenantId) return null;

  if (identityId) {
    const { data: memberships, error: membershipError } = await db
      .from('tenant_membership')
      .select('id,member_id')
      .eq('tenant_id', tenantId)
      .eq('identity_id', identityId)
      .eq('status', 'active')
      .not('member_id', 'is', null);
    if (membershipError) throw linkedMemberUnavailable(membershipError);

    const rows = Array.isArray(memberships) ? memberships.filter((r) => r?.member_id) : [];
    const preferred = (membershipId && rows.find((r) => r.id === membershipId)) || rows[0] || null;
    if (preferred?.member_id) {
      const { data: linked, error: linkedError } = await db
        .from('member')
        .select(LINKED_MEMBER_COLUMNS)
        .eq('tenant_id', tenantId)
        .eq('id', preferred.member_id)
        .maybeSingle();
      if (linkedError) throw linkedMemberUnavailable(linkedError);
      if (linked && linked.tenant_id === tenantId && !isSoftDeletedMember(linked)) {
        return linked;
      }
    }

    const { data: byIdentity, error: byIdentityError } = await db
      .from('member')
      .select(LINKED_MEMBER_COLUMNS)
      .eq('tenant_id', tenantId)
      .eq('identity_id', identityId);
    if (byIdentityError) throw linkedMemberUnavailable(byIdentityError);
    const activeByIdentity = (byIdentity || []).filter(
      (r) => r && r.tenant_id === tenantId && !isSoftDeletedMember(r),
    );
    if (activeByIdentity.length === 1) return activeByIdentity[0];
    if (activeByIdentity.length > 1) return null;
  }

  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (normalizedEmail) {
    const emailPattern = `^${normalizedEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`;
    const { data: byEmail, error: byEmailError } = await db
      .from('member')
      .select(LINKED_MEMBER_COLUMNS)
      .eq('tenant_id', tenantId)
      .filter('email', 'imatch', emailPattern);
    if (byEmailError) throw linkedMemberUnavailable(byEmailError);
    const activeByEmail = (byEmail || []).filter(
      (r) => r && r.tenant_id === tenantId && !isSoftDeletedMember(r),
    );
    if (activeByEmail.length === 1) return activeByEmail[0];
  }

  return null;
}
