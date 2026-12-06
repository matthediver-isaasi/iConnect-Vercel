import { getSession, getSessionMember, getSessionTenantUser } from './session.js';
import { messagingLinkedMember } from './eventMessagingLinkedMember.js';

const unavailable = () => Object.assign(new Error('Survey identity could not be verified. Please retry.'), {
  status: 503, code: 'SURVEY_IDENTITY_UNAVAILABLE',
});

// Resolve once per authorisation pass, never from request email/member IDs.
// A team login stays a team login: its optional survey persona must be a
// unique active identity-membership link passing the existing member gates.
export async function resolveSurveyIdentity(req, { db,
  getSession: readSession = getSession, getSessionMember: readMember = getSessionMember,
  getSessionTenantUser: readUser = getSessionTenantUser,
  readLinkedMember = messagingLinkedMember, ...gates
} = {}) {
  let stage = 'session';
  let provenance = false;
  const diagnostic = outcome => {
    const requestId = req.headers?.['x-vercel-id'];
    console.info('[Survey Identity]', JSON.stringify({
      stage, outcome, memberProvenance: provenance,
      ...(typeof requestId === 'string' && /^[a-zA-Z0-9:._-]{1,160}$/.test(requestId) ? { requestId } : {}),
    }));
  };
  try {
    const session = await readSession(req);
    if (!session?.data) return { session: null, member: null };
    provenance = Boolean(session.data.memberId);
    stage = 'member';
    let member = await readMember(req, session);
    const teamSession = session.data.userType === 'tenant_user' ||
      (!session.data.userType && Boolean(session.data.tenantUserId));
    if (!member && !session.data.memberId && teamSession) {
      stage = 'tenant-user';
      const user = await readUser(req, session);
      const tenantId = session.data.tenantId;
      if (user && tenantId && (user._sessionTenantId || user.tenant_id) === tenantId) {
        if (!db) throw unavailable();
        stage = 'linked-member';
        member = await readLinkedMember({ db, user, tenantId,
          readPortalGate: gates.readPortalGate, readOrganisationAccess: gates.readOrganisationAccess });
      }
    }
    const memberTenant = member?.tenant_id || member?.organization?.tenant_id;
    if (member && memberTenant !== session.data.tenantId) {
      throw Object.assign(new Error('Survey access denied.'), { status: 403, code: 'SURVEY_ACCESS_DENIED' });
    }
    diagnostic(member ? 'member_verified' : 'member_required');
    return { session, member };
  } catch (error) {
    // Lookup failures must not masquerade as an authenticated guest response.
    // Do not include identity values or request/assignment credentials in logs.
    diagnostic([401, 403].includes(error?.status) ? 'denied' : 'lookup_unavailable');
    if ([401, 403].includes(error?.status)) throw error;
    throw unavailable();
  }
}
