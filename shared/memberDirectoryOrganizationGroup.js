/** A primary organisation is authoritative even if its group is empty/missing. */
export function resolveMemberOrganizationGroupId(member, organization = null) {
  if (!member) return null;
  return member.organization_id
    ? organization?.organization_group_id || null
    : member.organization_group_id || null;
}
