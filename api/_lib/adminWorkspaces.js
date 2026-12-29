/**
 * The workspaces a person can administer: the same rule as signing in at /admin.
 * Being a member of a workspace is not enough.
 */
export const isAdminMembership = (m) => m.role === 'owner' || m.role === 'admin' || m.membership_type === 'owner';

export async function adminWorkspaceIds(db, identityId) {
  const [memberships, teamRows] = await Promise.all([
    db.from('tenant_membership').select('tenant_id, role, membership_type').eq('identity_id', identityId).eq('status', 'active'),
    db.from('tenant_user').select('tenant_id').eq('identity_id', identityId).eq('status', 'active').in('role', ['owner', 'admin']),
  ]);
  const error = memberships.error || teamRows.error;
  if (error) throw error;
  return new Set([
    ...(memberships.data || []).filter(isAdminMembership),
    ...(teamRows.data || []),
  ].map((row) => row.tenant_id));
}
