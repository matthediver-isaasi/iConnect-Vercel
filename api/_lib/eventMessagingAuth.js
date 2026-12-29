import { getSession, getSessionMember, getSessionTenantUser } from './session.js';
import { getTenantContext } from './tenantContext.js';
import { loadMobileAccess } from './mobileAccess.js';
import { conferenceViewer } from './conferenceAccess.js';
import { conferenceOwnBookings } from './conferenceService.js';
import { messagingLinkedMember } from './eventMessagingLinkedMember.js';
import { messagingError, messagingUnavailable, MESSAGE_UUID } from './eventMessagingStore.js';

const label = (identity, fallback) => {
  const name = [identity?.first_name, identity?.last_name].filter(Boolean).join(' ').trim()
    || identity?.full_name || identity?.name || fallback;
  return String(name).trim().slice(0, 200) || fallback;
};
export async function messagingIdentity(req, deps) {
  const session = await (deps.readSession || getSession)(req);
  if (!session?.data) throw messagingError(401, 'Authentication required', 'AUTHENTICATION_REQUIRED');
  const context = await (deps.readContext || getTenantContext)(req);
  if (!context?.isAuthenticated || context.tenantMismatch || !context.tenantId ||
      context.tenantId !== session.data.tenantId || !MESSAGE_UUID.test(context.tenantId)) {
    throw messagingError(403, 'Invalid workspace context', 'EVENT_MESSAGING_FORBIDDEN');
  }
  const readMember = deps.readMember || getSessionMember;
  const readUser = deps.readUser || getSessionTenantUser;
  let member = await readMember(req, session);
  const user = context.tenantUserId ? await readUser(req, session) : null;
  let canStaff = false;
  if (context.tenantUserId) {
    canStaff = user?.id === context.tenantUserId &&
      (user._sessionTenantId || user.tenant_id) === context.tenantId;
    if (!canStaff) throw messagingError(403, 'Team access could not be verified', 'EVENT_MESSAGING_FORBIDDEN');
  } else if (context.memberId) {
    if (!member || member.id !== context.memberId ||
        (member.tenant_id || member.organization?.tenant_id) !== context.tenantId) {
      throw messagingError(403, 'Member access could not be verified', 'EVENT_MESSAGING_FORBIDDEN');
    }
    const access = await (deps.readDeskAccess || loadMobileAccess)(req, {
      db: deps.db, session, context, readSession: async () => session, readContext: async () => context,
    });
    canStaff = access?.permissions?.mobileCheckInDesk === true;
  }
  let linkedMemberId = null;
  if (!member && !context.memberId && canStaff && user) {
    member = await messagingLinkedMember({
      db: deps.db, user, tenantId: context.tenantId,
      readPortalGate: deps.readPortalGate, readOrganisationAccess: deps.readOrganisationAccess,
    });
    linkedMemberId = member?.id || null;
  }
  let viewer = null;
  if (member && member.id === (context.memberId || linkedMemberId) &&
      (member.tenant_id || member.organization?.tenant_id) === context.tenantId && MESSAGE_UUID.test(member.id)) {
    try {
      viewer = await (deps.readConferenceViewer || conferenceViewer)(req, {
        db: deps.db, readSession: async () => session,
        readMember: async () => member, readUser: async () => user,
      });
    } catch (error) {
      if (![401, 403].includes(error.status)) throw messagingUnavailable();
    }
  }
  const staffId = context.tenantUserId || context.memberId;
  return {
    tenantId: context.tenantId, memberId: member?.id || null, viewer,
    canStaff, canDelegate: Boolean(viewer),
    staffKey: staffId && MESSAGE_UUID.test(staffId)
      ? `${context.tenantUserId ? 'tenant_user' : 'member'}:${staffId}` : null,
    staffName: label(user || member, 'Event staff'), memberName: label(member, 'Delegate'),
  };
}

export async function messagingEvent(db, identity, scope, view, deps = {}) {
  if (view === 'staff' && (!identity.canStaff || !identity.staffKey)) {
    throw messagingError(403, 'Event staff access required', 'EVENT_MESSAGING_FORBIDDEN');
  }
  if (view === 'delegate' && (!identity.canDelegate || !identity.memberId)) {
    throw messagingError(403, 'A member profile and Conference access are required', 'EVENT_MESSAGING_FORBIDDEN');
  }
  const { data, error } = await db.from(scope.eventType === 'simple' ? 'event' : 'complex_event')
    .select(`id,tenant_id${scope.eventType === 'simple' ? ',is_complex' : ''}`)
    .eq('tenant_id', identity.tenantId).eq('id', scope.eventId).maybeSingle();
  if (error) throw messagingUnavailable();
  if (!data || data.tenant_id !== identity.tenantId || data.is_complex) {
    throw messagingError(404, 'Event not found', 'EVENT_MESSAGING_NOT_FOUND');
  }
  if (view === 'delegate') {
    const bookings = await (deps.readOwnBookings || conferenceOwnBookings)(db, identity.viewer, scope.eventType, { eventId: scope.eventId });
    if (!bookings.some(b => b.status === 'confirmed')) {
      throw messagingError(403, 'Your own confirmed event registration is required', 'EVENT_MESSAGING_FORBIDDEN');
    }
  }
}
