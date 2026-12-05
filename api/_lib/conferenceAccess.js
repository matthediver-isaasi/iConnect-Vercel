import { getSession, getSessionMember, getSessionTenantUser } from './session.js';
import { isResourceExcluded } from './roleVisibility.js';
import { normalizeEmail, emailExactIlikePattern } from './viewerBookingMatch.js';

export function conferenceError(status, message, code) {
  return Object.assign(new Error(message), { status, code });
}
export const conferenceUnavailable = () => conferenceError(503, 'Conference information could not be verified. Please retry.', 'CONFERENCE_UNAVAILABLE');

export async function conferenceViewer(req, {
  db, readSession = getSession, readMember = getSessionMember, readUser = getSessionTenantUser,
}) {
  const session = await readSession(req);
  if (!session?.data) throw conferenceError(401, 'Authentication required', 'AUTHENTICATION_REQUIRED');
  const member = await readMember(req, session);
  const user = member ? null : await readUser(req, session);
  const identity = member || user;
  if (!identity) throw conferenceError(401, 'Authentication required', 'AUTHENTICATION_REQUIRED');
  const tenantId = member
    ? member.tenant_id || member.organization?.tenant_id
    : user._sessionTenantId || user.tenant_id;
  if (!tenantId || tenantId !== session.data.tenantId) {
    throw conferenceError(403, 'Conference access denied', 'CONFERENCE_ACCESS_FORBIDDEN');
  }
  if (!db) throw conferenceUnavailable();
  if (member) {
    if (!member.role_id) throw conferenceError(403, 'Conference access denied', 'CONFERENCE_ACCESS_FORBIDDEN');
    const { data: role, error } = await db.from('role').select('id,tenant_id,excluded_features')
      .eq('tenant_id', tenantId).eq('id', member.role_id).maybeSingle();
    if (error) throw conferenceUnavailable();
    if (!role || role.id !== member.role_id || role.tenant_id !== tenantId ||
        (role.excluded_features !== null && !Array.isArray(role.excluded_features)) ||
        isResourceExcluded([...(role.excluded_features || []),
          ...(Array.isArray(member.member_excluded_features) ? member.member_excluded_features : [])], 'events.my-tickets')) {
      throw conferenceError(403, 'Conference access denied', 'CONFERENCE_ACCESS_FORBIDDEN');
    }
  }
  const email = normalizeEmail(identity.email);
  if (!email) throw conferenceError(403, 'Attendee identity required', 'CONFERENCE_ACCESS_FORBIDDEN');
  return {
    tenantId, email, rawEmail: identity.email.trim(),
    // PostgREST rewrites literal stars even when escaped. Equality is safe for
    // those rare addresses; never fall back to the purchaser's member_id.
    emailPattern: email.includes('*') ? null : emailExactIlikePattern(email),
    firstName: identity.first_name || '', lastName: identity.last_name || '',
  };
}

export function ownAttendeeQuery(query, viewer) {
  query = query.eq('tenant_id', viewer.tenantId);
  return viewer.emailPattern
    ? query.ilike('attendee_email', viewer.emailPattern)
    : query.eq('attendee_email', viewer.rawEmail);
}
