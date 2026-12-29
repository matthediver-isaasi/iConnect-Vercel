import { requireCrmListAccess } from './crmListAccess.js';
import { getSession, getSessionTenantUser } from './session.js';
import { principalFromContext } from './opportunityRules.js';
import { projectActor } from './salesProjects.js';
import { guardSalesLinkedProject } from './salesLinkedProjectGuard.js';
import { resolvePrimaryOrganizationId } from './primaryOrganization.js';

export const meetingError = (status, message) => Object.assign(new Error(message), { status });
const fail = (status, message) => { throw meetingError(status, message); };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function meetingId(value, label = 'Member') {
  if (typeof value !== 'string' || !uuid.test(value)) fail(400, `${label} must be a valid ID`);
  return value.toLowerCase();
}
export async function meetingResult(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}
function text(value, max, label, required = true) {
  if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim())) fail(400, `Invalid ${label}`);
  return value.trim();
}
export function validateMeeting(body) {
  const requestId = meetingId(body.requestId, 'Request');
  const memberId = meetingId(body.memberId);
  if (!['online', 'in_person'].includes(body.format)) fail(400, 'Choose online or in-person');
  const location = text(body.location ?? '', 1000, 'location', body.format === 'in_person');
  if (typeof body.localTime !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(body.localTime)
    || !Number.isFinite(Date.parse(`${body.localTime}Z`))
    || new Date(`${body.localTime}Z`).toISOString().slice(0, 16) !== body.localTime) fail(400, 'Invalid meeting date and time');
  const timezone = text(body.timezone, 100, 'timezone');
  try { new Intl.DateTimeFormat('en', { timeZone: timezone }); } catch { fail(400, 'Invalid timezone'); }
  if (!Array.isArray(body.attendeeIds) || body.attendeeIds.length > 50) fail(400, 'Select at most 50 attendees');
  const attendeeIds = body.attendeeIds.map(id => meetingId(id, 'Attendee'));
  if (!attendeeIds.includes(memberId) || new Set(attendeeIds).size !== attendeeIds.length) fail(400, 'Include the current member without duplicate attendees');
  if (!Array.isArray(body.actions) || body.actions.length > 30) fail(400, 'Add at most 30 follow-up actions');
  return { requestId, payload: { memberId, attendeeIds: [...attendeeIds].sort(), format: body.format, location,
    localTime: body.localTime, timezone, notes: text(body.notes, 20000, 'meeting notes'),
    actions: body.actions.map(action => text(action, 2000, 'follow-up action')) } };
}

// Authorization uses the viewed principal; audit attribution uses the actual
// authenticated recorder. Masquerading must never falsely name the viewed member.
export async function meetingRecorder(db, req, context, deps = {}) {
  const session = await (deps.getSession || getSession)(req);
  if (!session?.data) fail(401, 'Authenticated recorder required');
  let principal = principalFromContext(context);
  if (session.data.isMasquerading) {
    if (session.data.masqueradeAdminTenantId !== context.tenantId) fail(403, 'Recorder workspace does not match');
    principal = session.data.masqueradeAdminTenantUserId
      ? { kind: 'tenant_user', id: session.data.masqueradeAdminTenantUserId }
      : { kind: 'member', id: session.data.masqueradeAdminMemberId };
  }
  if (!principal.id) fail(403, 'Original recorder is unavailable');
  let person;
  if (principal.kind === 'tenant_user') {
    // Preserve the verified team identity that selects the unified resolver.
    // In masquerade mode the active identity belongs to the viewed member:
    // only the saved original identity (or original verified principal ID)
    // may be used for recorder attribution.
    const identityId = session.data.isMasquerading
      ? session.data.masqueradeAdminIdentityId || principal.id
      : session.data.identityId || session.data.preservedIdentityId || principal.id;
    person = await (deps.getSessionTenantUser || getSessionTenantUser)(req, { id: session.id, data: {
      userType: 'tenant_user', tenantUserId: principal.id, identityId, tenantId: context.tenantId,
    } });
    if (!person || person.status !== 'active') fail(403, 'Recorder is no longer active');
  } else {
    person = await meetingResult(db.from('member').select('id,first_name,last_name,email,login_enabled')
      .eq('tenant_id', context.tenantId).eq('id', principal.id).maybeSingle());
    if (!person || person.login_enabled === false) fail(403, 'Recorder is no longer active');
  }
  return { kind: principal.kind, id: principal.id,
    name: [person.first_name, person.last_name].filter(Boolean).join(' ').trim() || person.email || 'Staff' };
}

