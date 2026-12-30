import { packageGated } from '../../_lib/packageGate.js';
import { supabase } from '../../_lib/database.js';
import {
  MEMBER_GROUPS_ERROR_CODES,
  mobileMemberGroupsHeaders,
  resolveMemberGroupsViewer,
  sendMemberGroupsError,
} from '../../_lib/mobileMemberGroupsAccess.js';
import {
  listMobileMemberGroups,
  getMobileMemberGroupDetail,
  joinMobileMemberGroup,
  leaveMobileMemberGroup,
  listMobileMemberGroupMembers,
  listMobileMemberGroupResources,
  getMobileMemberGroupResourceDownload,
  listMobileMemberGroupEvents,
  getMobileMemberGroupAgenda,
  listMobileMemberGroupVacancies,
  expressMobileVacancyInterest,
  listMobileGroupForumThreads,
  listMobileGroupForumPosts,
  createMobileGroupForumThread,
  replyMobileGroupForumThread,
  listMobileGroupConnectionRequests,
  listMobileGroupConnections,
  listMobileGroupConnectionMessages,
  requestMobileGroupConnection,
  respondMobileGroupConnection,
  sendMobileGroupConnectionMessage,
  connectMobileGroupByQr,
  disconnectMobileGroupConnection,
  blockMobileGroupConnection,
  listMobileGroupBlockedMembers,
  unblockMobileGroupMember,
  setMobileGroupConnectionVisibility,
  reportMobileForumPost,
  reportMobileConnectionMessage,
} from '../../_lib/mobileMemberGroupsService.js';

async function handler(req, res, deps = {}) {
  mobileMemberGroupsHeaders(res);

  if (!['GET', 'POST'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const db = deps.db || supabase;
    const viewer = await resolveMemberGroupsViewer(req, { ...deps, db });
    const now = deps.now ? new Date(deps.now()) : new Date();
    const storageOrigin = deps.storageOrigin ?? process.env.SUPABASE_URL;

    let data = null;

    if (req.method === 'GET') {
      const action = req.query?.action || 'list';
      if (action === 'list') {
        data = await listMobileMemberGroups(db, viewer, req.query, now);
      } else if (action === 'detail') {
        data = await getMobileMemberGroupDetail(db, viewer, req.query?.groupId, now);
      } else if (action === 'members') {
        data = await listMobileMemberGroupMembers(db, viewer, req.query, now);
      } else if (action === 'resources') {
        data = await listMobileMemberGroupResources(db, viewer, req.query, now, { storageOrigin });
      } else if (action === 'resource-download') {
        data = await getMobileMemberGroupResourceDownload(db, viewer, req.query, now, { storageOrigin });
      } else if (action === 'events') {
        data = await listMobileMemberGroupEvents(db, viewer, req.query, now);
      } else if (action === 'agenda') {
        data = await getMobileMemberGroupAgenda(db, viewer, req.query, now);
      } else if (action === 'vacancies') {
        data = await listMobileMemberGroupVacancies(db, viewer, req.query, now);
      } else if (action === 'forum-threads') {
        data = await listMobileGroupForumThreads(db, viewer, req.query, now);
      } else if (action === 'forum-posts') {
        data = await listMobileGroupForumPosts(db, viewer, req.query, now, { storageOrigin });
      } else if (action === 'connection-requests') {
        data = await listMobileGroupConnectionRequests(db, viewer, req.query, now);
      } else if (action === 'connections') {
        data = await listMobileGroupConnections(db, viewer, req.query, now);
      } else if (action === 'connection-messages') {
        data = await listMobileGroupConnectionMessages(db, viewer, req.query, now);
      } else if (action === 'blocked-members') {
        data = await listMobileGroupBlockedMembers(db, viewer, req.query, now);
      }
    } else {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const action = body.action;
      if (action === 'join') {
        data = await joinMobileMemberGroup(db, viewer, body, now);
      } else if (action === 'leave') {
        data = await leaveMobileMemberGroup(db, viewer, body, now);
      } else if (action === 'express-vacancy-interest') {
        data = await expressMobileVacancyInterest(db, viewer, body, now);
      } else if (action === 'create-forum-thread') {
        data = await createMobileGroupForumThread(db, viewer, body, now, { moderation: deps.moderation });
      } else if (action === 'reply-forum-thread') {
        data = await replyMobileGroupForumThread(db, viewer, body, now, { moderation: deps.moderation });
      } else if (action === 'request-connection') {
        data = await requestMobileGroupConnection(db, viewer, body, now);
      } else if (action === 'respond-connection') {
        data = await respondMobileGroupConnection(db, viewer, body, now);
      } else if (action === 'send-connection-message') {
        data = await sendMobileGroupConnectionMessage(db, viewer, body, now, { moderation: deps.moderation });
      } else if (action === 'connect-by-qr') {
        data = await connectMobileGroupByQr(db, viewer, body, now);
      } else if (action === 'disconnect-connection') {
        data = await disconnectMobileGroupConnection(db, viewer, body, now);
      } else if (action === 'block-connection') {
        data = await blockMobileGroupConnection(db, viewer, body, now);
      } else if (action === 'unblock-member') {
        data = await unblockMobileGroupMember(db, viewer, body, now);
      } else if (action === 'set-connection-visibility') {
        data = await setMobileGroupConnectionVisibility(db, viewer, body, now);
      } else if (action === 'report-forum-post') {
        data = await reportMobileForumPost(db, viewer, body, now, { email: deps.email, storageOrigin });
      } else if (action === 'report-connection-message') {
        data = await reportMobileConnectionMessage(db, viewer, body, now, { email: deps.email });
      }
    }

    if (!data) {
      return res.status(400).json({
        error: 'Unknown member groups action',
        code: MEMBER_GROUPS_ERROR_CODES.INVALID_REQUEST,
      });
    }

    return res.status(200).json({ data });
  } catch (error) {
    return sendMemberGroupsError(res, error);
  }
}

export default packageGated(handler);
