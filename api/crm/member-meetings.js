import { supabase } from '../_lib/database.js';
import { getTenantContext } from '../_lib/tenantContext.js';
import { requireCrmListAccess } from '../_lib/crmListAccess.js';
import { meetingId, meetingResult, meetingError, validateMeeting, meetingRecorder, requireMeetingMember,
  isPrimaryOrganizationMember, meetingProjectActor, meetingHistoryLinks, convertMeetingAction } from '../_lib/memberMeetings.js';

export function createMemberMeetingsHandler(deps = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'private, no-store');
    if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ error: 'Method not allowed' });
    try {
      const db = deps.db || supabase;
      if (!db) throw meetingError(503, 'Database not configured');
      const context = await (deps.getTenantContext || getTenantContext)(req);
      await (deps.requireAccess || requireCrmListAccess)(db, context, 'crm.members');
      if (!req.headers?.['x-tenant-id'] || req.headers['x-tenant-id'] !== context.tenantId) throw meetingError(403, 'Workspace context does not match');
      const body = req.body || {}, query = req.query || {};
      const memberId = meetingId(req.method === 'GET' ? query.memberId : body.memberId);
      const member = await requireMeetingMember(db, context, memberId);
      if (req.method === 'POST' && query.view === 'convert') {
        if (await isPrimaryOrganizationMember(db, context.tenantId, member)) {
          throw meetingError(404, 'Meeting action not found');
        }
        const result = await convertMeetingAction(db, context, req, res, { ...body, memberId }, deps);
        if (result) return res.status(200).json(result);
        return;
      }
      if (req.method === 'POST') {
        if (query.view) throw meetingError(400, 'Invalid meeting operation');
        const { requestId, payload } = validateMeeting(body);
        const recorder = await meetingRecorder(db, req, context, deps);
        const result = await meetingResult(db.rpc('record_crm_member_meeting', {
          p_tenant: context.tenantId, p_kind: recorder.kind, p_actor: recorder.id, p_name: recorder.name,
          p_request: requestId, p_payload: payload,
        }));
        return res.status(201).json(result);
      }
      if (query.view === 'members') {
        if (typeof query.search !== 'string' || query.search.trim().length < 2 || query.search.length > 100) throw meetingError(400, 'Enter 2–100 search characters');
        // Literal substring regex; no PostgREST OR interpolation or LIKE wildcards.
        const literal = query.search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const people = await meetingResult(db.from('member').select('id,first_name,last_name,email')
          .eq('tenant_id', context.tenantId).or(`first_name.imatch.${JSON.stringify(literal)},last_name.imatch.${JSON.stringify(literal)},email.imatch.${JSON.stringify(literal)}`)
          .order('first_name').order('id').limit(30));
        return res.json({ members: (people || []).filter(p => !/^deleted_.+@deleted\.local$/i.test(p.email || ''))
          .map(p => ({ id: p.id, name: [p.first_name, p.last_name].filter(Boolean).join(' ') || p.email || 'Member' })) });
      }
      if (query.view === 'projects') {
        const actor = await meetingProjectActor(db, context, deps);
        let canCreateBoard = false;
        try { await meetingProjectActor(db, context, deps, true); canCreateBoard = true; }
        catch (error) { if (error.status !== 403) throw error; }
        const page = Number(query.page || 1);
        if (!Number.isInteger(page) || page < 1 || page > 10000) throw meetingError(400, 'Invalid page');
        const memberships = await meetingResult(db.from('project_board_member').select('board_id')
          .eq('identity_id', actor.p_identity).in('role', ['owner', 'admin', 'member'])
          .order('board_id').range((page - 1) * 20, page * 20));
        const slice = (memberships || []).slice(0, 20);
        const boards = slice.length ? await meetingResult(db.from('project_board')
          .select('id,name,project_list(id,name,is_archived,position)').eq('tenant_id', context.tenantId)
          .eq('is_archived', false).in('id', slice.map(m => m.board_id)).order('name')) : [];
        return res.json({ boards: (boards || []).map(b => ({ id: b.id, name: b.name,
          lists: (b.project_list || []).filter(l => !l.is_archived).sort((a, b) => a.position - b.position)
            .map(l => ({ id: l.id, name: l.name })) })), canCreateBoard,
        nextPage: memberships?.length > 20 ? page + 1 : null });
      }
      if (query.view) throw meetingError(400, 'Invalid meeting view');
      let cursor = null;
      if (query.cursor) {
        try {
          if (typeof query.cursor !== 'string' || query.cursor.length > 300) throw new Error();
          cursor = JSON.parse(Buffer.from(query.cursor, 'base64url').toString());
          meetingId(cursor.id, 'Cursor');
          if (typeof cursor.at !== 'string' || !Number.isFinite(Date.parse(cursor.at))) throw new Error();
        } catch { throw meetingError(400, 'Invalid history cursor'); }
      }
      const targetMeetingId = query.meetingId ? meetingId(query.meetingId, 'Meeting') : null;
      if (await isPrimaryOrganizationMember(db, context.tenantId, member)) {
        return res.json({ meetings: [], nextCursor: null, primaryOrganizationExcluded: true });
      }
      const result = await meetingResult(db.rpc('list_crm_member_meetings', {
        p_tenant: context.tenantId, p_member: memberId, p_cursor: cursor,
        p_meeting: targetMeetingId,
      }));
      await meetingHistoryLinks(db, context, result.meetings, deps);
      return res.json({ ...result, nextCursor: result.nextCursor
        ? Buffer.from(JSON.stringify(result.nextCursor)).toString('base64url') : null });
    } catch (error) {
      const status = error.status || ({ PT409: 409, '42501': 403, P0002: 404, '22023': 400, '22007': 400,
        '22008': 400, '23514': 400, '22P02': 400, PGRST202: 503, PGRST205: 503, '42P01': 503 })[error.code] || 500;
      return res.status(status).json({ error: error.status || status === 400 || status === 409 ? error.message
        : status === 503 ? 'Meeting storage is not ready. Ask an administrator to install the meeting migration.'
        : status === 403 ? 'You do not have permission for this meeting action.' : 'Unable to load or save meetings. Please try again.' });
    }
  };
}
export default createMemberMeetingsHandler();