export async function requireMeetingMember(db, context, memberId) {
  const member = await meetingResult(db.from('member').select('id,email,organization_id')
    .eq('tenant_id', context.tenantId).eq('id', memberId).maybeSingle());
  if (!member || /^deleted_.+@deleted\.local$/i.test(member.email || '')) fail(404, 'Member not found');
  return member;
}
export async function isPrimaryOrganizationMember(db, tenantId, member) {
  if (!member?.organization_id) return false;
  const primaryOrganizationId = await resolvePrimaryOrganizationId(db, tenantId);
  return Boolean(primaryOrganizationId && member.organization_id === primaryOrganizationId);
}
export async function meetingProjectActor(db, context, deps = {}, createBoard = false) {
  // Same effective hierarchy/overlay as CRM; do not use the legacy projectFeature
  // tenant-user shortcut to bypass member-specific exclusions.
  for (const feature of ['projects.boards', 'projects.board-view', 'projects.board-view.create-cards',
    ...(createBoard ? ['projects.boards.create', 'projects.board-view.create-lists'] : [])]) {
    await (deps.requireAccess || requireCrmListAccess)(db, context, feature);
  }
  const actor = await (deps.projectActor || projectActor)(db, context);
  if (!actor.p_identity) fail(403, 'A valid Projects identity is required. The meeting and action text remain saved.');
  return actor;
}
export async function writableMeetingBoard(db, context, identity, boardId, listId) {
  const board = await meetingResult(db.from('project_board').select('id,name,is_archived')
    .eq('tenant_id', context.tenantId).eq('id', boardId).maybeSingle());
  const membership = board && await meetingResult(db.from('project_board_member').select('role')
    .eq('board_id', boardId).eq('identity_id', identity).maybeSingle());
  if (!board || board.is_archived || !['owner', 'admin', 'member'].includes(membership?.role)) fail(403, 'Writable board membership required');
  if (listId) {
    const list = await meetingResult(db.from('project_list').select('id')
      .eq('board_id', boardId).eq('id', listId).eq('is_archived', false).maybeSingle());
    if (!list) fail(403, 'Select an active list in this board');
  }
  return board;
}
export async function meetingTaskLink(db, context, action, deps = {}) {
  if (!action.task_created) return { ...action, task_available: false };
  try {
    await (deps.requireAccess || requireCrmListAccess)(db, context, 'projects.board-view');
    const actor = await (deps.projectActor || projectActor)(db, context);
    if (!actor.p_identity) fail(403, 'Project identity required');
    const board = await meetingResult(db.from('project_board').select('id')
      .eq('tenant_id', context.tenantId).eq('id', action.board_id).maybeSingle());
    const member = board && await meetingResult(db.from('project_board_member').select('role')
      .eq('board_id', action.board_id).eq('identity_id', actor.p_identity).maybeSingle());
    const card = member && await meetingResult(db.from('project_card').select('id')
      .eq('board_id', action.board_id).eq('id', action.card_id).maybeSingle());
    if (!card) fail(403, 'Task unavailable');
    return { ...action, task_available: true, task_url: `/ProjectBoard/${action.board_id}?cardId=${action.card_id}` };
  } catch (error) {
    if (error.status !== 403 && error.status !== 404) throw error;
    const { card_id, board_id, ...safe } = action;
    return { ...safe, task_available: false };
  }
}

