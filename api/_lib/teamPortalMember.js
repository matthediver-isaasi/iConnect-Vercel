/**
 * The member-portal side of a team member: their member record and RBAC role.
 * The team role (Owner/Admin) only governs /admin.
 */
export const DEFAULT_PORTAL_ROLE = 'Super Admin';

export async function listPortalRoles(db, tenantId) {
  const { data, error } = await db.from('role').select('id, name').eq('tenant_id', tenantId).order('name');
  if (error) throw error;
  return data || [];
}

/** The chosen role, or the default. Null if it is not one of this workspace's roles. */
export const pickPortalRole = (roles, roleId) => (roleId
  ? roles.find((role) => role.id === roleId)
  : roles.find((role) => role.name === DEFAULT_PORTAL_ROLE)) || null;

async function findMember(db, tenantId, { id, email }) {
  const query = db.from('member').select('id, email, identity_id, role_id, login_enabled, status').eq('tenant_id', tenantId);
  if (id) {
    const { data, error } = await query.eq('id', id).maybeSingle();
    if (error) throw error;
    return data;
  }
  const { data, error } = await query.ilike('email', email.replace(/[\\%_]/g, '\\$&'));
  if (error) throw error;
  return (data || []).find((member) => member.email.trim().toLowerCase() === email) || null;
}

/** As the portal login gate does: the primary organisation, else the earliest one. */
async function primaryOrganisationId(db, tenantId) {
  const { data, error } = await db.from('organization').select('id, is_primary, created_at')
    .eq('tenant_id', tenantId).order('created_at', { ascending: true });
  if (error) throw error;
  return ((data || []).find((org) => org.is_primary) || data?.[0])?.id || null;
}

async function change(db, table, values, tenantId, id) {
  const { error } = await db.from(table).update(values).eq('id', id).eq('tenant_id', tenantId);
  if (error) throw error;
}

/**
 * Give a newly added team member their member record: the one they already
 * have (keeping its role), or a new one in the primary organisation. Never
 * throws (team access has already been granted): returns whether the record was
 * linked, plus any warning.
 */
export async function linkPortalMember(db, { tenantId, membership, identity, firstName, lastName, role }) {
  try {
    const email = identity.email.trim().toLowerCase();
    const linked = membership.member_id
      ? await findMember(db, tenantId, { id: membership.member_id }) : null;
    let member = linked || await findMember(db, tenantId, { email });
    // A link already on the membership stands; an email match must not take over another login.
    if (!linked && member?.identity_id && member.identity_id !== identity.id) {
      return { linked: false, warning: 'Their member record belongs to a different login, so it was not changed or linked.' };
    }
    if (member) {
      const missing = {};
      if (!member.identity_id) missing.identity_id = identity.id;
      if (!member.role_id) missing.role_id = role.id;
      if (Object.keys(missing).length) await change(db, 'member', missing, tenantId, member.id);
    } else {
      const { data, error } = await db.from('member').insert({
        tenant_id: tenantId,
        organization_id: await primaryOrganisationId(db, tenantId),
        email,
        first_name: firstName || identity.first_name || '',
        last_name: lastName || identity.last_name || '',
        role_id: role.id,
        identity_id: identity.id,
        login_enabled: true,
        status: 'active',
      }).select('id').single();
      if (error) throw error;
      member = data;
    }
    if (membership.member_id !== member.id) {
      await change(db, 'tenant_membership', { member_id: member.id }, tenantId, membership.id);
    }
    const disabled = member.login_enabled === false || (member.status && member.status !== 'active');
    return { linked: true, warning: disabled ? 'Portal access is switched off on their member record.' : null };
  } catch (error) {
    console.error('[Tenant Team] Member record error:', error.message || error);
    return { linked: false, warning: 'Their member record could not be set up. Check them in Members.' };
  }
}
