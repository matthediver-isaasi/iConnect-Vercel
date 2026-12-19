import { supabase } from '../../_lib/database.js';
import {
  MOBILE_INBOX_ERROR_CODES,
  mobileInboxHeaders,
  resolveMobileInboxViewer,
  sendMobileInboxError,
} from '../../_lib/mobileInboxAccess.js';
import {
  getMobileInboxCapabilities,
  getMobileInboxUnreadSummary,
  listMobileInboxMessages,
  getMobileInboxMessageDetail,
  searchMobileInboxBodies,
  applyMobileInboxMutation,
  listMobileInboxFolders,
  createMobileInboxFolder,
  renameMobileInboxFolder,
  deleteMobileInboxFolder,
} from '../../_lib/mobileInboxService.js';

export default async function handler(req, res, deps = {}) {
  mobileInboxHeaders(res);

  if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST, PATCH, DELETE');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const db = deps.db || supabase;
    const viewer = await resolveMobileInboxViewer(req, { ...deps, db });
    const query = req.query || {};
    const body = req.body || {};

    if (req.method === 'GET') {
      const action = query.action || 'list';
      let data = null;
      if (action === 'capabilities') {
        data = getMobileInboxCapabilities(viewer);
      } else if (action === 'unread-count') {
        data = await getMobileInboxUnreadSummary(db, viewer);
      } else if (action === 'list') {
        data = await listMobileInboxMessages(db, viewer, query);
      } else if (action === 'detail') {
        data = await getMobileInboxMessageDetail(db, viewer, query);
      } else if (action === 'search') {
        data = await searchMobileInboxBodies(db, viewer, query);
      } else if (action === 'folders') {
        data = await listMobileInboxFolders(db, viewer);
      } else {
        return res.status(400).json({
          error: 'Unknown Inbox action',
          code: MOBILE_INBOX_ERROR_CODES.INVALID_REQUEST,
        });
      }
      return res.status(200).json({ data });
    }

    if (req.method === 'POST') {
      if (query.action === 'folder' || body.action === 'create-folder') {
        const data = await createMobileInboxFolder(db, viewer, body);
        return res.status(201).json({ data });
      }
      const data = await applyMobileInboxMutation(db, viewer, body);
      return res.status(200).json({ data });
    }

    if (req.method === 'PATCH') {
      const folderId = query.id || body.id;
      const data = await renameMobileInboxFolder(db, viewer, folderId, body);
      return res.status(200).json({ data });
    }

    if (req.method === 'DELETE') {
      const folderId = query.id || body.id;
      const data = await deleteMobileInboxFolder(db, viewer, folderId);
      return res.status(200).json({ data });
    }

    res.setHeader('Allow', 'GET, POST, PATCH, DELETE');
    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error) {
    return sendMobileInboxError(res, error);
  }
}