// History may include 600 actions. Resolve access once and query bounded sets,
// rather than issuing several permission/database reads for each action.
export async function meetingHistoryLinks(db, context, meetings, deps = {}) {
  const actions = meetings.flatMap(m => m.actions || []).filter(a => a.task_created);
  if (!actions.length) return meetings;
  let identity;
  try {
    await (deps.requireAccess || requireCrmListAccess)(db, context, 'projects.board-view');
    identity = (await (deps.projectActor || projectActor)(db, context)).p_identity;
  } catch (error) { if (error.status !== 403) throw error; }
  const available = new Set();
  const readChunks = async (ids, fn) => {
    const rows = [];
    for (let n = 0; n < ids.length; n += 100) rows.push(...(await fn(ids.slice(n, n + 100)) || []));
    return rows;
  };
  if (identity) {
    const boardIds = [...new Set(actions.map(a => a.board_id))];
    const boards = await readChunks(boardIds, ids => meetingResult(db.from('project_board').select('id')
      .eq('tenant_id', context.tenantId).in('id', ids)));
    const memberships = await readChunks(boards.map(b => b.id), ids => meetingResult(db.from('project_board_member')
      .select('board_id').eq('identity_id', identity).in('board_id', ids)));
    const allowedBoards = new Set(memberships.map(m => m.board_id));
    const cardIds = actions.filter(a => allowedBoards.has(a.board_id)).map(a => a.card_id);
    const cards = await readChunks([...new Set(cardIds)], ids => meetingResult(db.from('project_card')
      .select('id,board_id').in('id', ids)));
    for (const card of cards) if (allowedBoards.has(card.board_id)) available.add(`${card.board_id}:${card.id}`);
  }
  for (const meeting of meetings) meeting.actions = meeting.actions.map(action => {
    if (!action.task_created) return { ...action, task_available: false };
    if (available.has(`${action.board_id}:${action.card_id}`)) return { ...action, task_available: true,
      task_url: `/ProjectBoard/${action.board_id}?cardId=${action.card_id}` };
    const { card_id, board_id, ...safe } = action;
    return { ...safe, task_available: false };
  });
  return meetings;
}

export async function convertMeetingAction(db, context, req, res, body, deps = {}) {
  const actionId = meetingId(body.actionId, 'Action');
  const actor = await meetingProjectActor(db, context, deps, !body.boardId);
  const action = await meetingResult(db.from('crm_member_meeting_action')
    .select('id,meeting_id,card_id,board_id,task_created_at').eq('tenant_id', context.tenantId).eq('id', actionId).maybeSingle());
  if (!action) fail(404, 'Meeting action not found');
  const attendee = await meetingResult(db.from('crm_member_meeting_attendee').select('member_id')
    .eq('tenant_id', context.tenantId).eq('meeting_id', action.meeting_id).eq('member_id', body.memberId).maybeSingle());
  if (!attendee) fail(404, 'Meeting action not found');
  if (action.task_created_at) {
    const linked = await meetingTaskLink(db, context, { ...action, task_created: true }, deps);
    return { alreadyCreated: true, boardId: linked.board_id, taskUrl: linked.task_url, taskAvailable: linked.task_available };
  }
  const boardId = body.boardId ? meetingId(body.boardId, 'Board') : null;
  const listId = boardId ? meetingId(body.listId, 'List') : null;
  if (boardId) {
    await writableMeetingBoard(db, context, actor.p_identity, boardId, listId);
    if (!await (deps.guardSalesLinkedProject || guardSalesLinkedProject)(req, res, boardId,
      'projects.board-view.create-cards', { db, getTenantContext: async () => context })) return null;
  }
  const result = await meetingResult(db.rpc('convert_crm_meeting_action', {
    p_tenant: context.tenantId, p_member: body.memberId, p_action: actionId, p_identity: actor.p_identity,
    p_board: boardId, p_list: listId, p_board_name: boardId ? null : text(body.newBoardName, 240, 'board name'),
    p_list_name: boardId ? null : text(body.newListName, 240, 'list name'),
  }));
  // A concurrent conversion may have selected another board; recheck receipt access.
  const linked = await meetingTaskLink(db, context, { task_created: true, card_id: result.cardId, board_id: result.boardId }, deps);
  return { ...(linked.task_available ? result : { alreadyCreated: true }), taskUrl: linked.task_url,
    taskAvailable: linked.task_available };
}
