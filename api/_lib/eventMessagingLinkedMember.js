import {
  evaluateMemberPortalLoginGate,
  evaluateMemberOrganisationLoginAccess,
} from './organisationLoginGate.js';
import { MESSAGE_UUID, messagingUnavailable } from './eventMessagingStore.js';

// Team sessions deliberately do not become member sessions. Resolve only an
// explicit, current identity-membership link for this messaging request.
export async function messagingLinkedMember({ db, user, tenantId,
  readPortalGate = evaluateMemberPortalLoginGate,
  readOrganisationAccess = evaluateMemberOrganisationLoginAccess,
}) {
  const identityId = user?._sessionIdentityId || user?.identity_id;
  if (!identityId || !MESSAGE_UUID.test(identityId)) return null;
  const links = await db.from('tenant_membership').select('id,member_id')
    .eq('identity_id', identityId).eq('tenant_id', tenantId).eq('status', 'active')
    .order('id', { ascending: true }).range(0, 49);
  if (links.error || !Array.isArray(links.data) || links.data.length === 50) throw messagingUnavailable();
  const ids = [...new Set(links.data.map(row => row.member_id).filter(Boolean))];
  if (ids.length !== 1 || !MESSAGE_UUID.test(ids[0])) return null;
  const result = await db.from('member').select('*')
    .eq('tenant_id', tenantId).eq('id', ids[0]).maybeSingle();
  if (result.error) throw messagingUnavailable();
  const member = result.data;
  if (!member || member.id !== ids[0] || member.tenant_id !== tenantId ||
      (member.identity_id && member.identity_id !== identityId) ||
      member.login_enabled === false || member.membership_paused === true ||
      member.membership_cancelled === true ||
      ['archived', 'minimised', 'deleted'].includes(member.lifecycle_state) ||
      (member.email?.startsWith('deleted_') && member.email?.endsWith('@deleted.local'))) return null;
  const portal = await readPortalGate({ supabase: db, tenantId, member, userType: 'member' });
  const organisation = await readOrganisationAccess({
    supabase: db, tenantId, member, checkMembershipCancellation: true,
  });
  return portal.blocked || organisation.blocked ? null : member;
}
